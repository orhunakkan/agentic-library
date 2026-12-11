import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/library/$series/index'
import { collectionHues } from '~/shared/content/hues'
import { seriesBooks, toShelfBook } from '~/shared/content/library'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'
import { accented, settleCovers } from '../../../../support/client/text-states'

/** The loader is a server function; the search palette, which a removed book's link reaches, asks through the others. */
const server = vi.hoisted(() => ({ getSeriesPage: vi.fn<() => Promise<unknown>>() }))
vi.mock('~/server/functions', () => ({ getSeriesPage: server.getSeriesPage, getSearchIndex: vi.fn() }))
vi.mock('~/server/account-functions', () => ({ getMySearchIndex: vi.fn() }))

/** The page getSeriesPage sends for a fixture series, built as the server builds it, less the books in `removed`. */
function seriesPage(seriesSlug: string, removed: string[] = []) {
  const series = fixtureCatalog.series.find((candidate) => candidate.slug === seriesSlug)
  if (!series) throw new Error(`No fixture series ${seriesSlug}`)
  const collection = fixtureCatalog.collections.find((candidate) => candidate.slug === series.collectionSlug)
  const all = seriesBooks(fixtureCatalog, series.slug)
  const books = all.filter((book) => !removed.includes(book.slug)).map(toShelfBook)
  return {
    series,
    kind: collection?.kind ?? 'chapter',
    collection: collection?.title ?? '',
    hue: (collection && collectionHues(fixtureCatalog.collections).get(collection.slug)) ?? 'violet',
    books,
    removedCount: all.length - books.length,
  }
}

beforeEach(() => {
  server.getSeriesPage.mockResolvedValue(seriesPage('emerson'))
})

const openSeries = (series = 'emerson', context: TestRouteContext = { viewer: null }) =>
  mountRoute(Route, '/library/$series/', { sourceUrl: null }, { url: `/library/${series}`, context })

const main = page.getByRole('main')
const cards = page.getByTestId('book-card')

describe('a series’ page', () => {
  it('names the series, its collection and how many volumes it has', async () => {
    await openSeries()
    expect(server.getSeriesPage).toHaveBeenCalledWith({ data: { series: 'emerson' } })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Emerson')
    await expect.element(page.getByRole('region', { name: 'Emerson' })).toBeVisible()
    await expect.element(main.getByText('Series · Classics of Wisdom')).toBeVisible()
    await expect.element(page.getByTestId('series-count')).toHaveTextContent('2 volumes')
    await expect.element(main.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/library')
  })

  it('lists the series’ books in order, each linked to its page', async () => {
    await openSeries()
    await expect.element(cards.first()).toBeVisible()
    expect(cards.elements().map((card) => card.getAttribute('data-key'))).toEqual(['essays', 'representative-men'])
    await expect.element(cards.nth(0)).toHaveAttribute('href', '/library/emerson/essays')
    await expect.element(cards.nth(1)).toHaveAttribute('href', '/library/emerson/representative-men')
  })

  it('leaves out the books the reader removed, and links to where they can be restored', async () => {
    server.getSeriesPage.mockResolvedValue(seriesPage('emerson', ['essays']))
    await openSeries()
    await expect
      .element(page.getByTestId('series-removed-note'))
      .toHaveTextContent('1 book you removed isn’t shown. See removed books')
    await expect.element(page.getByTestId('series-see-removed')).toHaveAttribute('href', '/library#removed-books')
    expect(cards.elements().map((card) => card.getAttribute('data-key'))).toEqual(['representative-men'])
  })

  it('has no accessibility problems', async () => {
    await openSeries()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(cards.first()).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('a series’ page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  /** The page for `removed` books gone from Emerson's series, with its titles and names written by `data`. */
  function written(data: Data, removed: string[]) {
    const built = seriesPage('emerson', removed)
    return {
      ...built,
      series: { ...built.series, title: data(built.series.title), description: data(built.series.description) },
      collection: data(built.collection),
      books: built.books.map((book) => ({ ...book, title: data(book.title), author: data(book.author) })),
    }
  }

  const STATES: [string, string[]][] = [
    ['every book', []],
    ['one book removed', ['essays']],
    ['every book removed', ['essays', 'representative-men']],
  ]

  async function openState(removed: string[], data: Data, locale?: 'en-XA') {
    server.getSeriesPage.mockResolvedValue(written(data, removed))
    const router = await openSeries('emerson', { viewer: null, ...(locale && { locale }) })
    await expect.element(page.getByTestId('series-count')).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, removed) => {
    const router = await openState(removed, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
