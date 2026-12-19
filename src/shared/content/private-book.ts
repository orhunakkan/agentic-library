import { chapterPageHref } from '~/shared/content/navigation'
import { siteOf } from '../articles/contract'
import { type ChapterMap, textFor } from '../audiobooks/chapter-map'
import { formatLength } from '../audiobooks/chapters'
import type { AudioMediaType } from '../audiobooks/limits'
import { type RankedChoice, rankEbookChoices } from '../audiobooks/pairing'
import type { TranscriptView } from '../audiobooks/transcript'
import { type BookDetails, paragraphs } from '../import/details'
import { shortHash } from '../import/image'
import { seriesNumberText } from '../import/series'
import { type PlayerBook, type PlayerEpisode, playerEpisodes } from './book-page'
import { MY_BOOKS_HREF, privateBookHref, privateBookSlug } from './book-slug'
import { renderCoverSvg } from './cover'
import { isVertical, type TextDirection } from './direction'
import { PRIVATE_SHELF_HUE } from './hues'
import type { CoverImage, Shelf, ShelfBook } from './library'
import type { ReaderContext } from './reader-view'
import type { BookMeta, ChapterBook, CoverStyle } from './schema'

export { MY_BOOKS_HREF, privateBookHref }
export const MY_SHELF = {
  slug: 'my-shelf',
  title: 'My shelf',
  description: 'Books you imported. Only you can see them.',
} as const

export const ARTICLES_HREF = '/account/articles'

export const MY_ARTICLES = {
  slug: 'articles',
  title: 'Articles',
  description: 'Web articles you saved. Only you can see them.',
} as const

/** A private shelf's fields as a series, filed under a collection with the shelf's own slug. */
const shelfSeries = (shelf: typeof MY_SHELF | typeof MY_ARTICLES) => ({
  slug: shelf.slug,
  title: shelf.title,
  description: shelf.description,
  collectionSlug: shelf.slug,
})

const COVERS: CoverStyle[] = [
  { background: ['#1d2a4f', '#3c5aa6'], ink: '#e8eefc', motif: 'rings' },
  { background: ['#3b1f2b', '#8a3b52'], ink: '#fbe9ef', motif: 'arch' },
  { background: ['#1f3a33', '#3f8a72'], ink: '#e6f6f0', motif: 'leaf' },
  { background: ['#3a2a12', '#a06a1c'], ink: '#fdf1dc', motif: 'wave' },
  { background: ['#2a2140', '#6b52a8'], ink: '#efe9fb', motif: 'star' },
  { background: ['#222831', '#56657a'], ink: '#eef2f7', motif: 'grid' },
]

export function privateCover(title: string): CoverStyle {
  let hash = 7
  for (const ch of title) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) | 0
  return COVERS[Math.abs(hash) % COVERS.length] as CoverStyle
}

