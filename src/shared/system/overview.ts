/**
 * What the System page shows about the whole site, for its admins and auditors. Every number is a total for the site,
 * never one reader's, and nothing names a reader or a book.
 */

export interface ReaderTotals {
  accounts: number
  admins: number
  auditors: number
  disabled: number
  newIn30Days: number
  /** Accounts with a browser session seen in the last 24 hours. */
  activeIn24Hours: number
  /** Accounts with a browser session seen in the last 7 days, the longest an idle session is kept. */
  activeIn7Days: number
}

/** The site's ready books, audiobooks and articles, and its notes. */
export interface LibraryTotals {
  books: number
  audiobooks: number
  articles: number
  notes: number
}

/** The kinds of data the database's size is split into, by the tables that hold them. */
export const STORAGE_PARTS = ['text', 'search', 'pictures', 'notes', 'activity', 'other'] as const
export type StoragePart = (typeof STORAGE_PARTS)[number]

/** Sizes in bytes. */
export interface StorageTotals {
  database: number
  /** The database's size by kind; `other` is the rest, so the parts add up to `database`. */
  parts: Record<StoragePart, number>
  /** Null when audiobooks are off. `free` is null when the audiobooks' disk couldn't be read. */
  audio: { bytes: number; free: number | null } | null
}

/** Requests the app answered: those that failed with a 5xx, and those that took over a second to start answering. */
export interface RequestTotals {
  requests: number
  errors: number
  slow: number
}

/** The site's requests over the last 24 hours and 30 days, and the oldest hour counted, or null before the first. */
export interface ServerRequests {
  day: RequestTotals
  month: RequestTotals
  since: string | null
}

/** Null for a group means it couldn't be counted just now; the log says why. */
export interface ServerOverview {
  readers: ReaderTotals | null
  library: LibraryTotals | null
  storage: StorageTotals | null
  requests: ServerRequests | null
}
