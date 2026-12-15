import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { SyncKind } from '~/client/features/sync/engine'
import { Route } from '~/routes/library/index'
import { privateBookSlug } from '~/shared/content/book-slug'
import { buildLibrary } from '~/shared/content/library'
import { myArticles, myShelf } from '~/shared/content/private-book'
import { removedShelfBooks, withoutRemoved } from '~/shared/content/removed'
import type { Catalog } from '~/shared/content/schema'
import type { DailyReviewSummary } from '~/shared/daily-review/contract'
import type { Stars } from '~/shared/ratings/ratings'
import type { ReadingSummaryState } from '~/shared/reading-stats/contract'
import type { ReadingStatus } from '~/shared/reading-status/status'
import type { ShelfView, ShelvesState } from '~/shared/shelves/contract'
import { shelfFilter } from '~/shared/shelves/shelves'
import { fixtureCatalog } from '../../../fixtures/catalog'
import { BOOK_ID } from '../../../fixtures/private-books'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { pageText } from '../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'
import { accented, settleCovers } from '../../../support/client/text-states'

/** The loader's six server functions, and the reading summary the stats card asks for. */
const server = vi.hoisted(() => ({
  getLibrary: vi.fn<() => Promise<unknown>>(),
  getMyShelf: vi.fn<() => Promise<unknown>>(),
  getMyArticles: vi.fn<() => Promise<unknown>>(),
  getShelves: vi.fn<() => Promise<ShelvesState>>(),
  getReadingStatuses: vi.fn<() => Promise<Record<string, ReadingStatus>>>(),
  getMyRatings: vi.fn<() => Promise<Record<string, Stars>>>(),
  getReadingSummary: vi.fn<() => Promise<ReadingSummaryState>>(),
  getDailyReviewSummary: vi.fn<() => Promise<DailyReviewSummary>>(),
}))
vi.mock('~/server/functions', () => ({ getLibrary: server.getLibrary }))
vi.mock('~/server/account-functions', () => ({
  getMyShelf: server.getMyShelf,
  getMyArticles: server.getMyArticles,
  getShelves: server.getShelves,
  getReadingStatuses: server.getReadingStatuses,
  getMyRatings: server.getMyRatings,
  getReadingSummary: server.getReadingSummary,
  getDailyReviewSummary: server.getDailyReviewSummary,
}))

/** Who listens for a sync's changes, so a test can bring one in as the sync engine would. */
const synced = vi.hoisted(() => ({ listeners: new Set<(kinds: readonly SyncKind[]) => void>() }))
vi.mock('~/client/features/sync/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/client/features/sync/engine')>()),
  onSynced: (listener: (kinds: readonly SyncKind[]) => void) => {
    synced.listeners.add(listener)
    return () => {
      synced.listeners.delete(listener)
    }
  },
}))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }
const SIGNED_OUT: TestRouteContext = { viewer: null }

const EMPTY_CATALOG: Catalog = { collections: [], series: [], books: [] }

/** The library as getLibrary builds it from `catalog`, less the books this reader removed. */
function libraryOf(catalog: Catalog, removed: string[] = []) {
  const gone = new Set(removed)
  return { ...withoutRemoved(buildLibrary(catalog), gone), removed: removedShelfBooks(catalog, gone) }
}

const TO_READ: ShelfView = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  name: 'To read',
  books: ['walden'],
  rules: null,
}
const LATER: ShelfView = { id: '6f1c0000-0000-4000-8000-000000000002', name: 'Later', books: [], rules: null }

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  localStorage.clear()
  server.getLibrary.mockResolvedValue(libraryOf(fixtureCatalog))
  server.getMyShelf.mockResolvedValue(null)
  server.getMyArticles.mockResolvedValue(null)
  server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
  server.getReadingStatuses.mockResolvedValue({})
  server.getMyRatings.mockResolvedValue({})
  server.getReadingSummary.mockResolvedValue({ state: 'unavailable' })
  server.getDailyReviewSummary.mockResolvedValue({ state: 'hidden' })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const openLibrary = (context: TestRouteContext = SIGNED_OUT, query = '') =>
  mountRoute(Route, '/library/', { sourceUrl: null }, { url: `/library${query}`, context })

const search = page.getByRole('searchbox', { name: 'Search books' })
const filters = page.getByRole('group', { name: 'Filter books' })
const count = page.getByTestId('library-count')
/** Each shelf is a region named by its heading; the cards above the shelves are regions too, so find shelves by id. */
const shelves = page.getByTestId('library-shelf')
const chip = (name: string) => filters.getByRole('button', { name, exact: true })
const sortMenu = page.getByRole('combobox', { name: 'Sort' })
const statusMenu = page.getByRole('combobox', { name: 'Status' })
/** The slugs of the books on the shelf named `name`, in the order the page shows them. */
const booksOn = (name: string) =>
  page
    .getByRole('region', { name })
    .getByTestId('book-card')
    .elements()
    .map((card) => card.getAttribute('data-key'))

/** The fixture catalogue with Emerson's two books given titles and authors whose orders differ from the shelf's. */
const SORTABLE: Catalog = {
  ...fixtureCatalog,
  books: fixtureCatalog.books.map((book) =>
    book.slug === 'essays'
      ? { ...book, title: 'The Essays', author: 'Ralph Waldo Emerson' }
      : book.slug === 'representative-men'
        ? { ...book, author: 'Waldo Emerson' }
        : book,
  ),
}

/** Stores the reader's recent reading as the reader does, a book's slug to when it was last read. */
function readRecently(books: Record<string, number>) {
  const entries = Object.entries(books).map(([bookSlug, at]) => ({
    bookSlug,
    bookTitle: bookSlug,
    chapterTitle: 'One',
    href: `/read/${bookSlug}`,
    at,
  }))
  localStorage.setItem('recent-reading', JSON.stringify(entries))
}

