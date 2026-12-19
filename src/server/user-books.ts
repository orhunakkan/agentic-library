import '@tanstack/react-start/server-only'
import { type ArticleSummaryState, isMailArticle, MAIL_ARTICLE_PREFIX } from '../shared/articles/contract.ts'
import { privateBookHref, privateBookSlug } from '../shared/content/book-slug.ts'
import type { TextDirection } from '../shared/content/direction.ts'
import { chapterPageHref } from '../shared/content/navigation.ts'
import type { PrivateCoverMeta } from '../shared/content/private-book.ts'
import type { ChapterBook } from '../shared/content/schema.ts'
import type { SearchEntry } from '../shared/content/search-index.ts'
import type { BookUpload } from '../shared/import/blocks.ts'
import type { BookDetails } from '../shared/import/details.ts'
import { MAX_BOOK_HTML_BYTES, STALE_UPLOAD_HOURS } from '../shared/import/limits.ts'
import { countWords } from '../shared/import/render.ts'
import { slugify, uniqueSlug } from '../shared/import/slug.ts'
import type { InstanceLimits } from '../shared/limits/limits.ts'
import { isUuid } from '../shared/uuid.ts'
import { recordEvent } from './audit.ts'
import { type CoverColumns, coverMetaOf } from './book-details/store.ts'
import { imageBytesUsed } from './book-images/store.ts'
import type { Db, Pool } from './db.ts'
import { indexChapter } from './library-search/index.ts'
import { retryAtLocked } from './quota.ts'
import { queueEvent } from './webhooks/store.ts'

export interface UserBook {
  id: string
  title: string
  author: string
  language: string
  chapterCount: number
  htmlBytes: number
  readyAt: Date
  firstChapter: string
  details: BookDetails
  cover: PrivateCoverMeta | null
  format: 'audio' | null
  audioMs: number | null
}

export interface UserArticle {
  id: string
  title: string
  author: string
  language: string
  cover: PrivateCoverMeta | null
  url: string
  words: number
  savedAt: Date
  /** When the reader archived it, or null while it is in their inbox. */
  archivedAt: Date | null
  firstChapter: string
  summary: string | null
  summaryState: ArticleSummaryState | null
  /** The shelves the reader's AI model suggested, by name, less those added or dismissed. */
  suggestedShelves: string[]
}

export interface DetailColumns {
  description: string | null
  isbn: string | null
  publisher: string | null
  published_year: number | null
  series: string | null
  /** Postgres answers `numeric` as text, so "1.50". */
  series_number: string | null
}

export const detailsOf = (detailColumns: DetailColumns): BookDetails => ({
  description: detailColumns.description,
  isbn: detailColumns.isbn,
  publisher: detailColumns.publisher,
  publishedYear: detailColumns.published_year,
  series: detailColumns.series,
  seriesNumber: detailColumns.series_number === null ? null : Number(detailColumns.series_number),
})

export const COVER_COLUMNS =
  'k.width as cover_width, k.height as cover_height, k.sha256 as cover_sha256, k.source as cover_source'

export async function sweepStaleUploads(db: Db, userId: number): Promise<number> {
  const result = await db`
    delete from user_books
    where user_id = ${userId} and status = 'uploading'
      and created_at < now() - make_interval(hours => ${STALE_UPLOAD_HOURS})`
  return result.count
}

export type StartResult =
  | { ok: true; id: string; imageBytesLeft: number }
  | { ok: false; reason: 'quota'; max: number }
  | { ok: false; reason: 'rate'; retryAt: Date }
  | { ok: false; reason: 'exists'; id: string }
  | { ok: false; reason: 'room'; max: number }

export async function countedBooks(db: Db, userId: number): Promise<number> {
  const [count] = await db<{ n: string }[]>`
    select count(*) as n from user_books where user_id = ${userId} and article_url is null`
  return Number(count?.n ?? 0)
}

export async function countedArticles(db: Db, userId: number): Promise<number> {
  const [count] = await db<{ n: string }[]>`
    select count(*) as n from user_books where user_id = ${userId} and article_url is not null`
  return Number(count?.n ?? 0)
}

export async function findArticle(db: Db, userId: number, url: string): Promise<string | null> {
  const [row] = await db<{ id: string }[]>`
    select id from user_books
    where user_id = ${userId} and article_url = ${url} and status = 'ready'
    order by ready_at desc limit 1`
  return row?.id ?? null
}

