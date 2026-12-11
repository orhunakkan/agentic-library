import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import {
  type ArticleReadState,
  type ArticlesView,
  type ArticleUrlProblem,
  MAX_ARTICLE_PICTURES,
  type WebFetchProblem,
} from '~/shared/articles/contract'
import { minutesFor } from '~/shared/articles/read-time'
import { formatDate } from '~/shared/i18n/intl-format'
import { formatBytes } from '~/shared/lib/format-bytes'

export type ArticleProblem =
  | ArticleUrlProblem
  | WebFetchProblem
  | 'signed_out'
  | 'no_article'
  | 'exists'
  | 'quota'
  | 'article_too_large'
  | 'expired'
  | 'limited'
  | 'busy'
  | 'failed'

export const INTRO = msg`Save a web article to read here, with everything a book has: highlights, Ask, read aloud and offline. Folio fetches the page from its own server, so the site never sees you. Archive an article when you’re done with it; it keeps its highlights and notes. On Android, you can also share a page to Folio from the share menu once Folio is installed. Newsletters emailed to your Folio address, where this server offers one, are saved here too. Or follow a site’s feed on the Feed page.`
export const EMPTY_INBOX = msg`Nothing in your inbox. Articles you save land here.`
export const EMPTY_ARCHIVE = msg`Nothing archived yet. Archive an article when you’re done with it.`
export const NEEDS_JAVASCRIPT = msg`Saving articles needs JavaScript.`
export const DELETE_NOTE = msg`Deleted articles are removed at once. Nightly backups keep a copy for up to eight months.`

const SENTENCES: Record<Exclude<ArticleProblem, 'quota' | 'limited' | 'article_too_large'>, MessageDescriptor> = {
  empty: msg`Paste an article’s address.`,
  too_long: msg`That address is too long.`,
  not_url: msg`That isn’t a web address. Paste one like https://example.com/a-long-read.`,
  scheme: msg`Only http and https addresses can be saved.`,
  port: msg`Folio only opens addresses on the usual web ports.`,
  credentials: msg`Remove the name and password from the address, then try again.`,
  private_host: msg`Folio can’t open addresses on a private network.`,
  blocked: msg`Folio can’t open addresses on a private network.`,
  own_site: msg`That’s a Folio address. Open it in Folio instead.`,
  page_not_found: msg`That site has no page at that address.`,
  refused: msg`That site didn’t let Folio in. It may need a sign-in, or block apps like Folio.`,
  not_html: msg`That address isn’t a web page. To read a PDF or EPUB, import it on My books.`,
  too_large: msg`That page is too large to save (over 5 MB).`,
  too_many_redirects: msg`That address redirects too many times.`,
  no_article: msg`Folio couldn’t find an article on that page. It may need a sign-in, or be mostly pictures or video.`,
  exists: msg`You’ve already saved this article.`,
  expired: msg`That took too long. Save it again.`,
  busy: msg`Folio is fetching a lot of pages right now. Try again in a minute.`,
  unavailable: msg`Couldn’t reach that site. Check the address and try again.`,
  signed_out: msg`You’re signed out. Sign in again to save articles.`,
  failed: msg`Something went wrong. Try again.`,
}

export interface ProblemContext {
  max?: number
  retryAt?: string | null
  timeZone?: string
  /** The page's locale, which the time to try again is written in. */
  locale?: string
  /** Writes the article size limit as the page does: `byteSize`. */
  size?: (bytes: number) => string
}

/** A moment as a 24-hour clock time such as 14:05, in the page's locale, in `timeZone` or else the device's own. */
export const clockTime = (at: string, locale = 'en', timeZone?: string) =>
  formatDate(locale, at, { hour: '2-digit', minute: '2-digit', timeZone })

export function articleProblemText(problem: ArticleProblem, context: ProblemContext = {}): MessageDescriptor {
  const { max, retryAt } = context
  if (problem === 'quota')
    return max === undefined
      ? msg`You have as many saved articles as an account can keep. Delete one to save another.`
      : msg`You have ${max} saved articles, the most an account can keep. Delete one to save another.`
  if (problem === 'article_too_large') {
    if (!max) return msg`This article has more text than an article can hold.`
    const size = (context.size ?? formatBytes)(max)
    return msg`This article is over ${size} of text, the most an article can hold.`
  }
  if (problem === 'limited') {
    if (!retryAt) return msg`You’ve saved a lot in the last hour. Try again later.`
    const time = clockTime(retryAt, context.locale, context.timeZone)
    return msg`You’ve saved a lot in the last hour. Try again after ${time}.`
  }
  return SENTENCES[problem]
}