describe('the library page', () => {
  it('has no accessibility problems', async () => {
    server.getMyShelf.mockResolvedValue(
      myShelf([{ id: BOOK_ID, title: 'The Voyage Out', author: 'Virginia Woolf', cover: null }]),
    )
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [TO_READ, LATER] })
    server.getReadingSummary.mockResolvedValue({
      state: 'ready',
      todaySeconds: 600,
      goalMinutes: 15,
      current: 3,
      todayMet: false,
      yearBooks: { done: 7, goal: 24, met: false, ahead: -2 },
    })
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left: 2, total: 5 })
    await openLibrary(SIGNED_IN)
    await expect.element(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible()
    await expect.element(shelves.first()).toBeVisible()
    await expectNoAxeViolations()
  })

  it('shows every shelf, its counts and the filters, to a visitor who is signed out', async () => {
    await openLibrary()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible()
    const stats = page.getByRole('complementary', { name: 'Library stats' })
    await expect.element(stats.getByRole('definition').nth(0)).toHaveTextContent('6')
    await expect.element(stats.getByRole('definition').nth(1)).toHaveTextContent('4')
    await expect.element(stats.getByRole('term').nth(2)).toHaveTextContent('Audiobooks')
    await expect.element(stats.getByRole('definition').nth(2)).toHaveTextContent('2')
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(chip('Classics of Wisdom')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(chip('The Inner Path')).toBeVisible()
    await expect.element(chip('Has audiobook')).toBeVisible()
    /** The count is a live line of plain text, with no role of its own. */
    await expect.element(count).toHaveTextContent('Showing 6 books')
    await expect.element(page.getByRole('link', { name: 'Walden' }).first()).toHaveAttribute('href', '/library/walden')
    await expect.element(page.getByRole('region', { name: 'Listen' }).getByText('2 audiobooks')).toBeVisible()
    await expect
      .element(page.getByRole('link', { name: 'Browse audiobooks' }))
      .toHaveAttribute('href', '/library?filter=audio')
    expect(server.getMyShelf).not.toHaveBeenCalled()
    expect(server.getShelves).not.toHaveBeenCalled()
    expect(server.getReadingSummary).not.toHaveBeenCalled()
    expect(server.getDailyReviewSummary).not.toHaveBeenCalled()
  })

  it('filters the shelves as the reader types, and keeps the search in the address', async () => {
    const router = await openLibrary()
    await userEvent.fill(search, 'essays')
    await expect.element(count).toHaveTextContent('Showing 1 book')
    await expect.element(shelves).toHaveLength(1)
    await expect.element(shelves).toHaveRole('region')
    await expect.element(shelves).toHaveAccessibleName('Emerson')
    expect(router.state.location.search).toEqual({ q: 'essays' })
    expect(page.getByRole('region', { name: 'Listen' }).query()).toBeNull()
    await userEvent.click(page.getByRole('button', { name: 'Clear' }))
    await expect.element(search).toHaveValue('')
    await expect.element(search).toHaveFocus()
    await expect.element(count).toHaveTextContent('Showing 6 books')
    expect(router.state.location.search).toEqual({})
  })

  it('finds an author’s books, in the catalogue and on the reader’s own shelf', async () => {
    const catalog: Catalog = {
      ...fixtureCatalog,
      books: fixtureCatalog.books.map((book) =>
        book.slug === 'walden' ? { ...book, author: 'Henry David Thoreau' } : book,
      ),
    }
    server.getLibrary.mockResolvedValue(libraryOf(catalog))
    server.getMyShelf.mockResolvedValue(
      myShelf([
        { id: BOOK_ID, title: 'Cape Cod', author: 'Henry D. Thoreau', cover: null },
        { id: '1b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', title: 'The Voyage Out', author: 'Virginia Woolf', cover: null },
      ]),
    )
    await openLibrary(SIGNED_IN)
    await expect.element(search).toHaveAttribute('placeholder', 'Title, author or series')
    await userEvent.fill(search, 'thoreau')
    await expect.element(count).toHaveTextContent('Showing 2 books')
    await expect.element(page.getByRole('link', { name: /Cape Cod/ })).toBeVisible()
    await expect.element(page.getByRole('link', { name: /Walden.*Thoreau/ })).toBeVisible()
    expect(page.getByRole('link', { name: /The Voyage Out/ }).query()).toBeNull()
  })

  it('finds every book in a series whose name matches', async () => {
    await openLibrary(SIGNED_OUT, '?q=emerson')
    await expect.element(search).toHaveValue('emerson')
    await expect.element(count).toHaveTextContent('Showing 2 books')
  })

  it('says when nothing matches, and clears the search and filter', async () => {
    const router = await openLibrary(SIGNED_OUT, '?q=zzz&filter=classics')
    await expect
      .element(page.getByTestId('library-no-results'))
      .toHaveTextContent('No results for “zzz”. Try another word.')
    await expect.element(count).toHaveTextContent('Showing 0 books')
    await userEvent.click(page.getByRole('button', { name: 'Clear filters' }))
    await expect.element(count).toHaveTextContent('Showing 6 books')
    await expect.element(search).toHaveValue('')
    expect(router.state.location.search).toEqual({})
  })

  it('shows one collection when its chip is pressed, and all again from All', async () => {
    const router = await openLibrary()
    await userEvent.click(chip('The Inner Path'))
    await expect.element(chip('The Inner Path')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(count).toHaveTextContent('Showing 2 books')
    expect(router.state.location.search).toEqual({ filter: 'inner-path' })
    expect(page.getByRole('region', { name: 'Listen' }).query()).toBeNull()
    await userEvent.click(chip('All'))
    await expect.element(page.getByRole('region', { name: 'Listen' })).toBeVisible()
    await expect.element(count).toHaveTextContent('Showing 6 books')
    expect(router.state.location.search).toEqual({})
  })

  it('shows only books with an audiobook from the address', async () => {
    await openLibrary(SIGNED_OUT, '?filter=audio')
    await expect.element(chip('Has audiobook')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(count).toHaveTextContent('Showing 2 books')
  })

  it('leaves out the audiobook chip, card and count when the library has none', async () => {
    const catalog: Catalog = {
      ...fixtureCatalog,
      books: fixtureCatalog.books.map(({ audioDurationMs: _, ...book }) => book),
    }
    server.getLibrary.mockResolvedValue(libraryOf(catalog))
    await openLibrary()
    await expect.element(count).toHaveTextContent('Showing 6 books')
    expect(chip('Has audiobook').query()).toBeNull()
    expect(page.getByRole('region', { name: 'Listen' }).query()).toBeNull()
    expect(page.getByRole('complementary', { name: 'Library stats' }).getByRole('term').elements()).toHaveLength(2)
  })

  it('asks a visitor with no books to bring their own', async () => {
    server.getLibrary.mockResolvedValue(libraryOf(EMPTY_CATALOG))
    await openLibrary()
    await expect.element(page.getByText('Bring your own books.')).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/signup')
    await expect.element(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?next=%2Flibrary')
    expect(page.getByRole('complementary', { name: 'Library stats' }).query()).toBeNull()
  })

  it('tells a reader with no books to import one', async () => {
    server.getLibrary.mockResolvedValue(libraryOf(EMPTY_CATALOG))
    await openLibrary(SIGNED_IN)
    await expect.element(page.getByText('Your library is empty.')).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Import a book' })).toHaveAttribute('href', '/account/books')
    expect(page.getByTestId('library-free-books').query()).toBeNull()
  })

  it('also points a reader with no books to the free public-domain books, when the search is on', async () => {
    server.getLibrary.mockResolvedValue({ ...libraryOf(EMPTY_CATALOG), freeBooks: true })
    await openLibrary(SIGNED_IN)
    await expect
      .element(page.getByText('Import a book, or find a free public-domain book, to start reading.'))
      .toBeVisible()
    await expect.element(page.getByTestId('library-free-books')).toHaveAttribute('href', '/account/books#free-books')
  })
})

describe('the library’s Sort menu', () => {
  beforeEach(() => {
    server.getLibrary.mockResolvedValue(libraryOf(SORTABLE))
  })

  it('starts in shelf order, and offers recently read, title, author and series', async () => {
    await openLibrary()
    await expect.element(sortMenu).toHaveDisplayValue('Shelf order')
    expect(
      sortMenu
        .getByRole('option')
        .elements()
        .map((option) => option.textContent),
    ).toEqual(['Shelf order', 'Recently read', 'Title', 'Author', 'Series'])
    expect(booksOn('Emerson')).toEqual(['essays', 'representative-men'])
  })

  it('reorders the books in each shelf, and keeps the sort in the address', async () => {
    const router = await openLibrary()
    await userEvent.selectOptions(sortMenu, 'Title')
    await expect.poll(() => booksOn('Emerson')).toEqual(['representative-men', 'essays'])
    expect(router.state.location.search).toEqual({ sort: 'title' })
    await userEvent.selectOptions(sortMenu, 'Author')
    await expect.poll(() => booksOn('Emerson')).toEqual(['essays', 'representative-men'])
    expect(router.state.location.search).toEqual({ sort: 'author' })
    await userEvent.selectOptions(sortMenu, 'Shelf order')
    await expect.poll(() => router.state.location.search).toEqual({})
    expect(booksOn('Emerson')).toEqual(['essays', 'representative-men'])
  })

  it('starts sorted when the address names a sort', async () => {
    await openLibrary(SIGNED_OUT, '?sort=title')
    await expect.element(sortMenu).toHaveDisplayValue('Title')
    await expect.poll(() => booksOn('Emerson')).toEqual(['representative-men', 'essays'])
  })

  it('sorts the books found by a search', async () => {
    await openLibrary(SIGNED_OUT, '?q=emerson&sort=title')
    await expect.element(count).toHaveTextContent('Showing 2 books')
    await expect.poll(() => booksOn('Emerson')).toEqual(['representative-men', 'essays'])
  })

  it('puts the books read most recently first, and follows a sync from another device', async () => {
    readRecently({ essays: 100, 'representative-men': 200 })
    await openLibrary(SIGNED_IN, '?sort=recent')
    await expect.element(sortMenu).toHaveDisplayValue('Recently read')
    await expect.poll(() => booksOn('Emerson')).toEqual(['representative-men', 'essays'])
    readRecently({ essays: 300, 'representative-men': 200 })
    for (const listener of synced.listeners) listener(['reading'])
    await expect.poll(() => booksOn('Emerson')).toEqual(['essays', 'representative-men'])
  })
})

describe('the library’s Status menu', () => {
  beforeEach(() => {
    server.getReadingStatuses.mockResolvedValue({ walden: 'reading', essays: 'finished', rumi: 'finished' })
  })

  it('isn’t there for a visitor who is signed out, and a status in the address is ignored', async () => {
    await openLibrary(SIGNED_OUT, '?status=finished')
    await expect.element(count).toHaveTextContent('Showing 6 books')
    expect(statusMenu.query()).toBeNull()
    expect(server.getReadingStatuses).not.toHaveBeenCalled()
  })

  it('offers any status, each status and none, and keeps only the books with the one picked', async () => {
    const router = await openLibrary(SIGNED_IN)
    await expect.element(statusMenu).toHaveDisplayValue('Any status')
    expect(
      statusMenu
        .getByRole('option')
        .elements()
        .map((option) => option.textContent),
    ).toEqual(['Any status', 'To read', 'Reading', 'Finished', 'Did not finish', 'No status'])
    await expect.element(page.getByRole('region', { name: 'Listen' })).toBeVisible()
    await userEvent.selectOptions(statusMenu, 'Finished')
    await expect.element(count).toHaveTextContent('Showing 2 books')
    expect(router.state.location.search).toEqual({ status: 'finished' })
    expect(booksOn('Emerson')).toEqual(['essays'])
    expect(page.getByRole('region', { name: 'Listen' }).query()).toBeNull()
    await userEvent.selectOptions(statusMenu, 'No status')
    await expect.element(count).toHaveTextContent('Showing 3 books')
    expect(router.state.location.search).toEqual({ status: 'none' })
    await userEvent.selectOptions(statusMenu, 'Any status')
    await expect.element(count).toHaveTextContent('Showing 6 books')
    expect(router.state.location.search).toEqual({})
  })

  it('starts filtered from the address, with each book’s status read again', async () => {
    server.getReadingStatuses
      .mockResolvedValueOnce({ walden: 'reading' })
      .mockResolvedValue({ walden: 'reading', essays: 'reading' })
    await openLibrary(SIGNED_IN, '?status=reading&filter=classics')
    await expect.element(statusMenu).toHaveDisplayValue('Reading')
    await expect.element(count).toHaveTextContent('Showing 2 books')
    expect(server.getReadingStatuses).toHaveBeenCalledTimes(2)
  })

  it('says when no book has the status, and Clear filters takes it off', async () => {
    const router = await openLibrary(SIGNED_IN, '?status=did_not_finish')
    await expect.element(page.getByTestId('library-no-results')).toHaveTextContent('No books match these filters.')
    await userEvent.click(page.getByRole('button', { name: 'Clear filters' }))
    await expect.element(count).toHaveTextContent('Showing 6 books')
    await expect.element(statusMenu).toHaveDisplayValue('Any status')
    expect(router.state.location.search).toEqual({})
  })
})

describe('the library page, signed in', () => {
  it('puts the reader’s own books and articles first, linked to their pages, with an Articles chip', async () => {
    server.getMyShelf.mockResolvedValue(
      myShelf([{ id: BOOK_ID, title: 'The Voyage Out', author: 'Virginia Woolf', cover: null }]),
    )
    server.getMyArticles.mockResolvedValue(
      myArticles([{ id: '1b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', title: 'On Reading', author: 'Ada', cover: null }]),
    )
    await openLibrary(SIGNED_IN)
    await expect.element(shelves.nth(0)).toHaveAccessibleName('My shelf')
    await expect.element(page.getByRole('link', { name: 'My shelf' })).toHaveAttribute('href', '/account/books')
    await expect.element(shelves.nth(1)).toHaveAccessibleName('Articles')
    await expect
      .element(page.getByRole('heading', { name: 'Articles' }).getByRole('link'))
      .toHaveAttribute('href', '/account/articles')
    await expect.element(chip('Articles')).toBeVisible()
    await expect.element(count).toHaveTextContent('Showing 8 books')
    await expect.element(page.getByRole('region', { name: 'My shelf' }).getByText('Private')).toBeVisible()
    await expect.poll(() => server.getReadingSummary.mock.calls.length).toBeGreaterThan(0)
  })

  describe('the reader’s series', () => {
    const id = (n: number) => `5e7e0000-0000-4000-8000-00000000000${n}`
    const expanse = (n: number, title: string, number: number) => ({
      id: id(n),
      title,
      author: 'James S. A. Corey',
      cover: null,
      details: { series: 'The Expanse', seriesNumber: number },
    })
    const mine = () =>
      myShelf([
        expanse(1, 'Caliban’s War', 2),
        { id: id(2), title: 'Alone', author: 'Ada', cover: null },
        expanse(3, 'Leviathan Wakes', 1),
        expanse(4, 'The Churn', 1.5),
        {
          id: id(5),
          title: 'A Wizard',
          author: 'Ada',
          cover: null,
          details: { series: 'Earthsea', seriesNumber: null },
        },
      ])
    const shelf = page.getByRole('region', { name: 'My shelf' })

    it('shows each book’s series and number on its card', async () => {
      server.getMyShelf.mockResolvedValue(mine())
      await openLibrary(SIGNED_IN)
      const cards = shelf.getByTestId('book-card-series')
      await expect.element(cards.nth(0)).toHaveTextContent('The Expanse · 2')
      await expect.element(cards.nth(2)).toHaveTextContent('The Expanse · 1.5')
      await expect.element(cards.nth(3)).toHaveTextContent('Earthsea')
      expect(cards.elements()).toHaveLength(4)
    })

    it('finds a series by its name, and the Series sort puts it in order, 1, 1.5, 2', async () => {
      server.getMyShelf.mockResolvedValue(mine())
      const router = await openLibrary(SIGNED_IN)
      await userEvent.fill(search, 'expanse')
      await expect.poll(() => booksOn('My shelf')).toEqual([id(1), id(3), id(4)].map(privateBookSlug))
      await userEvent.selectOptions(sortMenu, 'Series')
      await expect.poll(() => booksOn('My shelf')).toEqual([id(3), id(4), id(1)].map(privateBookSlug))
      expect(router.state.location.search).toMatchObject({ q: 'expanse', sort: 'series' })
    })

    it('opens on a series in order from the address the book page links to', async () => {
      server.getMyShelf.mockResolvedValue(mine())
      await openLibrary(SIGNED_IN, `?q=${encodeURIComponent('The Expanse')}&sort=series`)
      await expect.element(sortMenu).toHaveDisplayValue('Series')
      await expect.poll(() => booksOn('My shelf')).toEqual([id(3), id(4), id(1)].map(privateBookSlug))
    })
  })

  it('lists the reader’s shelves as chips, and shows one shelf’s books when it’s pressed', async () => {
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [TO_READ, LATER] })
    const router = await openLibrary(SIGNED_IN)
    await expect.element(filters.getByText('Your shelves')).toBeVisible()
    await userEvent.click(chip('To read'))
    await expect.element(chip('To read')).toHaveAttribute('aria-pressed', 'true')
    expect(router.state.location.search).toEqual({ filter: shelfFilter(TO_READ.id) })
    await expect.element(count).toHaveTextContent('Showing 1 book')
    await expect.element(page.getByText('Your shelf', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: /Rename/ })).toBeVisible()
  })

  it('says a shelf has no books yet, and how to add one', async () => {
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [TO_READ, LATER] })
    await openLibrary(SIGNED_IN, `?filter=${shelfFilter(LATER.id)}`)
    await expect
      .element(page.getByTestId('shelf-empty'))
      .toHaveTextContent('No books on “Later” yet. Open a book and choose Add to shelf.')
  })

  describe('a smart shelf', () => {
    const DONE: ShelfView = {
      id: '6f1c0000-0000-4000-8000-000000000003',
      name: 'Done',
      books: [],
      rules: { statuses: ['finished', 'did_not_finish'], rating: 3 },
    }
    const rulesLine = page.getByTestId('smart-shelf-rules')

    it('is a chip among the reader’s shelves, marked smart, and lists the books that meet its rules', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [TO_READ, DONE] })
      server.getReadingStatuses.mockResolvedValue({ walden: 'finished', rumi: 'did_not_finish', essays: 'finished' })
      server.getMyRatings.mockResolvedValue({ walden: 4, rumi: 3, essays: 2 })
      await openLibrary(SIGNED_IN)
      await expect.element(chip('Done')).toHaveAttribute('data-smart', 'true')
      const smartChips = [...filters.element().querySelectorAll('[data-smart="true"]')]
      expect(smartChips.map((el) => el.textContent)).toEqual(['Done'])
      expect(chip('Done').element().querySelector('svg')).not.toBeNull()
      expect(chip('To read').element().hasAttribute('data-smart')).toBe(false)
      await userEvent.click(chip('Done'))
      await expect.element(count).toHaveTextContent('Showing 2 books')
      expect(booksOn('Done')).toEqual(['rumi', 'walden'])
      await expect.element(page.getByText('Smart shelf', { exact: true })).toBeVisible()
      await expect.element(rulesLine).toHaveTextContent('Finished or did not finish · rated 3 stars or more')
      await expect.element(page.getByRole('button', { name: /Rename/ })).toBeVisible()
      expect(page.getByTestId('shelf-empty').query()).toBeNull()
    })

    it('narrows by the search, the Status menu and the Sort menu as any shelf does', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [DONE] })
      server.getReadingStatuses.mockResolvedValue({ walden: 'finished', rumi: 'did_not_finish' })
      server.getMyRatings.mockResolvedValue({ walden: 4, rumi: 3 })
      await openLibrary(SIGNED_IN, `?filter=${shelfFilter(DONE.id)}&sort=title&status=finished`)
      await expect.element(count).toHaveTextContent('Showing 1 book')
      expect(booksOn('Done')).toEqual(['walden'])
      await userEvent.selectOptions(statusMenu, 'Any status')
      await expect.element(count).toHaveTextContent('Showing 2 books')
      expect(booksOn('Done')).toEqual(['rumi', 'walden'])
      await userEvent.fill(search, 'walden')
      await expect.element(count).toHaveTextContent('Showing 1 book')
    })

    it('follows a status or rating changed elsewhere once the page is read again', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [DONE] })
      server.getReadingStatuses.mockResolvedValue({ walden: 'finished' })
      server.getMyRatings.mockResolvedValue({ walden: 4 })
      const router = await openLibrary(SIGNED_IN, `?filter=${shelfFilter(DONE.id)}`)
      await expect.element(count).toHaveTextContent('Showing 1 book')
      server.getReadingStatuses.mockResolvedValue({ walden: 'finished', essays: 'finished' })
      server.getMyRatings.mockResolvedValue({ walden: 4, essays: 5 })
      await router.invalidate()
      await expect.element(count).toHaveTextContent('Showing 2 books')
    })

    it('says when no book meets its rules yet', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [DONE] })
      await openLibrary(SIGNED_IN, `?filter=${shelfFilter(DONE.id)}`)
      await expect.element(page.getByTestId('smart-shelf-empty')).toHaveTextContent('No books match these rules yet.')
      expect(page.getByTestId('shelf-empty').query()).toBeNull()
    })

    it('asks for its rules to be edited when they can no longer be read', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [{ ...DONE, rules: {} }] })
      await openLibrary(SIGNED_IN, `?filter=${shelfFilter(DONE.id)}`)
      await expect
        .element(page.getByTestId('smart-shelf-empty'))
        .toHaveTextContent('These rules can’t be read any more. Edit them to use this shelf.')
      expect(rulesLine.query()).toBeNull()
    })

    const newSmart = page.getByTestId('library-new-smart-shelf')
    const smartDialog = page.getByRole('dialog', { name: 'New smart shelf' })

    it('is made from New smart shelf, then shown pressed with the books that meet its rules', async () => {
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
      server.getReadingStatuses.mockResolvedValue({ walden: 'finished', rumi: 'reading' })
      const router = await openLibrary(SIGNED_IN)
      await expect.element(filters.getByText('Your shelves')).toBeVisible()
      await userEvent.click(newSmart)
      await expect.element(smartDialog).toBeVisible()
      await userEvent.fill(page.getByTestId('smart-shelf-name'), 'Done')
      await userEvent.click(smartDialog.getByRole('checkbox', { name: 'Finished' }))
      const made = { ...DONE, rules: { statuses: ['finished' as const] } }
      fetchSpy.mockResolvedValueOnce(Response.json({ shelf: made }, { status: 201 }))
      server.getShelves.mockResolvedValue({ state: 'ready', shelves: [made] })
      await userEvent.click(page.getByTestId('smart-shelf-save'))
      await expect.element(smartDialog).not.toBeInTheDocument()
      await expect.element(chip('Done')).toHaveAttribute('aria-pressed', 'true')
      expect(router.state.location.search).toEqual({ filter: shelfFilter(DONE.id) })
      await expect.element(count).toHaveTextContent('Showing 1 book')
      expect(booksOn('Done')).toEqual(['walden'])
      await expect.element(rulesLine).toHaveTextContent('Finished')
    })

    it('starts with the status the page is filtered by ticked', async () => {
      await openLibrary(SIGNED_IN, '?status=finished')
      await userEvent.click(newSmart)
      await expect.element(smartDialog.getByRole('checkbox', { name: 'Finished' })).toBeChecked()
      await expect.element(smartDialog.getByRole('checkbox', { name: 'Reading', exact: true })).not.toBeChecked()
      await userEvent.click(smartDialog.getByRole('button', { name: 'Cancel' }))
      await expect.element(newSmart).toHaveFocus()
    })

    it('isn’t offered to a visitor who is signed out', async () => {
      await openLibrary()
      await expect.element(count).toHaveTextContent('Showing 6 books')
      expect(newSmart.query()).toBeNull()
      expect(filters.getByText('Your shelves').query()).toBeNull()
    })

    it('reads no ratings for a visitor who is signed out', async () => {
      await openLibrary()
      expect(server.getMyRatings).not.toHaveBeenCalled()
    })
  })

  it('shows All for a shelf filter the reader no longer has', async () => {
    await openLibrary(SIGNED_IN, `?filter=${shelfFilter(LATER.id)}`)
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(count).toHaveTextContent('Showing 6 books')
  })

  it('lists the books the reader removed, and restores one', async () => {
    server.getLibrary.mockResolvedValue(libraryOf(fixtureCatalog, ['meditations']))
    fetchSpy.mockResolvedValue(Response.json({ removed: false }))
    await openLibrary(SIGNED_IN)
    const removed = page.getByRole('region', { name: 'Removed from your library' })
    await expect.element(removed.getByRole('link', { name: 'Meditations' })).toBeVisible()
    await expect.element(count).toHaveTextContent('Showing 5 books')
    server.getLibrary.mockResolvedValue(libraryOf(fixtureCatalog))
    await userEvent.click(removed.getByRole('button', { name: 'Restore Meditations' }))
    await expect.element(removed).not.toBeInTheDocument()
    await expect.element(count).toHaveTextContent('Showing 6 books')
    const [[url, init]] = fetchSpy.mock.calls as [[string, RequestInit]]
    expect(url).toBe('/account/removed-books')
    expect(JSON.parse(String(init.body))).toEqual({ book: 'meditations', removed: false })
  })

  it('says every book was removed, with the list to restore them from', async () => {
    server.getLibrary.mockResolvedValue(
      libraryOf(
        fixtureCatalog,
        fixtureCatalog.books.map((b) => b.slug),
      ),
    )
    await openLibrary(SIGNED_IN)
    await expect.element(page.getByText('You removed every book from your library.')).toBeVisible()
    await expect.element(page.getByRole('region', { name: 'Removed from your library' })).toBeVisible()
    await expect.element(page.getByRole('complementary', { name: 'Library stats' })).toBeVisible()
  })
})