export interface ArticleStart {
  url: string
}

export async function startImport(
  pool: Pool,
  userId: number,
  book: Omit<BookUpload, 'images' | 'pageProgression' | 'textDirection'> &
    Partial<Pick<BookUpload, 'images' | 'pageProgression' | 'textDirection'>>,
  now: Date,
  limits: InstanceLimits,
  article?: ArticleStart,
): Promise<StartResult> {
  const images = book.images ?? { count: 0, bytes: 0 }
  return pool.begin(async (tx): Promise<StartResult> => {
    await tx`select id from users where id = ${userId} for update`
    await sweepStaleUploads(tx, userId)
    const retryAt = await retryAtLocked(tx, userId, article ? 'article-save' : 'import', now)
    if (retryAt) return { ok: false, reason: 'rate', retryAt }
    if (article) {
      const existing = await findArticle(tx, userId, article.url)
      if (existing) return { ok: false, reason: 'exists', id: existing }
      if ((await countedArticles(tx, userId)) >= limits.articles)
        return { ok: false, reason: 'quota', max: limits.articles }
    } else {
      if ((await countedBooks(tx, userId)) >= limits.books) return { ok: false, reason: 'quota', max: limits.books }
    }
    const left = limits.userPictureBytes - (await imageBytesUsed(tx, userId))
    /** Only pictures need room, so a reader past a lowered limit can still import a book without any. */
    if (images.bytes > 0 && images.bytes > left) return { ok: false, reason: 'room', max: limits.userPictureBytes }
    const [row] = await tx<{ id: string }[]>`
      insert into user_books
        (user_id, title, author, language, chapter_count, description, isbn, publisher, published_year,
          series, series_number, image_count, image_bytes, article_url, page_progression, text_direction)
      values (${userId}, ${book.title}, ${book.author}, ${book.language}, ${book.chapterCount},
        ${book.details.description}, ${book.details.isbn}, ${book.details.publisher}, ${book.details.publishedYear},
        ${article ? null : book.details.series}, ${article ? null : book.details.seriesNumber},
        ${images.count}, ${images.bytes}, ${article?.url ?? null}, ${book.pageProgression ?? null},
        ${book.textDirection ?? null})
      returning id`
    if (!row) throw new Error('insert returned no row')
    return { ok: true, id: row.id, imageBytesLeft: Math.max(0, left - images.bytes) }
  })
}

export type ChapterResult = 'ok' | 'missing' | 'position' | 'too-big' | 'article-too-big'

const byteLength = (pages: readonly string[]) => pages.reduce((n, p) => n + Buffer.byteLength(p, 'utf8'), 0)

export async function storeChapter(
  pool: Pool,
  userId: number,
  bookId: string,
  position: number,
  chapter: { title: string; pages: string[] },
  limits: InstanceLimits,
): Promise<ChapterResult> {
  return pool.begin(async (tx): Promise<ChapterResult> => {
    const [book] = await tx<{ chapter_count: number; html_bytes: string; article_url: string | null }[]>`
      select chapter_count, html_bytes, article_url from user_books
      where id = ${bookId} and user_id = ${userId} and status = 'uploading'
      for update`
    if (!book) return 'missing'
    if (position >= book.chapter_count) return 'position'
    const [previous] = await tx<{ bytes: string }[]>`
      select (select coalesce(sum(octet_length(p)), 0) from jsonb_array_elements_text(pages) p) as bytes
      from user_book_chapters where book_id = ${bookId} and position = ${position}`
    const total = Number(book.html_bytes) - Number(previous?.bytes ?? 0) + byteLength(chapter.pages)
    if (book.article_url !== null && total > limits.articleTextBytes) {
      /** A refused article is deleted at once, so it holds no place in the quota and its pictures no room. */
      await tx`delete from user_books where id = ${bookId} and user_id = ${userId}`
      return 'article-too-big'
    }
    if (total > MAX_BOOK_HTML_BYTES) return 'too-big'

    const others = await tx<{ slug: string }[]>`
      select slug from user_book_chapters where book_id = ${bookId} and position <> ${position}`
    const slug = uniqueSlug(slugify(chapter.title) || `chapter-${position + 1}`, new Set(others.map((o) => o.slug)))
    await tx`
      insert into user_book_chapters (book_id, position, slug, title, pages, page_words)
      values (${bookId}, ${position}, ${slug}, ${chapter.title}, ${tx.json(chapter.pages)}, ${chapter.pages.map(countWords)})
      on conflict (book_id, position) do update
      set slug = excluded.slug, title = excluded.title, pages = excluded.pages, page_words = excluded.page_words`
    await indexChapter(tx, bookId, position, chapter.pages)
    await tx`update user_books set html_bytes = ${total} where id = ${bookId}`
    return 'ok'
  })
}

