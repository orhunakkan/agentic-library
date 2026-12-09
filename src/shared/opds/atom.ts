/**
 * OPDS 1.2 catalogue feeds, written as Atom XML strings. Pure: the caller gives every link already absolute.
 * https://specs.opds.io/opds-1.2
 */

export const OPDS_NAVIGATION = 'application/atom+xml;profile=opds-catalog;kind=navigation;charset=utf-8'
export const OPDS_ACQUISITION = 'application/atom+xml;profile=opds-catalog;kind=acquisition;charset=utf-8'

/** The most entries an acquisition feed shows on one page. */
export const OPDS_PAGE_SIZE = 50

const EPUB_TYPE = 'application/epub+zip'

/** Characters XML 1.0 can't hold: controls other than tab, newline and return, lone surrogates, U+FFFE and U+FFFF. */
const NOT_XML =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is dropped here.
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** Text made safe for an XML element or attribute: the five special characters escaped, and what XML can't hold dropped. */
export function escapeXml(value: string): string {
  return value
    .replace(NOT_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** What every feed has: its id, title, when it last changed, and links to itself, the catalogue's start and its parent. */
export interface FeedHead {
  id: string
  title: string
  /** The feed's address, without `?page=`. */
  self: string
  start: string
  /** The feed one level up, left out at the top. */
  up?: string
  updated: Date
}

export interface NavigationEntry {
  id: string
  title: string
  href: string
  /** What the entry leads to: another list of feeds, or a feed of books. */
  kind: 'navigation' | 'acquisition'
  /** A line under the title, such as "12 books". */
  content: string
  updated: Date
}

export interface BookEntry {
  /** The book's id, given as `urn:uuid:<id>`. */
  id: string
  title: string
  author: string
  /** When the book was imported, or the article saved. */
  updated: Date
  language: string
  publisher?: string | null
  /** The year it was published. */
  issued?: number | null
  summary?: string | null
  cover: { href: string; type: 'image/png' | 'image/jpeg' }
  /** The EPUB file. */
  download: string
  /** The book's page in Folio. */
  alternate: string
}

const typeOf = (kind: NavigationEntry['kind']) => (kind === 'navigation' ? OPDS_NAVIGATION : OPDS_ACQUISITION)

const link = (rel: string, href: string, type: string) =>
  `  <link rel="${escapeXml(rel)}" href="${escapeXml(href)}" type="${escapeXml(type)}"/>`

const element = (name: string, text: string, indent = '    ') => `${indent}<${name}>${escapeXml(text)}</${name}>`

/** A whole feed: its head, then its `self` link, the start and up links, any paging links, and its entries. */
function feed(head: FeedHead, selfLink: string, pagingLinks: string[], entries: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/" xmlns:opds="http://opds-spec.org/2010/catalog">',
    element('id', head.id, '  '),
    element('title', head.title, '  '),
    element('updated', head.updated.toISOString(), '  '),
    '  <author><name>Folio</name></author>',
    selfLink,
    link('start', head.start, OPDS_NAVIGATION),
    ...(head.up === undefined ? [] : [link('up', head.up, OPDS_NAVIGATION)]),
    ...pagingLinks,
    ...entries,
    '</feed>',
    '',
  ].join('\n')
}

/** A feed of feeds, such as the catalogue's start or its list of shelves. */
export function navigationFeed(head: FeedHead & { entries: readonly NavigationEntry[] }): string {
  const entries = head.entries.map((entry) =>
    [
      '  <entry>',
      element('title', entry.title),
      `  ${link('subsection', entry.href, typeOf(entry.kind))}`,
      element('updated', entry.updated.toISOString()),
      element('id', entry.id),
      `    <content type="text">${escapeXml(entry.content)}</content>`,
      '  </entry>',
    ].join('\n'),
  )
  return feed(head, link('self', head.self, OPDS_NAVIGATION), [], entries)
}

function bookEntry(book: BookEntry): string {
  const optional = [
    book.publisher ? element('dc:publisher', book.publisher) : null,
    book.issued ? element('dc:issued', String(book.issued)) : null,
    book.summary ? `    <summary type="text">${escapeXml(book.summary)}</summary>` : null,
  ].filter((line) => line !== null)
  return [
    '  <entry>',
    element('title', book.title),
    element('id', `urn:uuid:${book.id}`),
    element('updated', book.updated.toISOString()),
    `    <author><name>${escapeXml(book.author || 'Unknown')}</name></author>`,
    element('dc:language', book.language),
    ...optional,
    `  ${link('http://opds-spec.org/image', book.cover.href, book.cover.type)}`,
    `  ${link('http://opds-spec.org/image/thumbnail', book.cover.href, book.cover.type)}`,
    `  ${link('http://opds-spec.org/acquisition', book.download, EPUB_TYPE)}`,
    `  ${link('alternate', book.alternate, 'text/html')}`,
    '  </entry>',
  ].join('\n')
}

/** How many pages `total` entries make: at least one, so an empty feed still has its first page. */
const pagesFor = (total: number) => Math.max(1, Math.ceil(total / OPDS_PAGE_SIZE))

/** The address of a page of a feed: the feed's own for page 1, and `?page=n` after it. */
const pageHref = (self: string, page: number) => (page === 1 ? self : `${self}?page=${page}`)

/**
 * A feed of books, one page of it: the entries from `(page - 1) × 50`. A feed of more than one page links to its
 * first page, and to the previous and next where there are those.
 */
export function acquisitionFeed(head: FeedHead & { entries: readonly BookEntry[]; page: number }): string {
  const pages = pagesFor(head.entries.length)
  const paging =
    pages === 1
      ? []
      : [
          link('first', head.self, OPDS_ACQUISITION),
          ...(head.page > 1 ? [link('previous', pageHref(head.self, head.page - 1), OPDS_ACQUISITION)] : []),
          ...(head.page < pages ? [link('next', pageHref(head.self, head.page + 1), OPDS_ACQUISITION)] : []),
        ]
  const shown = head.entries.slice((head.page - 1) * OPDS_PAGE_SIZE, head.page * OPDS_PAGE_SIZE)
  return feed(head, link('self', pageHref(head.self, head.page), OPDS_ACQUISITION), paging, shown.map(bookEntry))
}

/** The page a `?page=` value asks for, from 1 to the last of `total` entries; 1 when left out, null when it's no page. */
export function pageOf(value: string | null, total: number): number | null {
  if (value === null) return 1
  if (!/^[1-9]\d{0,5}$/.test(value)) return null
  const page = Number(value)
  return page <= pagesFor(total) ? page : null
}
