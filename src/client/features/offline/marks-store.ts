import type { LoadAnswer as BookmarkLoadAnswer } from '~/client/features/bookmarks/bookmark-list'
import type { HighlightLoadAnswer } from '~/client/features/highlights/highlight-list'
import type { CollectionState, Entry } from '~/client/lib/optimistic-collection'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import { isHighlightColor } from '~/shared/highlights/colors'
import type { HighlightView } from '~/shared/highlights/group'
import { DEFAULT_STYLE, isHighlightStyle } from '~/shared/highlights/styles'
import { parseTags } from '~/shared/highlights/tags'
import { isObject, isString } from '~/shared/lib/json-shape'
import { offlineBookUrl } from '~/shared/offline/book'
import { BOOKS_CACHE, existingCache, type OfflineEnv, offlineEnv, parseCached } from './store'

/** The cache of each downloaded book's highlights and bookmarks, kept beside the copies. */
export const MARKS_CACHE = 'folio-marks-v1'

export const marksUrl = (slug: string) => `/offline-marks/${slug}.json`

/** What the reader saw of a book's highlights and bookmarks when online, as an account's, for reading offline. */
export interface OfflineMarks {
  v: 1
  account: string
  book: string
  highlights: HighlightView[]
  bookmarks: BookmarkView[]
  savedAt: number
}

export type MarksToSave = Omit<OfflineMarks, 'v' | 'savedAt'>

export const isNote = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isStatus = (value: unknown) => value === 'ok' || value === 'moved' || value === 'missing'
const isPlace = (value: unknown) => value === null || (isObject(value) && isString(value.pageHref))

/** A highlight as a device keeps it: one kept before highlights had tags or styles has none. */
export type StoredHighlightView = Omit<HighlightView, 'tags' | 'style'> & Partial<Pick<HighlightView, 'tags' | 'style'>>

/** A highlight kept on the device, as the app shows it: with no tags, and a fill, when it was kept before either. */
export const withDefaults = (view: StoredHighlightView): HighlightView => ({
  ...view,
  tags: view.tags ?? [],
  style: view.style ?? DEFAULT_STYLE,
})

export const isHighlightView = (value: unknown): value is StoredHighlightView =>
  isObject(value) &&
  (value.tags === undefined || parseTags(value.tags) !== null) &&
  isString(value.id) &&
  isHighlightColor(value.color) &&
  (value.style === undefined || isHighlightStyle(value.style)) &&
  isNote(value.note) &&
  isString(value.text) &&
  isStatus(value.status) &&
  isPlace(value.place) &&
  isString(value.createdAt) &&
  isString(value.updatedAt)

export const isBookmarkView = (value: unknown): value is BookmarkView =>
  isObject(value) &&
  isString(value.id) &&
  isStatus(value.status) &&
  isString(value.opening) &&
  isPlace(value.place) &&
  isString(value.createdAt)

export function parseOfflineMarks(value: unknown): OfflineMarks | null {
  if (!isObject(value) || value.v !== 1 || !isString(value.account) || !isString(value.book)) return null
  const { highlights, bookmarks, savedAt } = value
  if (typeof savedAt !== 'number' || !Array.isArray(highlights) || !Array.isArray(bookmarks)) return null
  if (!highlights.every(isHighlightView) || !bookmarks.every(isBookmarkView)) return null
  return {
    v: 1,
    account: value.account,
    book: value.book,
    highlights: highlights.map(withDefaults),
    bookmarks,
    savedAt,
  }
}

const marksCache = (env: OfflineEnv) => existingCache(env, MARKS_CACHE)

let saving = true

/**
 * Stops this page writing snapshots, as signing out does before deleting them: a write waiting on a timer can't then
 * bring an account's highlights back. The next page writes them again.
 */
export function stopSavingMarks(): void {
  saving = false
}