/** `exists` names the article already saved from the same address, when this upload of it was refused. */
export type FinishResult = 'ok' | 'missing' | 'incomplete' | { exists: string }

export interface FinishOptions {
  /** Added to what an article's audit event says, such as the way it was saved. */
  detail?: object
  /**
   * Refuses an article whose address was saved while this one was being uploaded. The app leaves it out, as its reader
   * is told at the start and may mean to keep both; a script sends the same address again and expects one article.
   */
  oncePerAddress?: boolean
}

interface FinishArticleParams {
  userId: number
  bookId: string
  articleUrl: string
  imageCount: number
  summariseArticles: boolean
  ip: string | null
  detail: object
  oncePerAddress: boolean
}

/** Finalises an uploaded article: checks duplicate address, counts words, marks ready, notifies webhooks and clears mail. */
async function finishArticleImport(
  tx: Db,
  { userId, bookId, articleUrl, imageCount, summariseArticles, ip, detail, oncePerAddress }: FinishArticleParams,
): Promise<'ok' | { exists: string }> {
  if (oncePerAddress || isMailArticle(articleUrl)) {
    /**
     * Two devices can open one newsletter, or a script send one address twice, and start saving it before either
     * finishes, as only a finished article is refused at the start: the later finish gives way, so it is saved once.
     */
    const [saved] = await tx<{ id: string }[]>`
      select id from user_books
      where user_id = ${userId} and article_url = ${articleUrl} and status = 'ready' and id <> ${bookId}
      limit 1`
    if (saved) {
      await tx`delete from user_books where id = ${bookId}`
      return { exists: saved.id }
    }
  }
  const chapters = await tx<{ pages: string[] }[]>`select pages from user_book_chapters where book_id = ${bookId}`
  const words = chapters.flatMap((c) => c.pages).reduce((total, page) => total + countWords(page), 0)
  /** With the reader's setting on, the article waits for its summary, which the caller then schedules. */
  await tx`
    update user_books
    set status = 'ready', ready_at = now(), article_words = ${words}, summary_leased_until = null,
      summary_state = ${summariseArticles ? 'pending' : null}
    where id = ${bookId}`
  await recordEvent(tx, 'article.saved', {
    userId,
    ip,
    detail: { id: bookId, pictures: imageCount, ...detail },
  })
  await queueEvent(tx, userId, 'article.saved', [bookId], privateBookSlug(bookId))
  /** A saved newsletter leaves the waiting mail once, whichever device saved it. */
  if (isMailArticle(articleUrl))
    await tx`
      delete from mail_items
      where user_id = ${userId} and kind = 'newsletter'
        and message_id = ${articleUrl.slice(MAIL_ARTICLE_PREFIX.length)}`
  return 'ok'
}

export async function finishImport(
  pool: Pool,
  userId: number,
  bookId: string,
  ip: string | null,
  { detail = {}, oncePerAddress = false }: FinishOptions = {},
): Promise<FinishResult> {
  return pool.begin(async (tx): Promise<FinishResult> => {
    /**
     * Held to the end, so turning summaries off waits for this article and then finds it waiting, or is seen here. For
     * `oncePerAddress` it is held alone, so two saves of one address finish one after the other.
     */
    const [reader] = await tx<{ summarise_articles: boolean }[]>`
      select summarise_articles from users where id = ${userId} ${oncePerAddress ? tx`for update` : tx`for share`}`
    const [book] = await tx<
      { chapter_count: number; html_bytes: string; image_count: number | null; article_url: string | null }[]
    >`
      select chapter_count, html_bytes, image_count, article_url from user_books
      where id = ${bookId} and user_id = ${userId} and status = 'uploading'
      for update`
    if (!book) return 'missing'
    const [stored] = await tx<{ chapters: string; images: string }[]>`
      select (select count(*) from user_book_chapters where book_id = ${bookId}) as chapters,
        (select count(*) from user_book_images where book_id = ${bookId}) as images`
    if (Number(stored?.chapters ?? 0) !== book.chapter_count) return 'incomplete'
    if (Number(stored?.images ?? 0) !== (book.image_count ?? 0)) return 'incomplete'
    if (book.article_url !== null) {
      return finishArticleImport(tx, {
        userId,
        bookId,
        articleUrl: book.article_url,
        imageCount: book.image_count ?? 0,
        summariseArticles: Boolean(reader?.summarise_articles),
        ip,
        detail,
        oncePerAddress,
      })
    }
    await tx`update user_books set status = 'ready', ready_at = now() where id = ${bookId}`
    await recordEvent(tx, 'book.imported', {
      userId,
      ip,
      detail: { bookId, chapters: book.chapter_count, htmlBytes: Number(book.html_bytes) },
    })
    return 'ok'
  })
}

