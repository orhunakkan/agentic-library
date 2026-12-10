import { timeOfDay } from '~/client/lib/format'
import {
  type ArticleReadState,
  type ArticlesView,
  type ArticleUrlProblem,
  MAX_ARTICLE_PICTURES,
  type WebFetchProblem,
} from '~/shared/articles/contract'
import { readTimeText } from '~/shared/articles/read-time'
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

export const INTRO =
  'Save a web article to read here, with everything a book has: highlights, Ask, read aloud and offline. Folio fetches the page from its own server, so the site never sees you. Archive an article when you’re done with it; it keeps its highlights and notes. On Android, you can also share a page to Folio from the share menu once Folio is installed. Newsletters emailed to your Folio address, where this server offers one, are saved here too. Or follow a site’s feed on the Feed page.'
export const EMPTY_INBOX = 'Nothing in your inbox. Articles you save land here.'
export const EMPTY_ARCHIVE = 'Nothing archived yet. Archive an article when you’re done with it.'
export const NEEDS_JAVASCRIPT = 'Saving articles needs JavaScript.'
export const DELETE_NOTE = 'Deleted articles are removed at once. Nightly backups keep a copy for up to eight months.'

const SENTENCES: Record<Exclude<ArticleProblem, 'quota' | 'limited' | 'article_too_large'>, string> = {
  empty: 'Paste an article’s address.',
  too_long: 'That address is too long.',
  not_url: 'That isn’t a web address. Paste one like https://example.com/a-long-read.',
  scheme: 'Only http and https addresses can be saved.',
  port: 'Folio only opens addresses on the usual web ports.',
  credentials: 'Remove the name and password from the address, then try again.',
  private_host: 'Folio can’t open addresses on a private network.',
  blocked: 'Folio can’t open addresses on a private network.',
  own_site: 'That’s a Folio address. Open it in Folio instead.',
  page_not_found: 'That site has no page at that address.',
  refused: 'That site didn’t let Folio in. It may need a sign-in, or block apps like Folio.',
  not_html: 'That address isn’t a web page. To read a PDF or EPUB, import it on My books.',
  too_large: 'That page is too large to save (over 5 MB).',
  too_many_redirects: 'That address redirects too many times.',
  no_article: 'Folio couldn’t find an article on that page. It may need a sign-in, or be mostly pictures or video.',
  exists: 'You’ve already saved this article.',
  expired: 'That took too long. Save it again.',
  busy: 'Folio is fetching a lot of pages right now. Try again in a minute.',
  unavailable: 'Couldn’t reach that site. Check the address and try again.',
  signed_out: 'You’re signed out. Sign in again to save articles.',
  failed: 'Something went wrong. Try again.',
}

export interface ProblemContext {
  max?: number
  retryAt?: string | null
  timeZone?: string
}

export function articleProblemText(problem: ArticleProblem, context: ProblemContext = {}): string {
  if (problem === 'quota')
    return context.max === undefined
      ? 'You have as many saved articles as an account can keep. Delete one to save another.'
      : `You have ${context.max} saved articles, the most an account can keep. Delete one to save another.`
  if (problem === 'article_too_large')
    return context.max
      ? `This article is over ${formatBytes(context.max)} of text, the most an article can hold.`
      : 'This article has more text than an article can hold.'
  if (problem === 'limited') {
    const base = 'You’ve saved a lot in the last hour.'
    return context.retryAt
      ? `${base} Try again after ${timeOfDay(context.retryAt, context.timeZone)}.`
      : `${base} Try again later.`
  }
  return SENTENCES[problem]
}

export const canRetry = (problem: ArticleProblem) => problem === 'unavailable' || problem === 'failed'

export const countText = (count: number, max: number) => `${count} of ${max} article${max === 1 ? '' : 's'}`

export type SaveStage =
  | { stage: 'fetching' }
  | { stage: 'reading' }
  | { stage: 'pictures'; done: number; total: number }
  | { stage: 'saving' }

export function progressText(progress: SaveStage): string {
  switch (progress.stage) {
    case 'fetching':
      return 'Fetching the page…'
    case 'reading':
      return 'Finding the article…'
    case 'pictures':
      return `Saving pictures… ${progress.done} of ${progress.total}`
    case 'saving':
      return 'Saving…'
  }
}

const pictures = (n: number) => `${n} picture${n === 1 ? '' : 's'}`

export function savedText(failed: number, capped: number): string {
  if (!failed && !capped) return 'Saved.'
  if (!capped) return `Saved, without ${pictures(failed)} that couldn’t be fetched.`
  if (!failed) return `Saved, without ${pictures(capped)} past the ${MAX_ARTICLE_PICTURES} an article keeps.`
  return `Saved, without ${pictures(failed + capped)}: ${failed} couldn’t be fetched, and ${capped} were past the ${MAX_ARTICLE_PICTURES} an article keeps.`
}

export const cardLine = (site: string, words: number) => `From ${site} · ${readTimeText(words)}`

const VIEW_NAMES: Record<ArticlesView, string> = { inbox: 'Inbox', archive: 'Archive' }

/** A tab's link text, with how many articles it holds. */
export const viewLabel = (view: ArticlesView, count: number) => `${VIEW_NAMES[view]} (${count})`

export const READ_STATE_TEXT: Record<ArticleReadState, string> = { unread: 'Unread', started: 'Started', read: 'Read' }

/** What the Articles page says after each of its buttons. */
export const DONE_TEXT = {
  deleted: 'Article deleted.',
  archived: 'Archived.',
  unarchived: 'Moved to your inbox.',
  read: 'Marked as read.',
  unread: 'Marked as unread.',
  'mail-on': 'Your Folio email address is ready.',
  'mail-new': 'Your new address is ready. The old one no longer works.',
  'mail-off': 'Your Folio email address is off. Mail already waiting stays until you save or discard it.',
} as const

export type ArticlesDone = keyof typeof DONE_TEXT
