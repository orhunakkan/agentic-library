import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import { parseFeed } from 'feedsmith'
import { parse } from 'node-html-parser'
import { type ArticleUrlOptions, parseArticleUrl } from '../../shared/articles/article-url.ts'
import { MAX_ARTICLE_URL_LENGTH } from '../../shared/articles/contract.ts'
import { cutAtWord } from '../../shared/lib/cut-at-word.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { decodePage } from '../articles/page.ts'

export interface ParsedFeed {
  title: string
  siteUrl: string | null
  items: FeedEntry[]
}

export interface FeedEntry {
  guid: string
  url: string | null
  title: string
  author: string
  summary: string
  publishedAt: Date | null
}

/** The most items read of one feed: its newest, as feeds list them first. */
export const MAX_FEED_ITEMS = 200

const MAX_FEED_TITLE = 300
const MAX_TITLE = 500
const MAX_AUTHOR = 200
const MAX_SUMMARY = 600
/** The most bytes of a guid kept as it is: a longer one wouldn't fit the unique index on (feed_id, guid). */
const MAX_GUID_BYTES = 2000
/** How much of a post's summary names a post that has no title. */
const TITLE_FROM_SUMMARY = 80

/** One item as each format holds it, before it is checked and cut. */
interface RawItem {
  id: string
  link: string
  title: string
  author: string
  summary: string
  date: string
}

const field = (value: unknown, key: string): unknown => (isObject(value) ? value[key] : undefined)
/** A string field, without NUL characters, which Postgres can't store in text; '' for anything else. */
const text = (value: unknown): string => (typeof value === 'string' ? value.replaceAll('\u0000', '') : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const first = (value: unknown): unknown => list(value)[0]
/** An Atom text construct, `{ value, type }`. */
const atomText = (value: unknown) => text(field(value, 'value'))

/** The first of `values` that isn't empty once trimmed, or ''. */
const either = (...values: string[]) => values.find((value) => value.trim()) ?? ''

/** An Atom entry's or feed's page: its `alternate` link, or a link with no `rel`. */
function atomLink(links: unknown): string {
  const alternate = list(links).find((link) => ['', 'alternate'].includes(text(field(link, 'rel'))))
  return text(field(alternate, 'href'))
}

interface Shape {
  title: (feed: Record<string, unknown>) => string
  site: (feed: Record<string, unknown>) => string
  items: (feed: Record<string, unknown>) => unknown[]
  item: (item: unknown) => RawItem
}

const rssItem = (item: unknown): RawItem => ({
  id: either(text(field(field(item, 'guid'), 'value')), text(field(field(item, 'rdf'), 'about'))),
  link: text(field(item, 'link')),
  title: text(field(item, 'title')),
  author: either(text(field(first(field(item, 'authors')), 'name')), text(first(field(field(item, 'dc'), 'creators')))),
  summary: either(text(field(item, 'description')), text(field(field(item, 'content'), 'encoded'))),
  date: either(text(field(item, 'pubDate')), text(first(field(field(item, 'dc'), 'dates')))),
})

const RSS: Shape = {
  title: (feed) => text(feed.title),
  site: (feed) => text(feed.link),
  items: (feed) => list(feed.items),
  item: rssItem,
}

const SHAPES: Record<string, Shape> = {
  rss: RSS,
  rdf: RSS,
  atom: {
    title: (feed) => atomText(feed.title),
    site: (feed) => atomLink(feed.links),
    items: (feed) => list(feed.entries),
    item: (entry) => ({
      id: text(field(entry, 'id')),
      link: atomLink(field(entry, 'links')),
      title: atomText(field(entry, 'title')),
      author: text(field(first(field(entry, 'authors')), 'name')),
      summary: either(atomText(field(entry, 'summary')), atomText(field(entry, 'content'))),
      date: either(text(field(entry, 'published')), text(field(entry, 'updated'))),
    }),
  },
  json: {
    title: (feed) => text(feed.title),
    site: (feed) => text(feed.home_page_url),
    items: (feed) => list(feed.items),
    item: (item) => ({
      id: text(field(item, 'id')),
      link: text(field(item, 'url')),
      title: text(field(item, 'title')),
      author: either(text(field(first(field(item, 'authors')), 'name')), text(field(field(item, 'author'), 'name'))),
      summary: either(
        text(field(item, 'summary')),
        text(field(item, 'content_text')),
        text(field(item, 'content_html')),
      ),
      date: either(text(field(item, 'date_published')), text(field(item, 'date_modified'))),
    }),
  },
}

/** HTML, or text that may hold some, as plain text on one line. */
const plain = (html: string) => parse(html).text.replace(/\s+/g, ' ').trim()

/** `value` in at most `max` characters, cut without an ellipsis. */
const cutHard = (value: string, max: number) => [...value].slice(0, max).join('')

/** A link resolved against the feed's address, kept only when Folio would fetch it as an article. */
function checkedLink(link: string, base: string, options: ArticleUrlOptions): string | null {
  if (!link.trim()) return null
  let resolved: URL
  try {
    resolved = new URL(link.trim(), base)
  } catch {
    return null
  }
  const checked = parseArticleUrl(resolved.href, options)
  return checked.ok && checked.url.href.length <= MAX_ARTICLE_URL_LENGTH ? checked.url.href : null
}

function dateOf(value: string): Date | null {
  if (!value.trim()) return null
  const date = new Date(value.trim())
  return Number.isNaN(date.getTime()) ? null : date
}

function toEntry(raw: RawItem, feedUrl: string, options: ArticleUrlOptions): FeedEntry {
  const url = checkedLink(raw.link, feedUrl, options)
  const summary = cutAtWord(plain(raw.summary), MAX_SUMMARY)
  const title = cutAtWord(plain(raw.title), MAX_TITLE) || cutHard(summary, TITLE_FROM_SUMMARY).trimEnd() || 'Untitled'
  const publishedAt = dateOf(raw.date)
  const key = raw.id.trim() || url || raw.link.trim()
  return {
    guid: key ? guidOf(key) : sha256(`${title}\n${publishedAt?.toISOString() ?? ''}`),
    url,
    title,
    author: cutAtWord(plain(raw.author), MAX_AUTHOR),
    summary,
    publishedAt,
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/** A post's key as kept: itself, or its SHA-256 when it is too long for the index. */
const guidOf = (key: string) => (Buffer.byteLength(key) > MAX_GUID_BYTES ? sha256(key) : key)

const hostOf = (address: string) => new URL(address).hostname

/** The charset an XML declaration names, as in `<?xml version="1.0" encoding="ISO-8859-1"?>`. */
function xmlCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200))
  return /^(?:\xef\xbb\xbf)?\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)["']/i.exec(head)?.[1] ?? null
}