export async function listBooks(db: Db, userId: number): Promise<UserBook[]> {
  const rows = await db<
    ({
      id: string
      title: string
      author: string
      language: string
      chapter_count: number
      html_bytes: string
      ready_at: Date
      first_chapter: string | null
      format: 'audio' | null
      audio_ms: string | null
    } & DetailColumns &
      CoverColumns)[]
  >`
    select b.id, b.title, b.author, b.language, b.chapter_count, b.html_bytes, b.ready_at, b.format, b.audio_ms,
      b.description, b.isbn, b.publisher, b.published_year, b.series, b.series_number, ${db.unsafe(COVER_COLUMNS)},
      (select c.slug from user_book_chapters c where c.book_id = b.id and c.position = 0) as first_chapter
    from user_books b left join user_book_covers k on k.book_id = b.id
    where b.user_id = ${userId} and b.status = 'ready' and b.article_url is null
    order by b.ready_at desc, b.id`
  return rows.map((book) => ({
    id: book.id,
    title: book.title,
    author: book.author,
    language: book.language,
    chapterCount: book.chapter_count,
    htmlBytes: Number(book.html_bytes),
    readyAt: book.ready_at,
    firstChapter: book.first_chapter ?? 'chapter-1',
    details: detailsOf(book),
    cover: coverMetaOf(book),
    format: book.format,
    audioMs: book.audio_ms === null ? null : Number(book.audio_ms),
  }))
}

function archivedFilter(db: Db, archived: boolean | undefined) {
  if (archived === undefined) return db``
  return archived ? db`and b.archived_at is not null` : db`and b.archived_at is null`
}

/**
 * The reader's ready articles, newest saved first: every one when `archived` is left out, the inbox for false and the
 * archive for true.
 */
export async function listArticles(
  db: Db,
  userId: number,
  { archived }: { archived?: boolean } = {},
): Promise<UserArticle[]> {
  const filed = archivedFilter(db, archived)
  const rows = await db<
    ({
      id: string
      title: string
      author: string
      language: string
      article_url: string
      article_words: number | null
      ready_at: Date
      archived_at: Date | null
      first_chapter: string | null
      summary: string | null
      summary_state: ArticleSummaryState | null
      suggested_shelves: string[]
    } & CoverColumns)[]
  >`
    select b.id, b.title, b.author, b.language, b.article_url, b.article_words, b.ready_at, b.archived_at,
      b.summary, b.summary_state, b.suggested_shelves,
      ${db.unsafe(COVER_COLUMNS)},
      (select c.slug from user_book_chapters c where c.book_id = b.id and c.position = 0) as first_chapter
    from user_books b left join user_book_covers k on k.book_id = b.id
    where b.user_id = ${userId} and b.status = 'ready' and b.article_url is not null ${filed}
    order by b.ready_at desc, b.id`
  return rows.map((article) => ({
    id: article.id,
    title: article.title,
    author: article.author,
    language: article.language,
    cover: coverMetaOf(article),
    url: article.article_url,
    words: article.article_words ?? 0,
    savedAt: article.ready_at,
    archivedAt: article.archived_at,
    firstChapter: article.first_chapter ?? 'chapter-1',
    summary: article.summary,
    summaryState: article.summary_state,
    suggestedShelves: article.suggested_shelves,
  }))
}

/**
 * Archives the reader's ready article, or with false moves it back to their inbox; false when they have no such
 * article. Archiving one already archived keeps the date it was first archived.
 */
export async function setArchived(db: Db, userId: number, bookId: string, archived: boolean): Promise<boolean> {
  const result = await db`
    update user_books
    set archived_at = ${archived ? db`coalesce(archived_at, now())` : db`null`}
    where id = ${bookId} and user_id = ${userId} and status = 'ready' and article_url is not null`
  return result.count > 0
}