export function privateCoverUrl(title: string, author: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderCoverSvg({ title, author, cover: privateCover(title) }))}`
}

export const coverUrlOf = (image: CoverImage | null, title: string, author: string) =>
  image?.src ?? privateCoverUrl(title, author)

/** The sites a book's cover and details are looked up on. */
export type LookupSource = 'open-library' | 'google-books' | 'librivox'

export type CoverSource = 'epub' | 'zip' | 'pdf' | 'audio' | 'fb2' | 'mobi' | 'upload' | LookupSource

export interface PrivateCoverMeta {
  width: number
  height: number
  sha256: string
  source: CoverSource
}

export function privateCoverImage(id: string, cover: PrivateCoverMeta | null): CoverImage | null {
  return cover
    ? { src: `${privateBookHref(id)}/cover?v=${shortHash(cover.sha256)}`, width: cover.width, height: cover.height }
    : null
}

/** The cover of a match offered for a book, which Folio keeps and serves, so no other site sees who looks at it. */
export const offerCoverImage = (id: string, cover: Omit<PrivateCoverMeta, 'source'>): CoverImage => ({
  src: `${privateBookHref(id)}/offer-cover?v=${shortHash(cover.sha256)}`,
  width: cover.width,
  height: cover.height,
})

/** A private book as the player and the shelves show it. */
export function privatePlayerBook(
  id: string,
  book: { title: string; author: string; cover: PrivateCoverMeta | null },
): PlayerBook {
  const image = privateCoverImage(id, book.cover)
  return {
    slug: privateBookSlug(id),
    title: book.title,
    author: book.author,
    href: privateBookHref(id),
    coverUrl: coverUrlOf(image, book.title, book.author),
    cover: privateCover(book.title),
    image,
  }
}

export interface PrivateBookInfo {
  id: string
  title: string
  author: string
  language: string
  chapterCount: number
  description?: string | null
  cover?: PrivateCoverMeta | null
  textDirection?: TextDirection | null
  pageProgression?: TextDirection | null
  vertical?: boolean
}

export function privateReaderContext(book: PrivateBookInfo): ReaderContext {
  const href = privateBookHref(book.id)
  const { language, textDirection = null, pageProgression = null, vertical = false } = book
  const meta: BookMeta = {
    id: book.id,
    slug: privateBookSlug(book.id),
    title: book.title,
    author: book.author,
    seriesSlug: MY_SHELF.slug,
    order: 1,
    shortDescription: book.description ?? '',
    language,
    kind: 'chapter',
    cover: privateCover(book.title),
    chapterCount: book.chapterCount,
    source: { name: 'Imported by you', url: href, license: 'Private to your account' },
    /** Only when set, so any other book keeps the context, and its offline copy the version, it had before. */
    ...(textDirection ? { textDirection } : {}),
    ...(isVertical({ language, textDirection, pageProgression, vertical }) ? { vertical: true } : {}),
  }
  const image = privateCoverImage(book.id, book.cover ?? null)
  return {
    meta,
    catalog: {
      collections: [
        { slug: MY_SHELF.slug, title: MY_SHELF.title, tagline: '', kind: 'chapter', tone: 'default', order: 0 },
      ],
      series: [shelfSeries(MY_SHELF)],
      books: [meta],
    },
    bookHref: href,
    coverUrl: coverUrlOf(image, book.title, book.author),
    image,
  }
}

export function partialChapterBook(
  slug: string,
  chapters: readonly { slug: string; title: string; pageCount: number }[],
  page: { chapterSlug: string; index: number; html: string | null },
): ChapterBook {
  return {
    kind: 'chapter',
    slug,
    chapters: chapters.map((chapter, i) => ({
      id: `ch_${i + 1}`,
      slug: chapter.slug,
      title: chapter.title,
      pages: Array.from({ length: chapter.pageCount }, (_, pageIndex) =>
        chapter.slug === page.chapterSlug && pageIndex === page.index && page.html !== null ? page.html : '',
      ),
    })),
  }
}

export function myShelf(
  books: readonly {
    id: string
    title: string
    author: string
    cover: PrivateCoverMeta | null
    format?: 'audio' | null
    details?: Pick<BookDetails, 'series' | 'seriesNumber'>
  }[],
): Shelf {
  return {
    ...shelfSeries(MY_SHELF),
    kind: 'chapter',
    tone: 'default',
    hue: PRIVATE_SHELF_HUE,
    hasAudio: books.some((b) => b.format === 'audio'),
    books: books.map(
      (book, i): ShelfBook => ({
        ...privatePlayerBook(book.id, book),
        order: i + 1,
        hasAudio: book.format === 'audio',
        ...(book.details?.series ? { series: { name: book.details.series, number: book.details.seriesNumber } } : {}),
      }),
    ),
  }
}

export function myArticles(
  articles: readonly { id: string; title: string; author: string; cover: PrivateCoverMeta | null }[],
): Shelf {
  return { ...myShelf(articles), ...shelfSeries(MY_ARTICLES) }
}

const openLibraryWorkUrl = (work: string) => `https://openlibrary.org/works/${work}`

/** What a fact on a private book's page is, which the page names in its own language. */
export type PrivateBookFactKey =
  | 'chapters'
  | 'pictures'
  | 'language'
  | 'imported'
  | 'saved'
  | 'isbn'
  | 'publisher'
  | 'published'
  | 'series'
  | 'audiobook'
  | 'files'

