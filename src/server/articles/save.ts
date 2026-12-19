import '@tanstack/react-start/server-only'
import type { ApiRefusal } from '../../shared/api/v1.ts'
import type { ArticleDraft } from '../../shared/articles/article-draft.ts'
import { canonicalArticleUrl, parseArticleUrl } from '../../shared/articles/article-url.ts'
import { checkBookUpload, checkChapterUpload, cleanText, TITLE_MAX, UploadError } from '../../shared/import/blocks.ts'
import {
  BOOK_ROOM,
  chapterRequest,
  type PictureState,
  planPictures,
  saveableChapters,
} from '../../shared/import/draft.ts'
import { checkBookImage } from '../../shared/import/image.ts'
import { MAX_CHAPTERS } from '../../shared/import/limits.ts'
import { imageBytesUsed, type NewImage, newImage, storeImage } from '../book-images/store.ts'
import { chapterPages } from '../chapter-pages.ts'
import { getConfig } from '../config.ts'
import type { Pool } from '../db.ts'
import { givePaceBack, takePace } from '../pace.ts'
import { discardUpload, findArticle, finishImport, startImport, storeChapter } from '../user-books.ts'
import { nudgeWebhooks } from '../webhooks/schedule.ts'
import { enter, enterBy } from './pacing.ts'
import { decodePage } from './page.ts'
import { readPage } from './read-page.ts'
import { scheduleSummary } from './summary.ts'
import { fetchPage, fetchPicture, type WebFetchOptions } from './web-fetch.ts'

/** An article to save: its address, and its HTML when the caller has the page already, so it isn't fetched. */
export interface ArticleInput {
  url: string
  html?: string
  /** Put in place of the page's own title. */
  title?: string
}

export interface SaveContext {
  ip: string | null
  /** The way it was asked for, kept in the audit event. */
  via: 'api' | 'mcp'
  web: WebFetchOptions
}

export interface SavedArticle {
  id: string
  /** False when the address was saved already, and is answered as it is. */
  created: boolean
  /** Pictures the article lost: ones Folio can't keep without redrawing them, and ones that couldn't be fetched. */
  picturesLeftOut: number
}

const already = (id: string): SavedArticle => ({ id, created: false, picturesLeftOut: 0 })

const NO_ARTICLE: ApiRefusal = { error: 'no_article' }
const BUSY: ApiRefusal = { error: 'busy' }
const limited = (retryAt: Date): ApiRefusal => ({ error: 'limited', retryAt: retryAt.toISOString() })

const PICTURES_AT_ONCE = 2

/** How long an article's pictures may take together. What isn't there by then is left out. */
const PICTURES_MS = 20_000

/** How long a page waits for a place to be read, when others are being. */
const READ_PLACE_MS = 5_000

/** The picture types kept as they come: the server has nothing to redraw another with, so it asks sites for these. */
const PICTURE_ACCEPT = 'image/jpeg,image/png'

interface FetchedPictures {
  states: Map<number, PictureState>
  images: Map<number, NewImage>
}

/**
 * One picture as Folio can keep it, or why not: `small` for a spacer, which no one misses. It waits for a place until
 * the signal aborts: the address is saved by then, so a picture left out can't be had by saving it again.
 */
async function fetchOne(
  db: Pool,
  userId: number,
  address: string,
  web: WebFetchOptions & { signal: AbortSignal },
): Promise<NewImage | 'small' | 'unreadable'> {
  const release = await enterBy('picture', web.signal)
  if (!release) return 'unreadable'
  const picture = await takePace(db, 'article-picture', String(userId))
    .then((retryAt) => (retryAt ? null : fetchPicture(address, web)))
    .finally(release)
  if (!picture?.ok) return 'unreadable'
  const checked = checkBookImage(picture.body)
  if (checked.ok) return newImage(picture.body, checked.info)
  return checked.problem === 'small' ? 'small' : 'unreadable'
}