/**
 * Leaves the reader's ready article waiting for a summary, unless it has one. One waiting already stays as it is, so a
 * button pressed twice asks the model once.
 */
export async function requestSummary(
  db: Db,
  userId: number,
  bookId: string,
): Promise<'waiting' | 'summarised' | 'missing'> {
  const mine = db`id = ${bookId} and user_id = ${userId} and status = 'ready' and article_url is not null`
  const asked = await db`
    update user_books set summary_state = 'pending', summary_leased_until = null
    where ${mine} and summary is null and summary_state is distinct from 'pending'`
  if (asked.count > 0) return 'waiting'
  const [article] = await db<{ summarised: boolean }[]>`
    select summary is not null as summarised from user_books where ${mine}`
  if (!article) return 'missing'
  return article.summarised ? 'summarised' : 'waiting'
}

/** The summary the reader's AI model wrote of their article; null when it has none, or isn't their article. */
export async function articleSummary(db: Db, userId: number, bookId: string): Promise<string | null> {
  const [article] = await db<{ summary: string | null }[]>`
    select summary from user_books
    where id = ${bookId} and user_id = ${userId} and status = 'ready' and article_url is not null`
  return article?.summary ?? null
}

/**
 * The reader's ready books (audiobooks among them) or articles, archived ones too, that are on no shelf, newest first.
 * One the Organise page has asked about is left out, and so is an article whose own card has shelves to suggest, or soon
 * will.
 */
export async function unshelvedIds(db: Db, userId: number, scope: 'books' | 'articles'): Promise<string[]> {
  const ofScope =
    scope === 'books'
      ? db`b.article_url is null`
      : db`b.article_url is not null and cardinality(b.suggested_shelves) = 0
          and b.summary_state is distinct from 'pending'`
  const rows = await db<{ id: string }[]>`
    select b.id from user_books b
    where b.user_id = ${userId} and b.status = 'ready' and ${ofScope}
      and not exists (select 1 from shelf_books s where s.user_book_id = b.id)
      and not exists (select 1 from organise_items i where i.user_book_id = b.id)
    order by b.ready_at desc, b.id`
  return rows.map((row) => row.id)
}

/** The address of each of the reader's saved articles among `ids`, by book id; a book or someone else's is left out. */
export async function articleUrls(db: Db, userId: number, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await db<{ id: string; article_url: string }[]>`
    select id, article_url from user_books
    where id = any(${[...ids]}::uuid[]) and user_id = ${userId} and article_url is not null`
  return new Map(rows.map((row) => [row.id, row.article_url]))
}

/** The most entries the palette gets for one reader's own books and chapters, so a huge library stays a small answer. */
export const MAX_OWN_SEARCH_ENTRIES = 5000

/**
 * What the ⌘K palette can find in the reader's own library: each ready book, article and audiobook, newest first, by
 * its title with its author as the context, and after each imported text book its chapters by title. An article's
 * one chapter repeats its title and an audiobook has no text, so they get the book entry alone.
 */
export async function listSearchEntries(db: Db, userId: number): Promise<SearchEntry[]> {
  const rows = await db<
    { id: string; title: string; author: string; chapter_slug: string | null; chapter_title: string | null }[]
  >`
    select b.id, b.title, b.author, c.slug as chapter_slug, c.title as chapter_title
    from user_books b
      left join user_book_chapters c on c.book_id = b.id and b.format is null and b.article_url is null
    where b.user_id = ${userId} and b.status = 'ready'
    order by b.ready_at desc, b.id, c.position
    limit ${MAX_OWN_SEARCH_ENTRIES}`
  const entries: SearchEntry[] = []
  let previous: string | null = null
  for (const row of rows) {
    if (row.id !== previous) {
      entries.push({ kind: 'book', title: row.title, context: row.author, href: privateBookHref(row.id) })
      previous = row.id
    }
    if (row.chapter_slug !== null && row.chapter_title !== null) {
      entries.push({
        kind: 'chapter',
        title: row.chapter_title,
        context: row.title,
        href: chapterPageHref(privateBookSlug(row.id), row.chapter_slug, 1),
      })
    }
  }
  return entries.slice(0, MAX_OWN_SEARCH_ENTRIES)
}

export async function deleteArticle(db: Db, userId: number, bookId: string): Promise<boolean> {
  const result = await db`
    delete from user_books where id = ${bookId} and user_id = ${userId} and article_url is not null`
  return result.count > 0
}