describe('the library’s reading card', () => {
  const summary = (yearBooks: Extract<ReadingSummaryState, { state: 'ready' }>['yearBooks']): ReadingSummaryState => ({
    state: 'ready',
    todaySeconds: 600,
    goalMinutes: 15,
    current: 3,
    todayMet: false,
    yearBooks,
  })
  const card = page.getByTestId('library-stats')

  it('shows this year’s books against the goal when the reader set one', async () => {
    server.getReadingSummary.mockResolvedValue(summary({ done: 7, goal: 24, met: false, ahead: -2 }))
    await openLibrary(SIGNED_IN)
    await expect.element(card.getByTestId('library-stats-today')).toHaveTextContent('Today: 10 of 15 min')
    await expect.element(card.getByTestId('library-stats-year')).toHaveTextContent('7 of 24 books this year')
  })

  it('leaves the line out without a books goal', async () => {
    server.getReadingSummary.mockResolvedValue(summary(null))
    await openLibrary(SIGNED_IN)
    await expect.element(card.getByTestId('library-stats-streak')).toHaveTextContent('3-day streak')
    expect(card.getByTestId('library-stats-year').elements()).toHaveLength(0)
  })
})

describe('the library’s daily review card', () => {
  it('shows signed in, with how many highlights are left today', async () => {
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left: 2, total: 5 })
    await openLibrary(SIGNED_IN)
    await expect
      .element(page.getByTestId('library-daily-review-left'))
      .toHaveTextContent('2 highlights to look back on')
    await expect.element(page.getByTestId('library-daily-review')).toHaveAttribute('href', '/account/review')
  })

  it('isn’t asked for or shown signed out', async () => {
    await openLibrary(SIGNED_OUT)
    await expect.element(count).toBeVisible()
    expect(server.getDailyReviewSummary).not.toHaveBeenCalled()
    await expect.element(page.getByTestId('library-daily-review')).not.toBeInTheDocument()
  })
})