/** Fetches an article's pictures, two at a time, through the same guard as its page. */
async function fetchPictures(
  db: Pool,
  userId: number,
  addresses: ReadonlyMap<number, string>,
  web: WebFetchOptions,
): Promise<FetchedPictures> {
  const states = new Map<number, PictureState>()
  const images = new Map<number, NewImage>()
  const deadline = AbortSignal.timeout(PICTURES_MS)
  const signal = web.signal ? AbortSignal.any([web.signal, deadline]) : deadline
  const options = { ...web, signal, accept: PICTURE_ACCEPT }
  const waiting = addresses.entries()
  const worker = async () => {
    for (const [pictureNumber, address] of waiting) {
      const image = await fetchOne(db, userId, address, options)
      if (typeof image === 'string') {
        states.set(pictureNumber, { ok: false, problem: image })
        continue
      }
      const { width, height } = image.info
      states.set(pictureNumber, { ok: true, bytes: image.bytes.length, width, height })
      images.set(pictureNumber, image)
    }
  }
  /** A lookup of a site's name can't be aborted, so nothing here is waited for past the deadline. */
  const late = new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
  await Promise.race([Promise.all(Array.from({ length: PICTURES_AT_ONCE }, worker)), late])
  return { states, images }
}

/**
 * The page at `url`: the one it was sent as, or fetched, with the address it ended at. Either counts against the pages
 * an hour, as reading one is the dear part, and a server too busy to fetch one counts none.
 */
async function pageAt(
  db: Pool,
  userId: number,
  url: URL,
  html: string | undefined,
  web: WebFetchOptions,
): Promise<{ html: string; finalUrl: string } | ApiRefusal> {
  const release = html === undefined ? enter('page') : () => {}
  if (!release) return BUSY
  try {
    const retryAt = await takePace(db, 'article-page', String(userId))
    if (retryAt) return limited(retryAt)
    /** JSON can carry half a character, which Postgres refuses; a page decoded from bytes never has one. */
    if (html !== undefined) return { html: html.toWellFormed(), finalUrl: url.href }
    const page = await fetchPage(url.href, web)
    if (!page.ok) return { error: 'unfetchable', reason: page.problem }
    return { html: decodePage(page.body, page.contentType), finalUrl: page.finalUrl }
  } finally {
    release()
  }
}

/** A title as it is kept, or null when it is empty, too long or not well formed. */
function cleanTitle(title: string): string | null {
  if (!title.isWellFormed()) return null
  const cleaned = cleanText(title).replace(/\s+/g, ' ').trim()
  return cleaned && cleaned.length <= TITLE_MAX ? cleaned : null
}

type Limits = ReturnType<typeof getConfig>['limits']

async function uploadArticlePictures(
  db: Pool,
  userId: number,
  bookId: string,
  uploads: readonly number[],
  images: ReadonlyMap<number, NewImage>,
  limits: Limits,
): Promise<ApiRefusal | null> {
  for (const [index, draftNumber] of uploads.entries()) {
    const stored = await storeImage(db, userId, bookId, index + 1, images.get(draftNumber) as NewImage, limits)
    if (typeof stored === 'object') return { error: 'quota', scope: 'pictures', max: stored.max }
    if (stored !== 'ok') throw new Error(`an article's picture was refused: ${stored}`)
  }
  return null
}

async function uploadArticleChapters(
  db: Pool,
  userId: number,
  bookId: string,
  chapters: readonly Parameters<typeof chapterRequest>[0][],
  limits: Limits,
  tooLarge: ApiRefusal,
): Promise<ApiRefusal | null> {
  for (const [position, draftChapter] of chapters.entries()) {
    const chapter = checkChapterUpload(JSON.parse(chapterRequest(draftChapter)))
    const pages = await chapterPages(db, userId, bookId, chapter)
    if (typeof pages === 'string') return NO_ARTICLE
    const stored = await storeChapter(db, userId, bookId, position, { title: chapter.title, pages }, limits)
    if (stored === 'article-too-big' || stored === 'too-big') return tooLarge
    if (stored !== 'ok') throw new Error(`an article's chapter was refused: ${stored}`)
  }
  return null
}

/**
 * Stores a draft as the reader's article. It goes through the checks a browser's save does, on the same data: the start
 * and each chapter are written as the browser sends them and read back through `checkBookUpload` and
 * `checkChapterUpload`, and only what those answer is stored. An upload that fails on the way is deleted.
 */