/** Deletes an upload that was never finished; a book or article that was is left alone. */
export async function discardUpload(db: Db, userId: number, bookId: string): Promise<void> {
  await db`delete from user_books where id = ${bookId} and user_id = ${userId} and status = 'uploading'`
}

/**
 * Deletes one of the reader's books. An ebook takes with it the marks an audiobook's transcript made in it, which hold
 * its sentences. They are deleted after it, not with it, as deleting it waits for any being made for the two; the
 * audiobook is no longer paired by then, so no more are.
 */
export async function deleteBook(db: Db, userId: number, bookId: string): Promise<boolean> {
  const [deleted] = await db<{ audiobook: string | null }[]>`
    delete from user_books b where b.id = ${bookId} and b.user_id = ${userId}
    returning (select a.id from user_books a where a.ebook_id = b.id) as audiobook`
  if (!deleted) return false
  if (deleted.audiobook)
    await db`
      with unpaired as (
        select id from user_books where id = ${deleted.audiobook} and ebook_id is null
      ), unmarked as (
        delete from user_book_overlay_clips where book_id in (select id from unpaired) and aligned
      )
      update audio_transcripts set matched = null, sentences = null where book_id in (select id from unpaired)`
  return true
}

export interface BookChapterRow {
  slug: string
  title: string
  pageCount: number
}

const chapterRowOf = (chapter: { slug: string; title: string; page_count: number }): BookChapterRow => ({
  slug: chapter.slug,
  title: chapter.title,
  pageCount: chapter.page_count,
})

export interface ReaderBook {
  title: string
  author: string
  language: string
  description: string | null
  cover: PrivateCoverMeta | null
  textDirection: TextDirection | null
  /** Which way the file's pages follow one another, as found at import; null when it didn't say. */
  pageProgression: TextDirection | null
  /** Whether the reader chose vertical text. */
  vertical: boolean
  chapters: BookChapterRow[]
  /** The words on each page, per chapter; null for a chapter stored without counts. */
  pageWords: (number[] | null)[]
  html: string | null
}

export async function loadReaderBook(
  db: Db,
  userId: number,
  bookId: string,
  chapterSlug: string,
  pageIndex: number,
): Promise<ReaderBook | null> {
  const [book] = await db<
    ({
      title: string
      author: string
      language: string
      description: string | null
      text_direction: TextDirection | null
      page_progression: TextDirection | null
      vertical: boolean
    } & CoverColumns)[]
  >`
    select b.title, b.author, b.language, b.description, b.text_direction, b.page_progression, b.vertical, ${db.unsafe(COVER_COLUMNS)}
    from user_books b left join user_book_covers k on k.book_id = b.id
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format is null`
  if (!book) return null
  const rows = await db<
    { slug: string; title: string; page_count: number; page_words: number[] | null; html: string | null }[]
  >`
    select c.slug, c.title, jsonb_array_length(c.pages) as page_count, c.page_words,
      case when c.slug = ${chapterSlug} then c.pages ->> ${pageIndex}::int end as html
    from user_book_chapters c join user_books b on b.id = c.book_id
    where c.book_id = ${bookId} and b.user_id = ${userId}
    order by c.position`
  return {
    title: book.title,
    author: book.author,
    language: book.language,
    description: book.description,
    cover: coverMetaOf(book),
    textDirection: book.text_direction,
    pageProgression: book.page_progression,
    vertical: book.vertical,
    chapters: rows.map(chapterRowOf),
    pageWords: rows.map((r) => r.page_words),
    html: rows.find((r) => r.slug === chapterSlug)?.html ?? null,
  }
}

export interface BookPageData {
  id: string
  title: string
  author: string
  language: string
  details: BookDetails
  openLibraryWork: string | null
  cover: PrivateCoverMeta | null
  readyAt: Date
  chapters: BookChapterRow[]
  imageCount: number
  articleUrl: string | null
  articleWords: number | null
  archivedAt: Date | null
  /** The direction the reader chose or the import found; null to follow the language. */
  textDirection: TextDirection | null
  /** Which way the file's pages follow one another, as found at import; null when it didn't say. */
  pageProgression: TextDirection | null
  /** Whether the reader chose vertical text. */
  vertical: boolean
}