/**
 * A fact on a private book's page. `label` and `value` are its English, which a page saved on a device before facts
 * had a `key` shows as they are; the page writes a fact with a key in its own language, from the raw values given
 * with it: the audiobook's length, its files' format, count and size, and the series and the book's number in it.
 */
export interface PrivateBookFact {
  key?: PrivateBookFactKey
  label: string
  value: string
  format?: 'language' | 'date'
  ms?: number
  files?: { type: 'mp4' | 'mp3'; count: number; bytes: number }
  series?: { name: string; number: number | null }
}

export interface PrivateBookPage {
  id: string
  slug: string
  title: string
  author: string
  language: string
  cover: CoverStyle
  image: CoverImage | null
  coverSource: CoverSource | null
  details: BookDetails
  aboutParagraphs: string[]
  hasMore: boolean
  facts: PrivateBookFact[]
  startHref: string
  toc: { number: number; title: string; href: string }[]
  openLibraryUrl: string | null
  article?: { url: string; site: string; words: number; savedAt: string; archivedAt: string | null } | null
  /** The reader's audiobook paired with this ebook, to listen to from its page; always null for an article. */
  audiobook: PairedAudiobook | null
  /** The direction chosen for the book, or null for its language's, as the details form shows it. */
  textDirection: TextDirection | null
  /** Whether the reader chose vertical text for the book, as the details form shows it. */
  vertical: boolean
}

/** One of the reader's own books, named on the page of the book it is paired with. */
export interface PairedBookInfo {
  id: string
  title: string
  author: string
}

export interface PairedAudiobook {
  id: string
  title: string
  href: string
  player: AudiobookPlayer
}

export interface AudiobookPlayer {
  book: PlayerBook
  episodes: PlayerEpisode[]
}

export interface PrivateBookPageInput {
  id: string
  title: string
  author: string
  language: string
  details: BookDetails
  cover: PrivateCoverMeta | null
  openLibraryWork: string | null
  readyAt: Date
  chapters: readonly { slug: string; title: string; pageCount: number }[]
  imageCount?: number
  articleUrl?: string | null
  articleWords?: number | null
  /** When the reader archived the article, or null while it is in their inbox. */
  archivedAt?: Date | null
  /** The direction the reader chose or the import found; null to follow the language. */
  textDirection?: TextDirection | null
  /** Whether the reader chose vertical text. */
  vertical?: boolean
}

function detailFacts(details: BookDetails): PrivateBookFact[] {
  const facts: PrivateBookFact[] = []
  if (details.isbn) facts.push({ key: 'isbn', label: 'ISBN', value: details.isbn })
  if (details.publisher) facts.push({ key: 'publisher', label: 'Publisher', value: details.publisher })
  if (details.publishedYear) facts.push({ key: 'published', label: 'Published', value: String(details.publishedYear) })
  if (details.series) {
    const number = details.seriesNumber === null ? '' : `, book ${seriesNumberText(details.seriesNumber)}`
    facts.push({
      key: 'series',
      label: 'Series',
      value: `${details.series}${number}`,
      series: { name: details.series, number: details.seriesNumber },
    })
  }
  return facts
}

const showsMore = (about: readonly string[]) => about.length > 1 || (about[0]?.length ?? 0) > 400

type PageHeader = Omit<PrivateBookPage, 'facts' | 'startHref' | 'toc' | 'audiobook' | 'textDirection' | 'vertical'>

function pageHeader(
  book: Omit<
    PrivateBookPageInput,
    'readyAt' | 'chapters' | 'imageCount' | 'articleUrl' | 'articleWords' | 'archivedAt' | 'textDirection' | 'vertical'
  >,
): PageHeader {
  const about = book.details.description ? paragraphs(book.details.description) : []
  return {
    id: book.id,
    slug: privateBookSlug(book.id),
    title: book.title,
    author: book.author,
    language: book.language,
    cover: privateCover(book.title),
    image: privateCoverImage(book.id, book.cover),
    coverSource: book.cover?.source ?? null,
    details: book.details,
    aboutParagraphs: about,
    hasMore: showsMore(about),
    openLibraryUrl: book.openLibraryWork ? openLibraryWorkUrl(book.openLibraryWork) : null,
  }
}