describe('the library’s select mode', () => {
  const OWN = privateBookSlug(BOOK_ID)
  const DONE: ShelfView = {
    id: '6f1c0000-0000-4000-8000-000000000003',
    name: 'Done',
    books: [],
    rules: { statuses: ['finished'] },
  }
  const select = page.getByTestId('library-select')
  const done = page.getByTestId('library-select-done')
  const bar = page.getByTestId('library-bulk-bar')
  const notice = page.getByTestId('library-bulk-notice')
  const boxes = page.getByTestId('book-card-select')
  const box = (name: RegExp) => page.getByRole('checkbox', { name })
  const button = (name: string) => bar.getByRole('button', { name })

  beforeEach(() => {
    server.getMyShelf.mockResolvedValue(
      myShelf([{ id: BOOK_ID, title: 'The Voyage Out', author: 'Virginia Woolf', cover: null }]),
    )
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [TO_READ, LATER, DONE] })
  })

  /** Stops the page's form from being sent, and gives what each button would have sent. */
  function watchForm() {
    const sent: { action: string; method: string; fields: [string, FormDataEntryValue][] }[] = []
    const stop = (event: SubmitEvent) => {
      event.preventDefault()
      const form = event.target as HTMLFormElement
      sent.push({
        action: new URL(form.action).pathname,
        method: form.method,
        fields: [...new FormData(form, event.submitter)],
      })
    }
    document.addEventListener('submit', stop)
    onTestFinished(() => document.removeEventListener('submit', stop))
    return sent
  }

  it('has no accessibility problems, with books ticked and a notice', async () => {
    await openLibrary(SIGNED_IN, '?select=1&done=remove&count=1&skipped=0&kept=1')
    await userEvent.click(box(/The Voyage Out/))
    await expect.element(bar.getByText('1 selected')).toBeVisible()
    await expect.element(notice).toBeVisible()
    /** The buttons fade in as they are enabled, and a half-faded one fails on contrast. */
    await Promise.all(document.getAnimations().map((animation) => animation.finished))
    await expectNoAxeViolations()
  })

  it('isn’t offered to a visitor who is signed out, even from the address', async () => {
    await openLibrary(SIGNED_OUT, '?select=1&error=invalid')
    await expect.element(count).toHaveTextContent('Showing 6 books')
    for (const part of [select, done, bar, notice, boxes]) expect(part.elements()).toHaveLength(0)
  })

  it('isn’t offered when there are no books', async () => {
    server.getLibrary.mockResolvedValue(libraryOf(EMPTY_CATALOG))
    server.getMyShelf.mockResolvedValue(null)
    await openLibrary(SIGNED_IN)
    await expect.element(page.getByText('Your library is empty.')).toBeVisible()
    expect(select.query()).toBeNull()
  })

  it('opens from Select at the same search, with a checkbox for each book, and closes with Done', async () => {
    const router = await openLibrary(SIGNED_IN, '?filter=classics&sort=title')
    await expect.element(select).toHaveAttribute('href', '/library?filter=classics&sort=title&select=1')
    expect(boxes.elements()).toHaveLength(0)
    expect(bar.query()).toBeNull()
    await userEvent.click(select)
    await expect.element(bar).toBeVisible()
    expect(router.state.location.search).toEqual({ filter: 'classics', sort: 'title', select: 1 })
    await expect.element(box(/Walden/)).toBeVisible()
    expect(page.getByRole('link', { name: /Walden/ }).elements()).toHaveLength(1)
    await expect.element(done).toHaveFocus()
    await expect.element(done).not.toHaveAttribute('aria-current')
    await userEvent.click(box(/Walden/))
    await userEvent.click(done)
    await expect.element(bar).not.toBeInTheDocument()
    expect(router.state.location.search).toEqual({ filter: 'classics', sort: 'title' })
    await userEvent.click(select)
    await expect.element(box(/Walden/)).not.toBeChecked()
  })

  it('counts the ticked books, and offers its actions only once there is one', async () => {
    await openLibrary(SIGNED_IN, '?select=1')
    await expect.element(bar.getByText('0 selected')).toBeVisible()
    const actions = ['Add to shelf', 'Set status', 'Remove', 'Download EPUBs']
    for (const name of actions) await expect.element(button(name)).toBeDisabled()
    await userEvent.click(box(/Walden/))
    await expect.element(bar.getByText('1 selected')).toBeVisible()
    for (const name of actions) await expect.element(button(name)).toBeEnabled()
    await userEvent.click(box(/Essays/))
    await expect.element(bar.getByText('2 selected')).toBeVisible()
    await userEvent.click(box(/Walden/))
    await expect.element(bar.getByText('1 selected')).toBeVisible()
  })

  it('counts only ticked books the search shows, which are all it sends, and keeps the others ticked', async () => {
    const sent = watchForm()
    await openLibrary(SIGNED_IN, '?select=1')
    await userEvent.click(box(/Walden/))
    await userEvent.click(box(/Essays/))
    await userEvent.fill(search, 'essays')
    await expect.element(bar.getByText('1 selected')).toBeVisible()
    await userEvent.click(button('Download EPUBs'))
    expect(sent[0]?.fields.filter(([name]) => name === 'book')).toEqual([['book', 'essays']])
    await userEvent.click(page.getByRole('button', { name: 'Clear' }))
    await expect.element(bar.getByText('2 selected')).toBeVisible()
    await expect.element(box(/Walden/)).toBeChecked()
  })

  it('ticks every book shown with Select all shown', async () => {
    await openLibrary(SIGNED_IN, '?select=1')
    await userEvent.click(bar.getByRole('button', { name: 'Select all shown' }))
    await expect.element(bar.getByText('7 selected')).toBeVisible()
    for (const each of boxes.all()) await expect.element(each).toBeChecked()
  })

  it('holds its actions back past 200 books', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `1b7a1c3e-5d4f-4a2b-9c8d-${String(i).padStart(12, '0')}`)
    server.getLibrary.mockResolvedValue(libraryOf(EMPTY_CATALOG))
    server.getMyShelf.mockResolvedValue(
      myShelf(ids.map((id, i) => ({ id, title: `Book ${i}`, author: 'Ada', cover: null }))),
    )
    await openLibrary(SIGNED_IN, '?select=1')
    await userEvent.click(bar.getByRole('button', { name: 'Select all shown' }))
    await expect.element(bar.getByText('201 selected. Choose 200 at most.')).toBeVisible()
    await expect.element(button('Remove')).toBeDisabled()
  })

  it.each([
    ['Add to shelf', { intent: 'shelve' }],
    ['Set status', { intent: 'status' }],
    ['Remove', { intent: 'remove', 'delete-own': 'on' }],
    ['Download EPUBs', { intent: 'download' }],
  ])('sends the ticked books, the pressed action and the page’s search: %s', async (name, fields) => {
    const sent = watchForm()
    await openLibrary(SIGNED_IN, '?select=1&sort=title&done=shelve&count=1')
    await userEvent.click(box(/The Voyage Out/))
    await userEvent.click(box(/Walden/))
    await userEvent.selectOptions(bar.getByRole('combobox', { name: 'Shelf' }), 'To read')
    await userEvent.selectOptions(bar.getByRole('combobox', { name: 'Status' }), 'No status')
    if ('delete-own' in fields)
      await userEvent.click(bar.getByRole('checkbox', { name: 'Also delete my own books for good' }))
    await userEvent.click(button(name))
    expect(sent.map(({ action, method }) => [action, method])).toEqual([['/account/library/bulk', 'post']])
    const all = sent[0]?.fields ?? []
    expect(Object.fromEntries(all.filter(([field]) => field !== 'book'))).toEqual({
      back: '?sort=title',
      shelf: TO_READ.id,
      status: 'none',
      ...fields,
    })
    expect(all.filter(([field]) => field === 'book').map(([, value]) => value)).toEqual([OWN, 'walden'])
  })

  it('does nothing when Enter is pressed on a checkbox, rather than the first action', async () => {
    const sent = watchForm()
    await openLibrary(SIGNED_IN, '?select=1')
    await userEvent.click(box(/Walden/))
    await userEvent.keyboard('{Enter}')
    await userEvent.click(bar.getByRole('checkbox', { name: 'Also delete my own books for good' }))
    await userEvent.keyboard('{Enter}')
    expect(sent).toEqual([])
    await expect.element(box(/Walden/)).toBeChecked()
  })

  it('offers only the shelves the reader fills, not smart ones', async () => {
    await openLibrary(SIGNED_IN, '?select=1')
    const options = bar.getByRole('combobox', { name: 'Shelf' }).getByRole('option')
    expect(options.elements().map((option) => option.textContent)).toEqual(['Later', 'To read'])
  })

  it('has no shelf menu for a reader with no shelf to fill', async () => {
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [DONE] })
    await openLibrary(SIGNED_IN, '?select=1')
    await expect.element(button('Set status')).toBeVisible()
    expect(bar.getByRole('combobox', { name: 'Shelf' }).query()).toBeNull()
    expect(button('Add to shelf').query()).toBeNull()
  })

  it('works on a shelf the reader pressed, beside its own rename form', async () => {
    const sent = watchForm()
    await openLibrary(SIGNED_IN, `?select=1&filter=${shelfFilter(TO_READ.id)}`)
    await userEvent.click(page.getByTestId('shelf-rename'))
    await expect.element(page.getByTestId('shelf-rename-input')).toBeVisible()
    await userEvent.click(box(/Walden/))
    await userEvent.click(button('Remove'))
    expect(sent.map(({ action }) => action)).toEqual(['/account/library/bulk'])
  })

  describe('its notice', () => {
    const NOTICES: [string, string, string][] = [
      ['shelve', `done=shelve&count=4&skipped=0&shelf=${TO_READ.id}`, 'Added 4 books to To read.'],
      ['status', 'done=status&count=3&skipped=1&set=finished', 'Set 3 books to Finished. 1 skipped.'],
      ['too many', 'error=too-many', 'A download holds 30 books at most. Tick fewer and try again.'],
    ]

    it.each(NOTICES)('says what happened: %s', async (_name, query, text) => {
      await openLibrary(SIGNED_IN, `?select=1&${query}`)
      await expect.element(notice).toHaveTextContent(text)
      await expect.element(notice).toHaveRole('status')
    })

    it('shows a form that failed outright, with no select mode in the address', async () => {
      await openLibrary(SIGNED_IN, '?error=unavailable')
      await expect
        .element(notice)
        .toHaveTextContent(
          'Something went wrong, and some of the books may not have changed. Check them, then try again.',
        )
      expect(bar.query()).toBeNull()
    })

    it('points to Removed books once a catalogue book is there', async () => {
      server.getLibrary.mockResolvedValue(libraryOf(fixtureCatalog, ['meditations']))
      await openLibrary(SIGNED_IN, '?select=1&done=remove&count=1&deleted=0&skipped=0&kept=0')
      await expect.element(notice).toHaveTextContent('Removed 1 book. See removed books')
      await expect
        .element(notice.getByRole('link', { name: 'See removed books' }))
        .toHaveAttribute('href', '/library#removed-books')
    })

    it('doesn’t point there when only the reader’s own books were deleted', async () => {
      server.getLibrary.mockResolvedValue(libraryOf(fixtureCatalog, ['meditations']))
      await openLibrary(SIGNED_IN, '?select=1&done=remove&count=1&deleted=1&skipped=0&kept=0')
      await expect.element(notice).toHaveTextContent('Deleted 1 of your own books for good.')
      expect(notice.getByRole('link').elements()).toHaveLength(0)
    })

    it('goes once a download is asked for, as the page stays while the file arrives', async () => {
      watchForm()
      await openLibrary(SIGNED_IN, '?select=1&error=too-many')
      await expect.element(notice).toBeVisible()
      await userEvent.click(box(/The Voyage Out/))
      await userEvent.click(button('Download EPUBs'))
      await expect.element(notice).not.toBeInTheDocument()
    })

    it('says when downloads can start again, in the reader’s own time', async () => {
      const retry = '2026-12-15T10:05:00.000Z'
      const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(retry))
      await openLibrary(SIGNED_IN, `?select=1&error=rate&retry=${encodeURIComponent(retry)}`)
      await expect
        .element(notice)
        .toHaveTextContent(`You can download 30 books an hour, and these don’t all fit. Try again after ${time}.`)
    })

    it('goes once the reader filters, and Done leaves it behind', async () => {
      const router = await openLibrary(SIGNED_IN, '?select=1&done=status&count=3&skipped=1&set=finished')
      await expect.element(notice).toBeVisible()
      await expect.element(done).toHaveAttribute('href', '/library')
      await userEvent.click(chip('Classics of Wisdom'))
      await expect.element(notice).not.toBeInTheDocument()
      expect(router.state.location.search).toEqual({ select: 1, filter: 'classics' })
    })

    it('goes once the reader searches', async () => {
      const router = await openLibrary(SIGNED_IN, '?select=1&error=missing')
      await expect.element(notice).toBeVisible()
      await userEvent.fill(search, 'essays')
      await expect.element(notice).not.toBeInTheDocument()
      expect(router.state.location.search).toEqual({ select: 1, q: 'essays' })
    })
  })
})

