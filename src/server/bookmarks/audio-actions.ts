import '@tanstack/react-start/server-only'
import {
  type AudioBookmarkView,
  MAX_AUDIO_BOOKMARKS_PER_BOOK,
  MAX_AUDIO_BOOKMARKS_PER_USER,
  momentAnchor,
} from '~/shared/bookmarks/audio'
import type { AudioBook } from '~/shared/content/schema'
import { type BookPage, pageIndexOf } from '~/shared/highlights/page-text'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson } from '../auth.ts'
import { type Book, openBook } from '../books/book.ts'
import { type BookRef, slugOf } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { signedInEndpoints, signedInRead } from '../signed-in.ts'
import type { BookmarkErrorCode } from './actions.ts'
import { type AudioBookmarkCreateInput, parseAudioBookmarkChange, parseAudioBookmarkCreate } from './audio-input.ts'
import {
  createAudioBookmark,
  deleteAudioBookmark,
  listAudioForBook,
  type NewAudioBookmark,
  setAudioBookmarkNote,
} from './audio-store.ts'
import { toAudioBookmarkView, toAudioBookmarkViews } from './audio-view.ts'

/** A note of 5,000 characters can take 20,000 bytes, and more once JSON escapes it. */
const MAX_BODY_BYTES = 32 * 1024

const audioBookmarks = signedInEndpoints<BookmarkErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = audioBookmarks

type Moment =
  | { ok: true; ref: BookRef; moment: NewAudioBookmark; pages: readonly BookPage[]; audio: AudioBook | null }
  | { ok: false; response: Response }

async function momentFor(db: Pool, userId: number, input: AudioBookmarkCreateInput): Promise<Moment> {
  const book = await openBook(db, userId, input.book)
  if (input.kind === 'voice') {
    if (book?.format !== 'text') return { ok: false, response: fail(404, 'not_found') }
    const pages = await book.pages()
    const page = pages[pageIndexOf(pages, input.position)]
    if (!page) return { ok: false, response: fail(400, 'invalid') }
    const anchor = momentAnchor(page.text, input.offset)
    if (!anchor) return { ok: false, response: fail(400, 'invalid') }
    const moment: NewAudioBookmark = { kind: 'voice', chapter: page.chapterSlug, page: page.page, ...anchor }
    return { ok: true, ref: book.ref, moment, pages, audio: null }
  }
  const audio = await book?.audio()
  if (!book || !audio) return { ok: false, response: fail(404, 'not_found') }
  const episode = audio.episodes.find((e) => e.id === input.episode)
  if (!episode || input.positionMs > episode.durationMs) return { ok: false, response: fail(400, 'invalid') }
  const moment: NewAudioBookmark = {
    kind: 'episode',
    episode: episode.id,
    positionMs: Math.floor(input.positionMs / 1000) * 1000,
  }
  return { ok: true, ref: book.ref, moment, pages: [], audio }
}

/** What a book's listening bookmarks are shown with: its text's pages, and its recording. */
interface Sources {
  pages: readonly BookPage[]
  audio: AudioBook | null
}

/** Null for an audiobook whose recording is gone. */
async function sourcesOf(book: Book): Promise<Sources | null> {
  if (book.format === 'audio') {
    const audio = await book.audio()
    return audio && { pages: [], audio }
  }
  const [pages, audio] = await Promise.all([book.pages(), book.ref.slug === null ? null : book.audio()])
  return { pages, audio }
}

export const handleAudioBookmarkCreate = (request: Request) =>
  audioBookmarks.post(
    request,
    { log: 'audio bookmark create', parse: parseAudioBookmarkCreate },
    async ({ session, db, input }) => {
      const found = await momentFor(db, session.userId, input)
      if (!found.ok) return found.response
      const result = await createAudioBookmark(db, session.userId, found.ref, found.moment)
      if (result === 'missing') return fail(404, 'not_found')
      if (result === 'limit-book') return fail(409, 'quota', { scope: 'book', max: MAX_AUDIO_BOOKMARKS_PER_BOOK })
      if (result === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_AUDIO_BOOKMARKS_PER_USER })
      const bookmark = toAudioBookmarkView(result.row, found.pages, found.audio)
      return noStoreJson(result.created ? 201 : 200, { bookmark })
    },
  )

export const handleAudioBookmarkChange = (request: Request, id: string) =>
  audioBookmarks.post(
    request,
    {
      log: 'audio bookmark change',
      before: () => (isUuid(id) ? undefined : fail(404, 'not_found')),
      parse: parseAudioBookmarkChange,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      if (input.intent === 'delete')
        return (await deleteAudioBookmark(db, userId, id)) ? noStoreJson(200, { ok: true }) : fail(404, 'not_found')
      const changed = await setAudioBookmarkNote(db, userId, id, input.note)
      const book = changed && (await openBook(db, userId, slugOf(changed.ref)))
      const sources = book && (await sourcesOf(book))
      if (!changed || !sources) return fail(404, 'not_found')
      return noStoreJson(200, { bookmark: toAudioBookmarkView(changed.row, sources.pages, sources.audio) })
    },
  )

export type AudioBookmarksState =
  | { state: 'signed_out' }
  | { state: 'not_found' }
  | { state: 'unavailable' }
  | { state: 'ready'; bookmarks: AudioBookmarkView[] }

export function audioBookmarksState(request: Request, slug: string): Promise<AudioBookmarksState> {
  return signedInRead(request, 'audio bookmarks', async ({ session, db }) => {
    const book = await openBook(db, session.userId, slug)
    if (!book) return { state: 'not_found' }
    const [rows, sources] = await Promise.all([listAudioForBook(db, session.userId, book.ref), sourcesOf(book)])
    if (!sources) return { state: 'not_found' }
    return { state: 'ready', bookmarks: toAudioBookmarkViews(rows, sources.pages, sources.audio) }
  })
}