export function buildPrivateBookPage(
  book: PrivateBookPageInput,
  audiobook: (AudiobookPlayerInput & { chapterMap?: PairChapterMap | null }) | null = null,
): PrivateBookPage {
  const header = pageHeader(book)
  const { slug } = header
  const article = book.articleUrl
    ? {
        url: book.articleUrl,
        site: siteOf(book.articleUrl),
        words: book.articleWords ?? 0,
        savedAt: book.readyAt.toISOString(),
        archivedAt: book.archivedAt?.toISOString() ?? null,
      }
    : null
  const facts: PrivateBookFact[] = [
    { key: 'chapters', label: 'Chapters', value: String(book.chapters.length) },
    ...(book.imageCount ? [{ key: 'pictures' as const, label: 'Pictures', value: String(book.imageCount) }] : []),
    { key: 'language', label: 'Language', value: book.language, format: 'language' },
    article
      ? { key: 'saved', label: 'Saved', value: book.readyAt.toISOString(), format: 'date' }
      : { key: 'imported', label: 'Imported', value: book.readyAt.toISOString(), format: 'date' },
    ...detailFacts(book.details),
  ]
  const first = book.chapters[0]
  return {
    ...header,
    article,
    audiobook:
      audiobook && !article
        ? {
            id: audiobook.id,
            title: audiobook.title,
            href: privateBookHref(audiobook.id),
            player: privateAudiobookPlayer(audiobook, audiobook.chapterMap),
          }
        : null,
    facts,
    textDirection: book.textDirection ?? null,
    vertical: book.vertical ?? false,
    startHref: first ? chapterPageHref(slug, first.slug, 1) : `/read/${slug}`,
    toc: book.chapters.map((c, i) => ({ number: i + 1, title: c.title, href: chapterPageHref(slug, c.slug, 1) })),
  }
}

export interface AudiobookChapterInput {
  position: number
  title: string
  fileN: number
  startMs: number
  durationMs: number
}

/** One of an audiobook's files, numbered from 1, as a download fetches it. */
export interface AudiobookFile {
  n: number
  bytes: number
  mediaType: AudioMediaType
}

export interface PrivateAudiobookPageInput extends Omit<PrivateBookPageInput, 'chapters' | 'imageCount'> {
  narrator: string | null
  audioMs: number
  audioBytes: number
  type: 'mp4' | 'mp3'
  fileCount: number
  files: readonly AudiobookFile[]
  chapters: readonly AudiobookChapterInput[]
}

export interface PrivateAudiobookPage
  extends Omit<PrivateBookPage, 'startHref' | 'toc' | 'audiobook' | 'textDirection' | 'vertical'> {
  narrator: string | null
  /** Each file's size and type, and their total: what a download to this device plans by. */
  files: AudiobookFile[]
  audioBytes: number
  player: AudiobookPlayer
  /** The reader's ebook this audiobook is paired with, or null. */
  ebook: (PairedBookInfo & { href: string }) | null
  /** The reader's ebooks it could pair with, best match first; empty while it is paired. */
  ebookChoices: RankedChoice<PairedBookInfo>[]
  /** While paired: the ebook chapter each audio chapter is read in, and the ebook's chapters to choose from. */
  chapterMap: { ebookHref: string; textChapters: { title: string }[]; map: ChapterMap } | null
  /**
   * Its transcript, or what could make one. Null when it came from a narrated EPUB, whose own timings mark the
   * sentences, and absent from a copy downloaded before there were transcripts.
   */
  transcript?: TranscriptView | null
}

/** What the player needs of a private audiobook: the book and its chapters. */
export interface AudiobookPlayerInput {
  id: string
  title: string
  author: string
  cover: PrivateCoverMeta | null
  chapters: readonly AudiobookChapterInput[]
}

