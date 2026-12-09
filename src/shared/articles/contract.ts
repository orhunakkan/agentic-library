import type { InstanceLimits } from '../limits/limits.ts'

export const MAX_ARTICLE_URL_LENGTH = 2000
export const MAX_PAGE_BYTES = 5 * 1024 * 1024
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024
export const MAX_PAGE_PICTURES = 500
export const MAX_ARTICLE_PICTURES = 40
export const MIN_ARTICLE_CHARACTERS = 500
export const PICTURE_MAX_CHOSEN_WIDTH = 1600

export const ARTICLE_URL_PROBLEMS = [
  'empty',
  'too_long',
  'not_url',
  'scheme',
  'port',
  'credentials',
  'private_host',
  'own_site',
] as const
export type ArticleUrlProblem = (typeof ARTICLE_URL_PROBLEMS)[number]

export const WEB_FETCH_PROBLEMS = [
  'blocked',
  'page_not_found',
  'refused',
  'not_html',
  'too_large',
  'too_many_redirects',
  'unavailable',
] as const
export type WebFetchProblem = (typeof WEB_FETCH_PROBLEMS)[number]

export type ArticleErrorCode =
  | 'signed_out'
  | 'invalid'
  | 'not_found'
  | 'exists'
  | 'expired'
  | 'quota'
  | 'limited'
  | 'busy'
  | 'failed'
  | WebFetchProblem

export interface ArticleFetch {
  fetch: string
  finalUrl: string
  html: string
}

export interface ArticleView {
  id: string
  title: string
  site: string
  url: string
  words: number
  savedAt: string
  readHref: string
  /** When the reader archived it, or null while it is in their inbox. */
  archivedAt: string | null
  read: ArticleReadState
}

/** How far the reader got: read is finished; started is reading or did not finish; anything else is unread. */
export type ArticleReadState = 'unread' | 'started' | 'read'

/** The Articles page's tabs. */
export type ArticlesView = 'inbox' | 'archive'

export type ArticlesState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | {
      state: 'ready'
      articles: ArticleView[]
      max: number
      limits: InstanceLimits
      testHosts: string[]
      imageBytesUsed: number
      /** Email to Folio: the reader's address, or null when they have none; null when the server has it off. */
      mail: { address: string | null } | null
    }

export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
