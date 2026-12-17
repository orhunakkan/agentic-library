import { bookDirection, type TextDirection } from '~/shared/content/direction'
import {
  buildNavigation,
  chapterPageHref,
  type NavChapter,
  type Navigation,
  pagedHref,
  pageLabel,
} from '~/shared/content/navigation'
import { fitPageWords, pageWords, type WordsLeft, wordsLeft } from '~/shared/content/page-words'
import { type PagePosition, readerParams } from '~/shared/content/position'
import { escapeAttribute } from '~/shared/import/render'
import { SITE_NAME } from '~/shared/lib/site'
import { bookHref, type CoverImage, catalogCoverImage, coverUrlFor } from './library'
import type {
  Block,
  BookContent,
  BookMeta,
  Catalog,
  ChapterBook,
  CollectionKind,
  Footnote,
  PagedBook,
  Tone,
} from './schema'

export interface TocEntry {
  id: string
  title: string
  href: string
  children: { id: string; title: string; href: string; onPage: boolean }[]
}

export type ReaderPage =
  | { kind: 'paged'; pageNumber: number; blocks: Block[]; footnotes: Footnote[] }
  | { kind: 'chapter'; html: string }

export interface ReaderView {
  book: {
    slug: string
    title: string
    author: string
    href: string
    coverUrl: string
    image: CoverImage | null
    kind: CollectionKind
    tone: Tone
    language: string
    /** Which way the book's lines run and its pages turn: its chosen direction, or its language's. */
    direction: TextDirection
    /** Set in vertical lines, with pages that turn right to left; `direction` is then `ltr`, as lines start at the top. */
    vertical: boolean
    collectionTitle: string
  }
  toc: TocEntry[]
  chapterIndex: number
  chapterTitle: string
  isChapterStart: boolean
  breadcrumbs: string[]
  documentTitle: string
  canonicalPath: string
  nav: Navigation
  words: WordsLeft
  page: ReaderPage
}

export interface ReaderContext {
  meta: BookMeta
  catalog: Catalog
  bookHref?: string
  coverUrl?: string
  image?: CoverImage | null
  /** The words on each page, per chapter, when the content holds only some pages' text; null for a chapter not counted. */
  pageWords?: readonly (readonly number[] | null)[]
}

export function positionOf(view: ReaderView): PagePosition {
  if (view.page.kind === 'paged') return { printedPage: view.page.pageNumber }
  return { chapter: readerParams(view.canonicalPath)?.part ?? '', page: view.nav.status.page }
}

export function labelOf(view: ReaderView): string {
  return view.page.kind === 'paged'
    ? pageLabel({ printedPage: view.page.pageNumber })
    : pageLabel({ chapterIndex: view.chapterIndex, page: view.nav.status.page })
}

export function firstReadingHref(content: BookContent): string {
  if (content.kind === 'paged') return pagedHref(content.slug, content.chapters[0]?.startPage ?? content.startPage)
  const first = content.chapters[0]
  return first ? chapterPageHref(content.slug, first.slug, 1) : `/read/${content.slug}`
}

/** The words left from this page, by the context's counts or else the content's, fitted to the chapters' pages. */
function wordsFrom(
  ctx: ReaderContext,
  content: BookContent,
  chapters: readonly NavChapter[],
  chapterIndex: number,
  pageIndex: number,
): WordsLeft {
  const counts = fitPageWords(
    ctx.pageWords ?? pageWords(content),
    chapters.map((c) => c.pageHrefs.length),
  )
  return wordsLeft(counts, chapterIndex, pageIndex)
}

export function buildReaderView(ctx: ReaderContext, content: BookContent, part: string, n?: string): ReaderView | null {
  return content.kind === 'paged' ? pagedView(ctx, content, part, n) : chapterView(ctx, content, part, n)
}

function bookInfo({ meta, catalog, bookHref: href, coverUrl: cover, image }: ReaderContext): ReaderView['book'] {
  const series = catalog.series.find((s) => s.slug === meta.seriesSlug)
  const collection = catalog.collections.find((c) => c.slug === series?.collectionSlug)
  return {
    slug: meta.slug,
    title: meta.title,
    author: meta.author,
    href: href ?? bookHref(meta),
    coverUrl: cover ?? coverUrlFor(meta),
    image: image === undefined ? catalogCoverImage(meta) : image,
    kind: meta.kind,
    tone: collection?.tone ?? 'default',
    language: meta.language,
    vertical: meta.vertical === true,
    direction: meta.vertical ? 'ltr' : bookDirection(meta.language, meta.textDirection),
    collectionTitle: collection?.title ?? SITE_NAME,
  }
}

