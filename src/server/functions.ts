import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { buildBookPage } from '~/shared/content/book-page'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { collectionHues } from '~/shared/content/hues'
import { bookHref, buildLibrary, seriesBooks, toShelfBook } from '~/shared/content/library'
import { chapterPageHref, pagedHref } from '~/shared/content/navigation'
import { catalogWithoutRemoved, removedShelfBooks, withoutRemoved } from '~/shared/content/removed'
import type { SearchEntry } from '~/shared/content/search-index'
import type { SpeechChapterData } from '~/shared/read-aloud/speech-text'
import { isRunLang, type RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import { aiReportsTo } from './ai-reports/actions'
import { readerOf } from './auth'
import { journalSummaryState } from './book-journal/page.ts'
import { openTextBook, type ReaderPage, type TextBook } from './books/book'
import { getConfig, type SiteContact } from './config'
import { ratingState } from './ratings/actions'
import { loadSpeechChapterData, speechInput } from './read-aloud'
import { statusState } from './reading-status/read'
import { libraryExclusionsFor } from './removed-books/actions'
import { loadAudio, loadBook, loadCatalog } from './repository'

const requireText = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) throw new Error(`Invalid ${name}`)
  return value
}

/** Opens a text book for whoever is signed in on this request; any other answer is a 404. */
async function readerTextBook(slug: string): Promise<TextBook> {
  const { db, userId } = await readerOf(getRequest())
  const book = await openTextBook(db, userId, slug)
  if (!book) throw notFound()
  return book
}

export const getNavData = createServerFn({ method: 'GET' }).handler(async () => {
  const [full, removed] = await Promise.all([loadCatalog(), libraryExclusionsFor(getRequest())])
  const catalog = catalogWithoutRemoved(full, removed)
  const library = withoutRemoved(buildLibrary(full), removed)
  const paged = library.collections.find((c) => c.kind === 'paged')
  const pagedShelf = library.shelves.find((s) => s.collectionSlug === paged?.slug)
  return {
    stats: library.stats,
    collections: library.collections.map((collection) => ({
      slug: collection.slug,
      title: collection.title,
      kind: collection.kind,
      hue: collection.hue,
      bookCount: collection.bookCount,
      href:
        collection.kind === 'paged' && pagedShelf
          ? `/library/${pagedShelf.slug}`
          : `/library?filter=${collection.slug}`,
    })),
    featured: catalog.series
      .filter((series) => series.featuredLabel)
      .slice(0, 5)
      .map((series) => ({
        slug: series.slug,
        title: series.title,
        volumes: catalog.books.filter((b) => b.seriesSlug === series.slug).length,
        /** The catalogue's own words for the series, shown as they are. */
        label: series.featuredLabel ?? '',
      })),
    sourceUrl: getConfig().sourceUrl,
    /** Whether an answer AI wrote can be reported: it is emailed, so not on a site without mail. */
    aiReports: aiReportsTo() !== null,
  }
})

export const getLibrary = createServerFn({ method: 'GET' }).handler(async () => {
  const [catalog, removed] = await Promise.all([loadCatalog(), libraryExclusionsFor(getRequest())])
  return {
    ...withoutRemoved(buildLibrary(catalog), removed),
    removed: removedShelfBooks(catalog, removed),
    /** Whether the books page searches Project Gutenberg's free books, which an empty library points to. */
    freeBooks: getConfig().gutenbergBase !== null,
  }
})

export const getSeriesPage = createServerFn({ method: 'GET' })
  .validator((data: { series: string }) => ({ series: requireText(data.series, 'series') }))
  .handler(async ({ data }) => {
    const [catalog, removed] = await Promise.all([loadCatalog(), libraryExclusionsFor(getRequest())])
    const series = catalog.series.find((s) => s.slug === data.series)
    if (!series) throw notFound()
    const collection = catalog.collections.find((c) => c.slug === series.collectionSlug)
    const all = seriesBooks(catalog, series.slug)
    const books = all.filter((b) => !removed.has(b.slug)).map(toShelfBook)
    const hue = (collection && collectionHues(catalog.collections).get(collection.slug)) ?? 'violet'
    return {
      series,
      kind: collection?.kind ?? 'chapter',
      collection: collection?.title ?? '',
      hue,
      books,
      removedCount: all.length - books.length,
    }
  })