export async function loadBookPage(db: Db, userId: number, bookId: string): Promise<BookPageData | null> {
  if (!isUuid(bookId)) return null
  const [book] = await db<
    ({
      title: string
      author: string
      language: string
      ready_at: Date
      open_library_work: string | null
      image_count: number | null
      article_url: string | null
      article_words: number | null
      archived_at: Date | null
      text_direction: TextDirection | null
      page_progression: TextDirection | null
      vertical: boolean
    } & DetailColumns &
      CoverColumns)[]
  >`
    select b.title, b.author, b.language, b.ready_at, b.open_library_work, b.image_count, b.article_url, b.article_words,
      b.archived_at, b.text_direction, b.page_progression, b.vertical, b.description, b.isbn, b.publisher, b.published_year, b.series, b.series_number,
      ${db.unsafe(COVER_COLUMNS)}
    from user_books b left join user_book_covers k on k.book_id = b.id
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format is null`
  if (!book) return null
  const rows = await db<{ slug: string; title: string; page_count: number }[]>`
    select c.slug, c.title, jsonb_array_length(c.pages) as page_count
    from user_book_chapters c join user_books b on b.id = c.book_id
    where c.book_id = ${bookId} and b.user_id = ${userId}
    order by c.position`
  return {
    id: bookId,
    title: book.title,
    author: book.author,
    language: book.language,
    details: detailsOf(book),
    openLibraryWork: book.open_library_work,
    cover: coverMetaOf(book),
    readyAt: book.ready_at,
    chapters: rows.map(chapterRowOf),
    imageCount: book.image_count ?? 0,
    articleUrl: book.article_url,
    articleWords: book.article_url === null ? null : (book.article_words ?? 0),
    textDirection: book.text_direction,
    pageProgression: book.page_progression,
    vertical: book.vertical,
    archivedAt: book.archived_at,
  }
}

export interface BookOutline {
  title: string
  chapters: BookChapterRow[]
}

export async function loadOutlines(db: Db, userId: number, ids: readonly string[]): Promise<Map<string, BookOutline>> {
  const wanted = [...new Set(ids)].filter(isUuid)
  const outlines = new Map<string, BookOutline>()
  if (!wanted.length) return outlines
  const rows = await db<
    { id: string; title: string; slug: string | null; chapter_title: string | null; page_count: number | null }[]
  >`
    select b.id, b.title, c.slug, c.title as chapter_title, jsonb_array_length(c.pages) as page_count
    from user_books b left join user_book_chapters c on c.book_id = b.id
    where b.id = any(${wanted}::uuid[]) and b.user_id = ${userId} and b.status = 'ready' and b.format is null
    order by b.id, c.position`
  for (const row of rows) {
    let outline = outlines.get(row.id)
    if (!outline) {
      outline = { title: row.title, chapters: [] }
      outlines.set(row.id, outline)
    }
    if (row.slug !== null && row.chapter_title !== null && row.page_count !== null)
      outline.chapters.push({ slug: row.slug, title: row.chapter_title, pageCount: row.page_count })
  }
  return outlines
}

export interface StoredChapter {
  slug: string
  title: string
  pages: string[]
}

export function toChapterBook(slug: string, chapters: readonly StoredChapter[]): ChapterBook {
  return {
    kind: 'chapter',
    slug,
    chapters: chapters.map((c, i) => ({ id: `ch_${i + 1}`, slug: c.slug, title: c.title, pages: c.pages })),
  }
}

export async function loadSpeechChapter(
  db: Db,
  userId: number,
  bookId: string,
  position: number,
): Promise<{
  title: string
  author: string
  language: string
  chapterCount: number
  chapterTitles: string[]
  chapter: StoredChapter
  cover: PrivateCoverMeta | null
} | null> {
  const [row] = await db<
    ({
      title: string
      author: string
      language: string
      chapter_count: number
      slug: string
      chapter_title: string
      pages: string[]
      chapter_titles: string[]
    } & CoverColumns)[]
  >`
    select b.title, b.author, b.language, b.chapter_count, c.slug, c.title as chapter_title, c.pages,
      ${db.unsafe(COVER_COLUMNS)},
      array(select t.title from user_book_chapters t where t.book_id = b.id order by t.position) as chapter_titles
    from user_books b join user_book_chapters c on c.book_id = b.id and c.position = ${position}
      left join user_book_covers k on k.book_id = b.id
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format is null`
  if (!row) return null
  return {
    title: row.title,
    author: row.author,
    language: row.language,
    chapterCount: row.chapter_count,
    chapterTitles: row.chapter_titles,
    chapter: { slug: row.slug, title: row.chapter_title, pages: row.pages },
    cover: coverMetaOf(row),
  }
}