/**
 * A private audiobook as the player plays it, from its own page, its paired ebook's or the ebook's reader. While
 * paired, each episode the chapter map matches links to its ebook chapter's first page.
 */
export function privateAudiobookPlayer(
  book: AudiobookPlayerInput,
  chapterMap: PairChapterMap | null = null,
): AudiobookPlayer {
  const href = privateBookHref(book.id)
  const sources = book.chapters.map((chapter) => ({
    id: String(chapter.position),
    title: chapter.title,
    number: chapter.position,
    durationMs: chapter.durationMs,
    audioUrl: `${href}/audio/${chapter.fileN}`,
    startMs: chapter.startMs,
  }))
  const pageHref = (source: { number: number }) => {
    if (!chapterMap) return null
    const textIndex = textFor(chapterMap.map, source.number)
    const chapter = textIndex === null ? undefined : chapterMap.textChapters[textIndex]
    return chapter ? chapterPageHref(chapterMap.ebookSlug, chapter.slug, 1) : null
  }
  return { book: privatePlayerBook(book.id, book), episodes: playerEpisodes(sources, pageHref) }
}

/** A paired audiobook's chapter map, as the server reads it through the pair: the ebook, its chapters, the map. */
export interface PairChapterMap {
  ebookId: string
  ebookSlug: string
  textChapters: { slug: string; title: string }[]
  map: ChapterMap
}

/** An audiobook's pair: its ebook and the chapter map between them, or the reader's ebooks it could pair with. */
export interface AudiobookPair {
  ebook: PairedBookInfo | null
  choices: readonly PairedBookInfo[]
  chapterMap?: PairChapterMap | null
  transcript?: TranscriptView | null
}

const UNPAIRED: AudiobookPair = { ebook: null, choices: [] }

/**
 * A file's size as the server's English facts write it: KB under a megabyte, one decimal under 10 MB, whole MB above.
 * The page writes the same rule in the reader's language with `fileSizeMessage`.
 */
function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb.toFixed(mb < 10 ? 1 : 0).replace(/\.0$/, '')} MB`
}

export function buildPrivateAudiobookPage(
  book: PrivateAudiobookPageInput,
  pair: AudiobookPair = UNPAIRED,
): PrivateAudiobookPage {
  const header = pageHeader(book)
  const files =
    book.type === 'mp4'
      ? `M4B · ${fileSize(book.audioBytes)}`
      : `${book.fileCount} MP3 ${book.fileCount === 1 ? 'file' : 'files'} · ${fileSize(book.audioBytes)}`
  const facts: PrivateBookFact[] = [
    { key: 'audiobook', label: 'Audiobook', value: formatLength(book.audioMs), ms: book.audioMs },
    { key: 'chapters', label: 'Chapters', value: String(book.chapters.length) },
    {
      key: 'files',
      label: book.fileCount === 1 ? 'File' : 'Files',
      value: files,
      files: { type: book.type, count: book.fileCount, bytes: book.audioBytes },
    },
    { key: 'language', label: 'Language', value: book.language, format: 'language' },
    { key: 'imported', label: 'Imported', value: book.readyAt.toISOString(), format: 'date' },
    ...detailFacts(book.details),
  ]
  return {
    ...header,
    narrator: book.narrator,
    files: book.files.map(({ n, bytes, mediaType }) => ({ n, bytes, mediaType })),
    audioBytes: book.audioBytes,
    facts,
    player: privateAudiobookPlayer(book, pair.chapterMap),
    ebook: pair.ebook && { ...pair.ebook, href: privateBookHref(pair.ebook.id) },
    ebookChoices: pair.ebook ? [] : rankEbookChoices(book, pair.choices),
    chapterMap: pair.chapterMap
      ? {
          ebookHref: privateBookHref(pair.chapterMap.ebookId),
          textChapters: pair.chapterMap.textChapters.map(({ title }) => ({ title })),
          map: pair.chapterMap.map,
        }
      : null,
    transcript: pair.transcript ?? null,
  }
}