export const getBookPage = createServerFn({ method: 'GET' })
  .validator((data: { series: string; book: string }) => ({
    series: requireText(data.series, 'series'),
    book: requireText(data.book, 'book'),
  }))
  .handler(async ({ data }) => {
    if (isPrivateBookSlug(data.book)) throw notFound()
    const request = getRequest()
    const [catalog, content, audio, removed, rating, status, journal] = await Promise.all([
      loadCatalog(),
      loadBook(data.book),
      loadAudio(data.book),
      libraryExclusionsFor(request),
      ratingState(request, data.book),
      statusState(request, data.book),
      journalSummaryState(request, data.book),
    ])
    const page = content ? buildBookPage(catalog, content, audio, data.series, data.book) : null
    if (!page) throw notFound()
    return { ...page, removed: removed.has(data.book), rating, status, journal }
  })

export const getReaderPage = createServerFn({ method: 'GET' })
  .validator((data: { book: string; part: string; n?: string }) => ({
    book: requireText(data.book, 'book'),
    part: requireText(data.part, 'part'),
    n: data.n === undefined ? undefined : requireText(data.n, 'n'),
  }))
  .handler(async ({ data }): Promise<ReaderPage> => {
    const book = await readerTextBook(data.book)
    const page = await book.readerPage(data.part, data.n)
    if (!page) throw notFound()
    return page
  })

export const searchInBook = createServerFn({ method: 'GET' })
  .validator((data: { book: string; q: string }) => ({
    book: requireText(data.book, 'book'),
    q: String(data.q ?? '').slice(0, 120),
  }))
  .handler(async ({ data }) => (await readerTextBook(data.book)).search(data.q))

export const getSpeechChapter = createServerFn({ method: 'GET' })
  .validator((data: { book: string; chapter: number }) => speechInput(data))
  .handler(({ data }): Promise<SpeechChapterData> => loadSpeechChapterData(data.book, data.chapter))

/** A chapter's runnable listings in one language, for “Run all above, then this”, which runs those before an example. */
export const getChapterListings = createServerFn({ method: 'GET' })
  .validator((data: { book: string; chapter: number; lang: RunLang }) => {
    if (!isRunLang(data.lang)) throw new Error('Invalid language')
    return { ...speechInput(data), lang: data.lang }
  })
  .handler(async ({ data }): Promise<ChapterListing[]> => {
    const listings = await (await readerTextBook(data.book)).chapterListings(data.chapter)
    if (!listings) throw notFound()
    return listings.filter((listing) => listing.lang === data.lang)
  })

export const getSearchIndex = createServerFn({ method: 'GET' }).handler(async (): Promise<SearchEntry[]> => {
  const [full, removed] = await Promise.all([loadCatalog(), libraryExclusionsFor(getRequest())])
  const catalog = catalogWithoutRemoved(full, removed)
  const entries: SearchEntry[] = []
  for (const series of catalog.series) {
    const count = catalog.books.filter((b) => b.seriesSlug === series.slug).length
    entries.push({
      kind: 'series',
      title: series.title,
      context: '',
      bookCount: count,
      href: `/library/${series.slug}`,
    })
  }
  for (const book of catalog.books) {
    entries.push({ kind: 'book', title: book.title, context: book.author, href: bookHref(book) })
    const content = await loadBook(book.slug)
    if (!content) continue
    const chapters =
      content.kind === 'paged'
        ? content.chapters.map((c) => ({ title: c.title, href: pagedHref(book.slug, c.startPage) }))
        : content.chapters.map((c) => ({ title: c.title, href: chapterPageHref(book.slug, c.slug, 1) }))
    for (const { title, href } of chapters) entries.push({ kind: 'chapter', title, context: book.title, href })
  }
  return entries
})

export const getSiteContact = createServerFn({ method: 'GET' }).handler(
  (): SiteContact | null => getConfig().siteContact,
)