export async function loadWholeBook(db: Db, userId: number, bookId: string): Promise<WholeBook | null> {
  const [book] = await db<
    ({
      title: string
      author: string
      language: string
      text_direction: TextDirection | null
      page_progression: TextDirection | null
      vertical: boolean
      image_bytes: number | null
      cover_bytes: number | null
      article_url: string | null
    } & DetailColumns &
      CoverColumns)[]
  >`
    select b.title, b.author, b.language, b.description, b.isbn, b.publisher, b.published_year, b.series,
      b.series_number, b.text_direction, b.page_progression, b.vertical, b.image_bytes, b.article_url, octet_length(k.bytes) as cover_bytes,
      ${db.unsafe(COVER_COLUMNS)}
    from user_books b left join user_book_covers k on k.book_id = b.id
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format is null`
  if (!book) return null
  const chapters = await loadBookText(db, userId, bookId)
  return (
    chapters && {
      title: book.title,
      author: book.author,
      language: book.language,
      description: book.description,
      details: detailsOf(book),
      articleUrl: book.article_url,
      cover: coverMetaOf(book),
      textDirection: book.text_direction,
      pageProgression: book.page_progression,
      vertical: book.vertical,
      imageBytes: book.image_bytes ?? 0,
      coverBytes: book.cover_bytes ?? 0,
      chapters,
    }
  )
}

export interface WholeBook {
  title: string
  author: string
  language: string
  description: string | null
  details: BookDetails
  /** The address an article was saved from; null for a book. */
  articleUrl: string | null
  cover: PrivateCoverMeta | null
  textDirection: TextDirection | null
  /** Which way the file's pages follow one another, as found at import; null when it didn't say. */
  pageProgression: TextDirection | null
  /** Whether the reader chose vertical text. */
  vertical: boolean
  imageBytes: number
  coverBytes: number
  chapters: StoredChapter[]
}

/** Whether a book is the reader's own text book or article, ready: one they can read, and download as EPUB. */
export async function isReadyTextBook(db: Db, userId: number, bookId: string): Promise<boolean> {
  const [book] =
    await db`select 1 from user_books where id = ${bookId} and user_id = ${userId} and status = 'ready' and format is null`
  return Boolean(book)
}

/**
 * The chapter titles, in order, of the reader's own ready text book imported from a file (not an article), or null
 * when it isn't one.
 */
export async function importedBookChapters(db: Db, userId: number, bookId: string): Promise<string[] | null> {
  const rows = await db<{ title: string | null }[]>`
    select c.title from user_books b left join user_book_chapters c on c.book_id = b.id
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format is null
      and b.article_url is null
    order by c.position`
  if (!rows.length) return null
  return rows.flatMap((row) => (row.title === null ? [] : [row.title]))
}

/** A text book imported from a file, with its ISBN and KOReader's fingerprint of the file, where it has them. */
export interface ImportedBook {
  id: string
  title: string
  author: string
  isbn: string | null
  partialMd5: string | null
}

/** The reader's own ready text books imported from files, newest first: no articles, and no audiobooks. */
export async function importedBooks(db: Db, userId: number): Promise<ImportedBook[]> {
  return db<ImportedBook[]>`
    select b.id, b.title, b.author, b.isbn, k.partial_md5 as "partialMd5"
    from user_books b left join koreader_files k on k.user_book_id = b.id
    where b.user_id = ${userId} and b.status = 'ready' and b.format is null and b.article_url is null
    order by b.created_at desc, b.id`
}

/** The title and author of the reader's own ready text book or article, or null when it isn't one. */
export async function readyTextBookName(
  db: Db,
  userId: number,
  bookId: string,
): Promise<{ title: string; author: string } | null> {
  const [book] = await db<{ title: string; author: string }[]>`
    select title, author from user_books
    where id = ${bookId} and user_id = ${userId} and status = 'ready' and format is null`
  return book ?? null
}

export async function loadBookText(db: Db, userId: number, bookId: string): Promise<StoredChapter[] | null> {
  if (!(await isReadyTextBook(db, userId, bookId))) return null
  return db<StoredChapter[]>`
    select c.slug, c.title, c.pages
    from user_book_chapters c join user_books b on b.id = c.book_id
    where c.book_id = ${bookId} and b.user_id = ${userId}
    order by c.position`
}