const isWholeNumber = (value: string) => /^[1-9]\d*$/.test(value)

function pagedView(ctx: ReaderContext, content: PagedBook, part: string, n?: string): ReaderView | null {
  if (n !== undefined || !isWholeNumber(part)) return null
  const pageNumber = Number(part)
  const page = content.pages.find((p) => p.pageNumber === pageNumber)
  const chapterIndex = content.chapters.findIndex((c) => c.startPage <= pageNumber && pageNumber <= c.endPage)
  const chapter = content.chapters[chapterIndex]
  if (!page || !chapter) return null

  const book = bookInfo(ctx)
  const onPage = chapter.children.filter((c) => c.pageNumber === pageNumber)
  const breadcrumbs = [book.title, chapter.title, ...onPage.map((c) => c.title)]
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => pagedHref(content.slug, from + i))
  const navChapters = content.chapters.map((c) => ({ title: c.title, pageHrefs: range(c.startPage, c.endPage) }))
  const pageIndex = pageNumber - chapter.startPage

  return {
    book,
    toc: content.chapters.map((tocChapter) => ({
      id: tocChapter.id,
      title: tocChapter.title,
      href: pagedHref(content.slug, tocChapter.startPage),
      children: tocChapter.children.map((section) => ({
        id: section.id,
        title: section.title,
        href: pagedHref(content.slug, section.pageNumber),
        onPage: section.pageNumber === pageNumber,
      })),
    })),
    chapterIndex,
    chapterTitle: chapter.title,
    isChapterStart: pageNumber === chapter.startPage,
    breadcrumbs,
    documentTitle: `${breadcrumbs.join(' › ')} | ${book.collectionTitle}`,
    canonicalPath: pagedHref(content.slug, pageNumber),
    nav: buildNavigation(navChapters, chapterIndex, pageIndex),
    words: wordsFrom(ctx, content, navChapters, chapterIndex, pageIndex),
    page: { kind: 'paged', pageNumber, blocks: page.blocks, footnotes: page.footnotes },
  }
}

function chapterView(ctx: ReaderContext, content: ChapterBook, part: string, n?: string): ReaderView | null {
  if (n !== undefined && (!isWholeNumber(n) || n === '1')) return null
  const pageIndex = n === undefined ? 0 : Number(n) - 1
  const chapterIndex = content.chapters.findIndex((c) => c.slug === part)
  const chapter = content.chapters[chapterIndex]
  const html = chapter?.pages[pageIndex]
  if (!chapter || html === undefined) return null

  const book = bookInfo(ctx)
  const hrefs = (c: ChapterBook['chapters'][number]) =>
    c.pages.map((_, i) => chapterPageHref(content.slug, c.slug, i + 1))
  const navChapters = content.chapters.map((c) => ({ title: c.title, pageHrefs: hrefs(c) }))
  const toc = content.chapters.map((c) => ({
    id: c.id,
    title: c.title,
    href: chapterPageHref(content.slug, c.slug, 1),
    children: [],
  }))

  return {
    book,
    toc,
    chapterIndex,
    chapterTitle: chapter.title,
    isChapterStart: pageIndex === 0,
    breadcrumbs: [book.title, chapter.title],
    documentTitle: `${chapter.title} | ${SITE_NAME}`,
    canonicalPath: chapterPageHref(content.slug, chapter.slug, pageIndex + 1),
    nav: buildNavigation(navChapters, chapterIndex, pageIndex),
    words: wordsFrom(ctx, content, navChapters, chapterIndex, pageIndex),
    page: { kind: 'chapter', html: withChapterLinks(html, toc) },
  }
}

/**
 * An imported book links to a chapter by its place (see renderRuns), so each link gets that chapter's address here.
 * Only the renderer writes `<a data-chapter="…">`, since it escapes every `<` in a book's text.
 */
function withChapterLinks(html: string, toc: readonly TocEntry[]): string {
  return html.replace(/<a data-chapter="(\d+)">/g, (link, place: string) => {
    const href = toc[Number(place) - 1]?.href
    return href ? `<a data-chapter="${place}" href="${escapeAttribute(href)}">` : link
  })
}
