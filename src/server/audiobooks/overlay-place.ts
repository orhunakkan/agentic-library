import '@tanstack/react-start/server-only'
import type { ChapterMap } from '../../shared/audiobooks/chapter-map.ts'
import { type AudioWindow, chapterMapFrom, matchClips } from '../../shared/audiobooks/overlay.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { openTextBook } from '../books/book.ts'
import type { Db } from '../db.ts'

/** What placing an audiobook's clips found: how many of them, and the chapter map they give. */
export interface Placed {
  matched: number
  total: number
  map: ChapterMap
}

/** An audiobook's chapters, each as its window in one of its files. */
export const audioWindows = (db: Db, audiobookId: string) =>
  db<AudioWindow[]>`
    select position, file_n as "fileN", start_ms as "startMs", duration_ms as "durationMs"
    from user_book_audio_chapters where book_id = ${audiobookId}`

/**
 * Finds the reader's audiobook's clips on the pages of their ebook, as `matchClips` does, and stores each clip's place
 * in one statement (none for a clip not found, or for every clip when the ebook can't be opened), only while the two
 * are still paired, so a pairing that took over meanwhile keeps its own places. Answers the chapter
 * map the clips give, for the caller to store through the pair; null when the audiobook has no clips of its own, so a
 * plain audiobook keeps its title match.
 */
export async function placeClips(db: Db, userId: number, audiobookId: string, ebookId: string): Promise<Placed | null> {
  const clips = await db<{ seq: number; text: string; fileN: number; startMs: number }[]>`
    select seq, text, file_n as "fileN", start_ms as "startMs" from user_book_overlay_clips
    where book_id = ${audiobookId} and not aligned order by seq`
  if (!clips.length) return null
  const book = await openTextBook(db, userId, privateBookSlug(ebookId))
  const pages = book ? await book.pages() : []
  const places = matchClips(pages, clips)
  const pageOf = places.map((place) => (place ? pages[place.pageIndex] : undefined))
  await db`
    update user_book_overlay_clips c
    set ebook_chapter = m.chapter, page = m.page, start_offset = m.start_offset, end_offset = m.end_offset
    from unnest(
      ${clips.map((c) => c.seq)}::int[],
      ${pageOf.map((page) => page?.chapterIndex ?? null) as number[]}::int[],
      ${pageOf.map((page) => page?.page ?? null) as number[]}::int[],
      ${places.map((place) => place?.start ?? null) as number[]}::int[],
      ${places.map((place) => place?.end ?? null) as number[]}::int[]
    ) as m (seq, chapter, page, start_offset, end_offset)
    where c.book_id = ${audiobookId} and c.seq = m.seq
      and exists (select 1 from user_books a where a.id = ${audiobookId} and a.ebook_id = ${ebookId})`
  const chapters = await audioWindows(db, audiobookId)
  const map = chapterMapFrom(
    chapters,
    clips.map((clip, i) => ({ ...clip, ebookChapter: pageOf[i]?.chapterIndex ?? null })),
  )
  return { matched: places.filter(Boolean).length, total: clips.length, map }
}
