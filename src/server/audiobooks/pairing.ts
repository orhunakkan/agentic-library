import '@tanstack/react-start/server-only'
import { autoMap, type ChapterMap, parseChapterMap } from '../../shared/audiobooks/chapter-map.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import type { AudiobookPlayerInput, PairChapterMap, PrivateCoverMeta } from '../../shared/content/private-book.ts'
import { type CoverColumns, coverMetaOf } from '../book-details/store.ts'
import type { Db, Pool } from '../db.ts'
import { COVER_COLUMNS } from '../user-books.ts'
import { alignAudiobook } from './align-place.ts'
import { placeClips } from './overlay-place.ts'
import { audiobookChapters } from './store.ts'

/** One side of an audiobook and ebook pair, as the other side's page names it. */
export interface PairedBook {
  id: string
  title: string
  author: string
}

export type PairResult = 'ok' | 'missing' | 'not_ebook' | 'taken'

/**
 * Pairs the reader's ready audiobook with one of their own ready text books that isn't an article, moving the
 * audiobook off any ebook it had. Refused when another of their audiobooks has that ebook already. Postgres keeps the
 * two books with one reader and one audiobook per ebook (`0031_audiobook_ebook.sql`); the rest is checked here, under
 * the user-row lock. An audiobook with read-along clips then has them found on the ebook's pages, and one with a
 * transcript has the ebook's sentences found in it; either makes the chapter map too.
 */
export async function pairAudiobook(
  pool: Pool,
  userId: number,
  audiobookId: string,
  ebookId: string,
): Promise<PairResult> {
  const result = await pool.begin(async (tx): Promise<PairResult> => {
    await tx`select id from users where id = ${userId} for update`
    const audiobook = await tx`
      select 1 from user_books
      where id = ${audiobookId} and user_id = ${userId} and status = 'ready' and format = 'audio'`
    if (!audiobook.length) return 'missing'
    /** Locked so a delete in another tab waits, and then this sees the ebook gone, instead of failing the key. */
    const ebook = await tx`
      select 1 from user_books
      where id = ${ebookId} and user_id = ${userId} and status = 'ready' and format is null and article_url is null
      for key share`
    if (!ebook.length) return 'not_ebook'
    const holder = await tx`
      select 1 from user_books where ebook_id = ${ebookId} and user_id = ${userId} and id <> ${audiobookId}`
    if (holder.length) return 'taken'
    await tx`update user_books set ebook_id = ${ebookId} where id = ${audiobookId}`
    /** Marks made from a transcript are places in the ebook it had, which may be another. */
    await tx`delete from user_book_overlay_clips where book_id = ${audiobookId} and aligned`
    await tx`update audio_transcripts set matched = null, sentences = null where book_id = ${audiobookId}`
    await writeMap(tx, audiobookId, await matchChapters(tx, audiobookId, ebookId))
    return 'ok'
  })
  if (result === 'ok') await placeNarration(pool, userId, audiobookId, ebookId)
  return result
}

/**
 * Marks the ebook's sentences from the audiobook's transcript, when it has one, or else places a narrated audiobook's
 * own clips on the ebook's pages, and stores the chapter map either gives, while the two are still paired. Done outside the pairing's transaction, as opening and searching a long book takes a while; a pair
 * changed meanwhile keeps its own map.
 */
async function placeNarration(db: Pool, userId: number, audiobookId: string, ebookId: string): Promise<void> {
  if (await alignAudiobook(db, userId, audiobookId, ebookId)) return
  const placed = await placeClips(db, userId, audiobookId, ebookId)
  /** With no clip found, as in another edition, the title match stays rather than a map of nothing. */
  if (!placed?.matched) return
  await db`
    update user_book_audio_chapters c set ebook_chapter = m.chapter
    from unnest(${placed.map as number[]}::int[]) with ordinality as m (chapter, p)
    where c.book_id = ${audiobookId} and c.position = m.p
      and exists (select 1 from user_books a where a.id = ${audiobookId} and a.ebook_id = ${ebookId})`
}