export const canRetry = (problem: ArticleProblem) => problem === 'unavailable' || problem === 'failed'

export const countText = (count: number, max: number) =>
  msg`${count} of ${plural(max, { one: '# article', other: '# articles' })}`

export type SaveStage =
  | { stage: 'fetching' }
  | { stage: 'reading' }
  | { stage: 'pictures'; done: number; total: number }
  | { stage: 'saving' }

export function progressText(progress: SaveStage): MessageDescriptor {
  switch (progress.stage) {
    case 'fetching':
      return msg`Fetching the page…`
    case 'reading':
      return msg`Finding the article…`
    case 'pictures': {
      const { done, total } = progress
      return msg`Saving pictures… ${done} of ${total}`
    }
    case 'saving':
      return msg`Saving…`
  }
}

/** What a save says it left out: the pictures that couldn't be fetched, and those past the most an article keeps. */
export function savedText(failed: number, capped: number): MessageDescriptor {
  const most = MAX_ARTICLE_PICTURES
  if (!failed && !capped) return msg`Saved.`
  if (!capped)
    return msg`Saved, without ${plural(failed, { one: '# picture', other: '# pictures' })} that couldn’t be fetched.`
  if (!failed)
    return msg`Saved, without ${plural(capped, { one: '# picture', other: '# pictures' })} past the ${most} an article keeps.`
  const total = failed + capped
  return msg`Saved, without ${plural(total, { one: '# picture', other: '# pictures' })}: ${failed} couldn’t be fetched, and ${capped} were past the ${most} an article keeps.`
}

export const cardLine = (site: string, words: number) => {
  const minutes = minutesFor(words)
  return msg`From ${site} · ${minutes} min read`
}

/** How long ago a moment was, as a count of the largest unit that fits. */
export type Ago = { unit: 'now' } | { unit: 'minute' | 'hour' | 'day'; count: number }

export function agoOf(iso: string, now: number): Ago {
  const minutes = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return { unit: 'now' }
  if (minutes < 60) return { unit: 'minute', count: minutes }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { unit: 'hour', count: hours }
  return { unit: 'day', count: Math.floor(hours / 24) }
}

/** How long ago a moment was, such as “just now” or “3 days ago”. */
export function agoText(iso: string, now = Date.now()): MessageDescriptor {
  const ago = agoOf(iso, now)
  if (ago.unit === 'now') return msg`just now`
  const { count } = ago
  if (ago.unit === 'minute') return msg`${plural(count, { one: '# minute ago', other: '# minutes ago' })}`
  if (ago.unit === 'hour') return msg`${plural(count, { one: '# hour ago', other: '# hours ago' })}`
  return msg`${plural(count, { one: '# day ago', other: '# days ago' })}`
}

const VIEW_NAMES: Record<ArticlesView, (count: number) => MessageDescriptor> = {
  inbox: (count) => msg`Inbox (${count})`,
  archive: (count) => msg`Archive (${count})`,
}

/** A tab's link text, with how many articles it holds. */
export const viewLabel = (view: ArticlesView, count: number) => VIEW_NAMES[view](count)

export const READ_STATE_TEXT: Record<ArticleReadState, MessageDescriptor> = {
  unread: msg`Unread`,
  started: msg`Started`,
  read: msg`Read`,
}

/** What the Articles page says after each of its buttons. */
export const DONE_TEXT = {
  deleted: msg`Article deleted.`,
  archived: msg`Archived.`,
  unarchived: msg`Moved to your inbox.`,
  read: msg`Marked as read.`,
  unread: msg`Marked as unread.`,
  'mail-on': msg`Your Folio email address is ready.`,
  'mail-new': msg`Your new address is ready. The old one no longer works.`,
  'mail-off': msg`Your Folio email address is off. Mail already waiting stays until you save or discard it.`,
} as const

export type ArticlesDone = keyof typeof DONE_TEXT