describe('the library page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  /** The fixture catalogue with each title, author and description written by `data`. */
  const catalogOf = (data: Data): Catalog => ({
    collections: fixtureCatalog.collections.map((c) => ({ ...c, title: data(c.title) })),
    series: fixtureCatalog.series.map((s) => ({ ...s, title: data(s.title), description: data(s.description) })),
    books: fixtureCatalog.books.map((b) => ({
      ...b,
      title: data(b.title),
      author: data(b.author),
      shortDescription: data(b.shortDescription),
    })),
  })

  const manualShelves = (data: Data): ShelfView[] => [
    { ...TO_READ, name: data(TO_READ.name) },
    { ...LATER, name: data(LATER.name) },
  ]
  const SMART: ShelfView = {
    id: '6f1c0000-0000-4000-8000-000000000003',
    name: 'Done',
    books: [],
    rules: {
      statuses: ['finished', 'did_not_finish', 'none'],
      rating: 3,
      author: 'Thoreau',
      audio: true,
      kind: 'book',
    },
  }
  const smart = (data: Data, rules: ShelfView['rules'] = SMART.rules): ShelfView => ({
    ...SMART,
    name: data(SMART.name),
    rules: rules && 'author' in rules ? { ...rules, author: data(rules.author ?? '') } : rules,
  })

  /** A signed-in reader with books of their own, articles, shelves, reading stats, a review and a removed book. */
  function everything(data: Data, left = 2) {
    server.getLibrary.mockResolvedValue(libraryOf(catalogOf(data), ['meditations']))
    server.getMyShelf.mockResolvedValue(
      myShelf([
        {
          id: BOOK_ID,
          title: data('The Voyage Out'),
          author: data('Virginia Woolf'),
          cover: null,
          details: { series: data('Novels'), seriesNumber: 1.5 },
        },
      ]),
    )
    server.getMyArticles.mockResolvedValue(
      myArticles([
        { id: '1b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', title: data('On Reading'), author: data('Ada'), cover: null },
      ]),
    )
    server.getShelves.mockResolvedValue({ state: 'ready', shelves: [...manualShelves(data), smart(data)] })
    server.getReadingSummary.mockResolvedValue({
      state: 'ready',
      todaySeconds: left === 0 ? 1500 : 600,
      goalMinutes: 15,
      current: left === 0 ? 1 : 3,
      todayMet: left === 0,
      yearBooks: { done: 7, goal: 24, met: false, ahead: -2 },
    })
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left, total: 5 })
    localStorage.setItem(
      'recent-reading',
      JSON.stringify(
        ['walden', 'essays', 'rumi'].map((bookSlug, i) => ({
          bookSlug,
          bookTitle: data(`Title of ${bookSlug}`),
          chapterTitle: data('The first chapter'),
          href: `/read/${bookSlug}`,
          at: 1000 - i,
        })),
      ),
    )
  }

  /** The cards above the shelves, which each load after the page. */
  const CARDS = ['library-daily-review', 'library-stats', 'continue-reading-resume']

  interface TextState {
    context: TestRouteContext
    query?: string
    setup?: (data: Data) => void
    /** What the reader does once the page is open, before its text is read. */
    act?: () => Promise<void>
    /** What shows once the state is on the page. */
    ready: string | readonly string[]
  }

  const STATES: [string, TextState][] = [
    ['signed out', { context: SIGNED_OUT, ready: 'library-browse-audiobooks' }],
    [
      'signed out, with no books',
      {
        context: SIGNED_OUT,
        setup: () => server.getLibrary.mockResolvedValue(libraryOf(EMPTY_CATALOG)),
        ready: 'library-signed-out-empty',
      },
    ],
    ['signed in, with everything', { context: SIGNED_IN, setup: everything, ready: CARDS }],
    ['signed in, with today’s review done', { context: SIGNED_IN, setup: (data) => everything(data, 0), ready: CARDS }],
    [
      'a shelf with no books',
      { context: SIGNED_IN, setup: everything, query: `?filter=${shelfFilter(LATER.id)}`, ready: 'shelf-empty' },
    ],
    [
      'a shelf with a book',
      { context: SIGNED_IN, setup: everything, query: `?filter=${shelfFilter(TO_READ.id)}`, ready: 'shelf-rename' },
    ],
    [
      'a smart shelf',
      { context: SIGNED_IN, setup: everything, query: `?filter=${shelfFilter(SMART.id)}`, ready: 'smart-shelf-rules' },
    ],
    [
      'a smart shelf whose rules can’t be read',
      {
        context: SIGNED_IN,
        setup: (data) => {
          everything(data)
          server.getShelves.mockResolvedValue({ state: 'ready', shelves: [{ ...smart(data), rules: {} }] })
        },
        query: `?filter=${shelfFilter(SMART.id)}`,
        ready: 'smart-shelf-empty',
      },
    ],
    [
      'renaming a shelf',
      {
        context: SIGNED_IN,
        setup: everything,
        query: `?filter=${shelfFilter(TO_READ.id)}`,
        act: () => userEvent.click(page.getByTestId('shelf-rename')),
        ready: 'shelf-rename-input',
      },
    ],
    [
      'deleting a shelf',
      {
        context: SIGNED_IN,
        setup: everything,
        query: `?filter=${shelfFilter(TO_READ.id)}`,
        act: () => userEvent.click(page.getByTestId('shelf-delete')),
        ready: 'shelf-delete-confirm',
      },
    ],
    [
      'making a smart shelf',
      {
        context: SIGNED_IN,
        setup: everything,
        act: () => userEvent.click(page.getByTestId('library-new-smart-shelf')),
        ready: 'smart-shelf-dialog',
      },
    ],
    [
      'editing a smart shelf’s rules',
      {
        context: SIGNED_IN,
        setup: everything,
        query: `?filter=${shelfFilter(SMART.id)}`,
        act: () => userEvent.click(page.getByTestId('smart-shelf-edit')),
        ready: 'smart-shelf-dialog',
      },
    ],
    [
      'choosing books',
      {
        context: SIGNED_IN,
        setup: everything,
        query: '?select=1&done=remove&count=1&skipped=1&kept=2',
        act: () => userEvent.click(page.getByTestId('book-card-select').first()),
        ready: 'library-bulk-bar',
      },
    ],
    ['a search with no results', { context: SIGNED_OUT, query: '?q=zzz', ready: 'library-no-results' }],
    [
      'filters with no results',
      { context: SIGNED_IN, query: '?status=did_not_finish&sort=title', ready: 'library-no-results' },
    ],
    [
      'signed in, with no books',
      {
        context: SIGNED_IN,
        setup: () => server.getLibrary.mockResolvedValue({ ...libraryOf(EMPTY_CATALOG), freeBooks: true }),
        ready: 'library-free-books',
      },
    ],
    [
      'signed in, with every book removed',
      {
        context: SIGNED_IN,
        setup: (data) =>
          server.getLibrary.mockResolvedValue(
            libraryOf(
              catalogOf(data),
              fixtureCatalog.books.map((b) => b.slug),
            ),
          ),
        ready: 'library-everything-removed',
      },
    ],
  ]

  async function openState({ context, query = '', setup, act, ready }: TextState, data: Data, locale?: 'en-XA') {
    if (!setup) server.getLibrary.mockResolvedValue(libraryOf(catalogOf(data)))
    setup?.(data)
    const router = await openLibrary({ ...context, ...(locale && { locale }) }, query)
    await act?.()
    for (const testId of typeof ready === 'string' ? [ready] : ready)
      await expect.element(page.getByTestId(testId)).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    /** The site's name, and the search the reader typed, stay as they are. */
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio', 'zzz'])).toEqual([])
  })
})