export async function saveMarks(marks: MarksToSave, env: OfflineEnv = offlineEnv()): Promise<void> {
  if (!env.caches || !saving) return
  const snapshot: OfflineMarks = { v: 1, ...marks, savedAt: env.now() }
  await (await env.caches.open(MARKS_CACHE)).put(marksUrl(marks.book), Response.json(snapshot))
}

export async function readMarks(slug: string, env: OfflineEnv = offlineEnv()): Promise<OfflineMarks | null> {
  const marks = await parseCached(await (await marksCache(env))?.match(marksUrl(slug)), parseOfflineMarks)
  return marks?.book === slug ? marks : null
}

export async function removeMarks(slug: string, env: OfflineEnv = offlineEnv()): Promise<void> {
  await (await marksCache(env))?.delete(marksUrl(slug))
}

/** Deletes every snapshot: each is an account's, even one of a catalogue book. */
export async function forgetAllMarks(env: OfflineEnv = offlineEnv()): Promise<void> {
  await env.caches?.delete(MARKS_CACHE)
}

/** Deletes the snapshots that aren't `account`'s, and any it can't read. */
export async function forgetMarksNotOf(account: string, env: OfflineEnv = offlineEnv()): Promise<void> {
  const cache = await marksCache(env)
  for (const request of (await cache?.keys()) ?? []) {
    const marks = await parseCached(await cache?.match(request), parseOfflineMarks)
    if (marks?.account !== account) await cache?.delete(request)
  }
}

const withoutKey = <T>({ key: _, pending: __, ...item }: Entry<T>): T => item as T

/** Both lists as a snapshot keeps them, once both are ready and no change is on its way; otherwise null. */
export function marksToSave(
  highlights: { state: CollectionState; items: readonly Entry<HighlightView>[] },
  bookmarks: { state: CollectionState; items: readonly Entry<BookmarkView>[] },
): Pick<MarksToSave, 'highlights' | 'bookmarks'> | null {
  if (highlights.state !== 'ready' || bookmarks.state !== 'ready') return null
  if (highlights.items.some((h) => h.pending) || bookmarks.items.some((b) => b.pending)) return null
  return { highlights: highlights.items.map(withoutKey), bookmarks: bookmarks.items.map(withoutKey) }
}

const isDownloaded = async (book: string, env: OfflineEnv) =>
  (await (await existingCache(env, BOOKS_CACHE))?.match(offlineBookUrl(book))) !== undefined

/** Writes the snapshot when the book is downloaded on this device; whether it did. */
export async function saveMarksIfDownloaded(marks: MarksToSave, env: OfflineEnv = offlineEnv()): Promise<boolean> {
  if (!(await isDownloaded(marks.book, env))) return false
  await saveMarks(marks, env)
  return true
}

/** How a book's two lists are loaded from the server. */
export interface MarksLoaders {
  highlights: (book: string) => Promise<HighlightLoadAnswer>
  bookmarks: (book: string) => Promise<BookmarkLoadAnswer>
}

/** Loads both lists once and writes them as `account`'s; false, never a throw, when either doesn't load. */
export async function snapshotMarks(
  book: string,
  account: string,
  load: MarksLoaders,
  env: OfflineEnv = offlineEnv(),
): Promise<boolean> {
  try {
    const [highlights, bookmarks] = await Promise.all([load.highlights(book), load.bookmarks(book)])
    if (highlights.state !== 'ready' || bookmarks.state !== 'ready') return false
    await saveMarks({ account, book, highlights: highlights.highlights, bookmarks: bookmarks.bookmarks }, env)
    return true
  } catch {
    return false
  }
}

/** Loads a downloaded book's lists again and writes them, as after changes made offline were sent; whether it did. */
export async function refreshMarksIfDownloaded(
  book: string,
  account: string,
  load: MarksLoaders,
  env: OfflineEnv = offlineEnv(),
): Promise<boolean> {
  return (await isDownloaded(book, env)) && snapshotMarks(book, account, load, env)
}