/**
 * Unpairs the reader's ready audiobook and clears its chapter map, and the marks made from its transcript; false when
 * there is no such audiobook.
 */
export async function unpairAudiobook(db: Db, userId: number, audiobookId: string): Promise<boolean> {
  /** One statement, so the pair and its map go together. */
  const result = await db`
    with unpaired as (
      update user_books set ebook_id = null
      where id = ${audiobookId} and user_id = ${userId} and status = 'ready' and format = 'audio'
      returning id
    ), cleared as (
      update user_book_audio_chapters set ebook_chapter = null
      where book_id in (select id from unpaired) and ebook_chapter is not null
    ), unmarked as (
      delete from user_book_overlay_clips where book_id in (select id from unpaired) and aligned
    ), uncounted as (
      update audio_transcripts set matched = null, sentences = null where book_id in (select id from unpaired)
    )
    select 1 from unpaired`
  return result.length > 0
}

/** The audiobook's chapters matched to the ebook's by autoMap. */
async function matchChapters(db: Db, audiobookId: string, ebookId: string): Promise<ChapterMap> {
  const audio = await db<{ title: string; durationMs: number }[]>`
    select title, duration_ms as "durationMs" from user_book_audio_chapters
    where book_id = ${audiobookId} order by position`
  const text = await db<{ title: string; pageCount: number }[]>`
    select title, jsonb_array_length(pages) as "pageCount" from user_book_chapters
    where book_id = ${ebookId} order by position`
  return autoMap(audio, text)
}

/** Stores a map, entry `i` on audio chapter `i + 1`, in one statement. */
async function writeMap(db: Db, audiobookId: string, map: ChapterMap): Promise<void> {
  await db`
    update user_book_audio_chapters c set ebook_chapter = m.chapter
    from unnest(${map as number[]}::int[]) with ordinality as m (chapter, p)
    where c.book_id = ${audiobookId} and c.position = m.p`
}

/** The reader's ready, paired audiobook's chapter map with its ready ebook, or null when it has none. */
export async function chapterMap(db: Db, userId: number, audiobookId: string): Promise<PairChapterMap | null> {
  const [pair] = await db<{ ebookId: string }[]>`
    select e.id as "ebookId"
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
    where a.id = ${audiobookId} and a.user_id = ${userId} and a.status = 'ready' and a.format = 'audio'
      and e.status = 'ready'`
  return pair ? readMap(db, audiobookId, pair.ebookId) : null
}

/** The stored map between an audiobook and the ebook it is paired with, read once the pair is known. */
async function readMap(db: Db, audiobookId: string, ebookId: string): Promise<PairChapterMap> {
  const [textChapters, audio] = await Promise.all([
    db<{ slug: string; title: string }[]>`
      select slug, title from user_book_chapters where book_id = ${ebookId} order by position`,
    db<{ ebookChapter: number | null }[]>`
      select ebook_chapter as "ebookChapter" from user_book_audio_chapters
      where book_id = ${audiobookId} order by position`,
  ])
  return {
    ebookId,
    ebookSlug: privateBookSlug(ebookId),
    textChapters: [...textChapters],
    /** A match past the ebook's last chapter can't be followed, so it reads as none. */
    map: audio.map(({ ebookChapter }) =>
      ebookChapter !== null && ebookChapter < textChapters.length ? ebookChapter : null,
    ),
  }
}

/** The ebook the reader's ready audiobook is paired with, under the user-row lock, with both books' chapter counts. */
async function lockedPair(tx: Db, userId: number, audiobookId: string) {
  await tx`select id from users where id = ${userId} for update`
  const [pair] = await tx<{ ebookId: string; audioCount: number; textCount: number }[]>`
    select e.id as "ebookId",
      (select count(*)::int from user_book_audio_chapters where book_id = a.id) as "audioCount",
      (select count(*)::int from user_book_chapters where book_id = e.id) as "textCount"
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
    where a.id = ${audiobookId} and a.user_id = ${userId} and a.status = 'ready' and a.format = 'audio'
      and e.status = 'ready'`
  return pair ?? null
}

