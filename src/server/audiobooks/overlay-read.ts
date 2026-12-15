import '@tanstack/react-start/server-only'
import {
  type ClipPassage,
  chapterHolding,
  type OverlayClip,
  type OverlayState,
} from '../../shared/audiobooks/overlay.ts'
import { parseBookSlug, privateBookSlug } from '../../shared/content/book-slug.ts'
import { chapterPageHref } from '../../shared/content/navigation.ts'
import { isInt } from '../../shared/lib/json-shape.ts'
import { openTextBook } from '../books/book.ts'
import type { Db } from '../db.ts'
import { signedInRead } from '../signed-in.ts'
import { audioWindows } from './overlay-place.ts'
import { pairedAudiobook } from './pairing.ts'

const MAX_CHAPTER = 999
const MAX_POSITION = 1000

/**
 * Which clips to read: one ebook chapter's, of every audio chapter, for "Listen from here" on its pages; or one audio
 * chapter's (an episode, by its position), in every ebook chapter it reads, for marking it as it plays.
 */
export type ClipsOf = { chapter: number } | { episode: string }

interface StoredClip {
  fileN: number
  startMs: number
  endMs: number
  slug: string
  page: number
  start: number
  end: number
}

function placeOf(of: ClipsOf): { chapter: number | null; position: number | null } | null {
  if ('chapter' in of) return isInt(of.chapter, 0, MAX_CHAPTER) ? { chapter: of.chapter, position: null } : null
  const position = /^\d{1,4}$/.test(of.episode) ? Number(of.episode) : -1
  return isInt(position, 1, MAX_POSITION) ? { chapter: null, position } : null
}

/** Reads the text of clips from the ebook's pages: each one's passage, or undefined when its page is gone. */
async function passagesIn(db: Db, userId: number, ebookSlug: string) {
  const book = await openTextBook(db, userId, ebookSlug)
  const pages = book ? await book.pages() : []
  const byHref = new Map(pages.map((page, pageIndex) => [page.href, { page, pageIndex }]))
  return ({ pageHref, start, end }: OverlayClip): ClipPassage | undefined => {
    const found = byHref.get(pageHref)
    if (!found) return undefined
    const { chapterSlug, page, chapterIndex, chapterTitle, label, text } = found.page
    return {
      chapter: chapterSlug,
      page,
      chapterIndex,
      chapterTitle,
      label,
      pageIndex: found.pageIndex,
      text: text.slice(start, end),
    }
  }
}

/**
 * The read-along clips of the reader's ebook found in one ebook chapter, or narrated by one audio chapter, through the
 * audiobook paired with it, in reading order. Each is timed within the audio chapter whose window holds its start, as
 * the player's episodes count. An audio chapter's clips carry their text, so the player can highlight the sentence
 * it narrates without the reader open. 'none' when the ebook has no paired audiobook with clips, or isn't the reader's.
 */
export function overlayClipsState(request: Request, ebookSlug: string, of: ClipsOf): Promise<OverlayState> {
  return signedInRead(request, 'read-along clips', async ({ session, db }): Promise<OverlayState> => {
    const parsed = parseBookSlug(ebookSlug)
    const place = placeOf(of)
    if (parsed?.kind !== 'private' || !place) return { state: 'none' }
    const ebookId = parsed.id
    const audiobook = await pairedAudiobook(db, session.userId, ebookId)
    if (!audiobook) return { state: 'none' }
    const [windows, stored, any] = await Promise.all([
      audioWindows(db, audiobook.id),
      db<StoredClip[]>`
        select c.file_n as "fileN", c.start_ms as "startMs", c.end_ms as "endMs", ch.slug, c.page,
          c.start_offset as start, c.end_offset as "end"
        from user_book_overlay_clips c
        join user_book_chapters ch on ch.book_id = ${ebookId} and ch.position = c.ebook_chapter
        left join user_book_audio_chapters a on a.book_id = c.book_id and a.position = ${place.position}
        where c.book_id = ${audiobook.id} and c.ebook_chapter is not null
          and (${place.chapter}::int is null or c.ebook_chapter = ${place.chapter})
          and (${place.position}::int is null or (c.file_n = a.file_n and c.start_ms >= a.start_ms
            and c.start_ms < a.start_ms + a.duration_ms))
        order by c.seq`,
      db`select 1 from user_book_overlay_clips where book_id = ${audiobook.id} limit 1`,
    ])
    if (!any.length) return { state: 'none' }
    const clips: OverlayClip[] = []
    for (const clip of stored) {
      const window = chapterHolding(windows, clip.fileN, clip.startMs)
      if (!window) continue
      clips.push({
        episode: String(window.position),
        fromMs: clip.startMs - window.startMs,
        toMs: Math.min(clip.endMs, window.startMs + window.durationMs) - window.startMs,
        pageHref: chapterPageHref(privateBookSlug(ebookId), clip.slug, clip.page),
        start: clip.start,
        end: clip.end,
      })
    }
    if ('chapter' in of || !clips.length) return { state: 'ready', clips }
    const passageOf = await passagesIn(db, session.userId, ebookSlug)
    const withText = clips.map((clip) => {
      const passage = passageOf(clip)
      return passage ? { ...clip, passage } : clip
    })
    return { state: 'ready', clips: withText }
  })
}