async function storeArticle(
  db: Pool,
  userId: number,
  address: string,
  { book, pictureUrls, capped }: ArticleDraft,
  { ip, via, web }: SaveContext,
): Promise<SavedArticle | ApiRefusal> {
  const { limits } = getConfig()
  const tooLarge: ApiRefusal = { error: 'article_too_large', max: limits.articleTextBytes }
  const { states, images } = await fetchPictures(db, userId, pictureUrls, web)
  const room = BOOK_ROOM(Math.max(0, limits.userPictureBytes - (await imageBytesUsed(db, userId))))
  const plan = planPictures(book.chapters, (pictureNumber) => states.get(pictureNumber), room)
  const isSpacer = (state: PictureState | undefined) => state?.ok === false && state.problem === 'small'
  const missed = [...pictureUrls.keys()].filter((n) => !plan.numbers.has(n) && !isSpacer(states.get(n))).length
  const saveable = saveableChapters(plan.chapters)
  if (!saveable.ok) return saveable.problem === 'none' ? NO_ARTICLE : tooLarge

  const { title, author, language, details } = book
  const { chapters } = saveable
  const upload = checkBookUpload(
    {
      title,
      author,
      language,
      ...details,
      chapterCount: chapters.length,
      images: { count: plan.uploads.length, bytes: plan.bytes },
      textDirection: book.textDirection ?? null,
    },
    MAX_CHAPTERS,
  )
  const started = await startImport(db, userId, upload, new Date(), limits, { url: address })
  if (!started.ok) {
    if (started.reason === 'exists') return already(started.id)
    if (started.reason === 'rate') return limited(started.retryAt)
    return { error: 'quota', scope: started.reason === 'room' ? 'pictures' : 'articles', max: started.max }
  }
  const { id } = started
  try {
    const pictureProblem = await uploadArticlePictures(db, userId, id, plan.uploads, images, limits)
    if (pictureProblem) return pictureProblem
    const chapterProblem = await uploadArticleChapters(db, userId, id, chapters, limits, tooLarge)
    if (chapterProblem) return chapterProblem
    const result = await finishImport(db, userId, id, ip, { detail: { via }, oncePerAddress: true })
    if (typeof result === 'object') return already(result.exists)
    if (result !== 'ok') throw new Error(`an article wasn't finished: ${result}`)
  } finally {
    /** Whatever stopped it. A finished article is left alone, even when the answer that it finished was lost. */
    await discardUpload(db, userId, id)
  }
  scheduleSummary(userId, id)
  nudgeWebhooks()
  return { id, created: true, picturesLeftOut: missed + capped }
}

/**
 * Saves a web page as the reader's article, on the server, with no browser open: fetched from its address, or from the
 * HTML the caller sends. An address already saved is answered as it is, so saving is safe to repeat. Every address, the
 * page's, each redirect's and each picture's, goes through the address guard, and the HTML is read in a process of its
 * own (`readPage`).
 */
export async function saveArticleFor(
  db: Pool,
  userId: number,
  input: ArticleInput,
  context: SaveContext,
): Promise<SavedArticle | ApiRefusal> {
  const parsed = parseArticleUrl(input.url, context.web)
  if (!parsed.ok) return { error: 'invalid', reason: parsed.reason }
  const title = input.title === undefined ? undefined : cleanTitle(input.title)
  if (title === null) return { error: 'invalid' }
  const saved = await findArticle(db, userId, canonicalArticleUrl(parsed.url))
  if (saved) return already(saved)
  const page = await pageAt(db, userId, parsed.url, input.html, context.web)
  if ('error' in page) return page
  const address = canonicalArticleUrl(page.finalUrl)
  const savedThere = await findArticle(db, userId, address)
  if (savedThere) return already(savedThere)
  const read = await readPage(page.html, page.finalUrl, { title, placeBy: AbortSignal.timeout(READ_PLACE_MS) })
  if (read === 'busy') {
    /** Nothing was fetched or read for a page the caller sent, so trying again costs them nothing. */
    if (input.html !== undefined) await givePaceBack(db, 'article-page', String(userId))
    return BUSY
  }
  if (!read.ok) return NO_ARTICLE
  try {
    return await storeArticle(db, userId, address, read.draft, context)
  } catch (error) {
    /** Something in the page that no book can hold, as the browser's save would be refused. */
    if (error instanceof UploadError) return NO_ARTICLE
    throw error
  }
}