/**
 * Saves the reader's own matches for their paired audiobook: 'missing' when it isn't paired, 'invalid' when the map
 * doesn't have one entry per audio chapter, each none or one of the ebook's chapters.
 */
export function saveChapterMap(
  pool: Pool,
  userId: number,
  audiobookId: string,
  map: ChapterMap,
): Promise<'ok' | 'missing' | 'invalid'> {
  return pool.begin(async (tx) => {
    const pair = await lockedPair(tx, userId, audiobookId)
    if (!pair) return 'missing'
    const checked = parseChapterMap(map, pair.audioCount, pair.textCount)
    if (!checked) return 'invalid'
    await writeMap(tx, audiobookId, checked)
    return 'ok'
  })
}

/**
 * Matches the reader's paired audiobook to its ebook again, undoing their own matches; 'missing' when unpaired. A
 * narrated audiobook's clips are found on the ebook's pages again, or the ebook's sentences in its transcript, and its
 * map made from them.
 */
export async function rematch(pool: Pool, userId: number, audiobookId: string): Promise<'ok' | 'missing'> {
  const ebookId = await pool.begin(async (tx) => {
    const pair = await lockedPair(tx, userId, audiobookId)
    if (!pair) return null
    await writeMap(tx, audiobookId, await matchChapters(tx, audiobookId, pair.ebookId))
    return pair.ebookId
  })
  if (ebookId === null) return 'missing'
  await placeNarration(pool, userId, audiobookId, ebookId)
  return 'ok'
}

/** The ready ebook the reader's ready audiobook is paired with, or null. */
export async function pairedEbook(db: Db, userId: number, audiobookId: string): Promise<PairedBook | null> {
  const [row] = await db<PairedBook[]>`
    select e.id, e.title, e.author
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
    where a.id = ${audiobookId} and a.user_id = ${userId} and a.status = 'ready' and a.format = 'audio'
      and e.status = 'ready'`
  return row ?? null
}

/** The ready audiobook paired with the reader's ready ebook, with its cover for the player, or null. */
export async function pairedAudiobook(
  db: Db,
  userId: number,
  ebookId: string,
): Promise<(PairedBook & { cover: PrivateCoverMeta | null }) | null> {
  const [row] = await db<(PairedBook & CoverColumns)[]>`
    select a.id, a.title, a.author, ${db.unsafe(COVER_COLUMNS)}
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
      left join user_book_covers k on k.book_id = a.id
    where e.id = ${ebookId} and e.user_id = ${userId} and e.status = 'ready'
      and a.status = 'ready' and a.format = 'audio'`
  return row ? { id: row.id, title: row.title, author: row.author, cover: coverMetaOf(row) } : null
}

/**
 * The ready audiobook paired with the reader's ready ebook, with the chapters it plays and the map into the ebook, or
 * null. An ebook without one costs one query; with one, the chapters and the map follow in a second round trip.
 */
export async function pairedListening(
  db: Db,
  userId: number,
  ebookId: string,
): Promise<(AudiobookPlayerInput & { chapterMap: PairChapterMap | null }) | null> {
  const audiobook = await pairedAudiobook(db, userId, ebookId)
  if (!audiobook) return null
  const [chapters, map] = await Promise.all([
    audiobookChapters(db, userId, audiobook.id),
    readMap(db, audiobook.id, ebookId),
  ])
  return chapters.length ? { ...audiobook, chapters, chapterMap: map } : null
}

/** The reader's ready text books that aren't articles and no audiobook has yet, by title. */
export async function ebookChoices(db: Db, userId: number): Promise<PairedBook[]> {
  const rows = await db<PairedBook[]>`
    select b.id, b.title, b.author from user_books b
    where b.user_id = ${userId} and b.status = 'ready' and b.format is null and b.article_url is null
      and not exists (select 1 from user_books a where a.ebook_id = b.id)
    order by lower(b.title), b.id`
  return [...rows]
}