/** The feed's text, in the charset its Content-Type, byte order mark, XML declaration or meta tag names. */
function decodeFeed(body: Uint8Array, contentType: string | null): string {
  const declared = /;\s*charset\s*=/i.test(contentType ?? '') ? null : xmlCharset(body)
  return decodePage(body, declared ? `text/xml; charset=${declared}` : contentType)
}

/**
 * A fetched feed (RSS 2.0, RSS 1.0, Atom or JSON Feed) as Folio keeps it: titles and summaries as plain text, links
 * resolved and checked as article addresses (with `options`' own and test hosts), and every field cut to what the
 * tables hold. Null when it isn't a feed.
 */
export function readFeed(
  body: Uint8Array,
  contentType: string | null,
  feedUrl: string,
  options: ArticleUrlOptions = {},
): ParsedFeed | null {
  let parsed: unknown
  try {
    parsed = parseFeed(decodeFeed(body, contentType))
  } catch {
    return null
  }
  const shape = SHAPES[text(field(parsed, 'format'))]
  const feed = field(parsed, 'feed')
  if (!shape || !isObject(feed)) return null
  const siteUrl = checkedLink(shape.site(feed), feedUrl, options)
  return {
    title: cutAtWord(plain(shape.title(feed)), MAX_FEED_TITLE) || hostOf(siteUrl ?? feedUrl),
    siteUrl,
    items: shape
      .items(feed)
      .slice(0, MAX_FEED_ITEMS)
      .map((item) => toEntry(shape.item(item), feedUrl, options)),
  }
}
