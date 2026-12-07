import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import { ReaderSearch } from '~/client/features/reader/ReaderSearch'
import { type BookSearchHit, searchBook } from '~/shared/content/book-search'
import { offlineBookUrl } from '~/shared/offline/book'
import { chapterFixture, pagedFixture } from '../../../../fixtures/books'
import { catalogueCopy } from '../../../../fixtures/offline-books'
import { mountAt } from '../../../../support/client/router'

/** The server's in-book search, answered from the fixture books by the same code the server runs. */
const server = vi.hoisted(() => ({
  searchInBook: vi.fn<(input: { data: { book: string; q: string } }) => Promise<BookSearchHit[]>>(),
}))
vi.mock('~/server/functions', () => server)

const searchBox = page.getByRole('searchbox', { name: 'Search in book' })
const chapterList = page.getByRole('list', { name: 'Chapters' })
const hits = page.getByTestId('reader-search-hit')
const count = page.getByTestId('reader-search-count')

/** The search over a stand-in chapter list, as the Contents tab puts it, at the start of the essays. */
async function mountSearch({ paged = false, offline = false, onNavigate = vi.fn() } = {}) {
  const content = paged ? pagedFixture : chapterFixture
  server.searchInBook.mockImplementation(async ({ data }) => searchBook(content, data.q))
  const router = await mountAt(
    paged ? '/read/confessions/7' : '/read/essays/history',
    <ReaderSearch slug={content.slug} paged={paged} offline={offline} onNavigate={onNavigate}>
      <ol aria-label="Chapters">
        <li>History</li>
      </ol>
    </ReaderSearch>,
  )
  return { router, onNavigate }
}

describe('ReaderSearch', () => {
  it('shows the chapter list under an empty search box', async () => {
    await mountSearch()
    await expect.element(searchBox).toHaveValue('')
    await expect.element(chapterList).toBeVisible()
    expect(count.query()).toBeNull()
  })

  it('keeps the chapter list and asks nothing for one character', async () => {
    await mountSearch()
    await userEvent.fill(searchBox, 's')
    await new Promise((resolve) => setTimeout(resolve, 400))
    await expect.element(chapterList).toBeVisible()
    expect(server.searchInBook).not.toHaveBeenCalled()
  })

  it('replaces the chapter list with the matches, each with its chapter, page and marked words', async () => {
    await mountSearch()
    await userEvent.fill(searchBox, 's1')
    await expect.element(count).toHaveTextContent('In the text · 1 match')
    expect(server.searchInBook).toHaveBeenCalledWith({ data: { book: 'essays', q: 's1' } })
    expect(chapterList.query()).toBeNull()
    await expect.element(hits).toHaveAttribute('href', '/read/essays/self-reliance')
    await expect.element(hits.getByText('Self-Reliance · page 1')).toBeVisible()
    await expect.element(hits.getByText('s1', { exact: true })).toHaveProperty('tagName', 'MARK')
    expect(hits.element().querySelector('[dir="auto"] mark')?.textContent).toBe('s1')
  })

  it('says it is searching until the matches come', async () => {
    await mountSearch()
    await userEvent.fill(searchBox, 'history')
    await expect.element(page.getByText('Searching…')).toBeVisible()
    await expect.element(count).toBeVisible()
    expect(page.getByText('Searching…').query()).toBeNull()
  })

  it('says so when nothing matches', async () => {
    await mountSearch()
    await userEvent.fill(searchBox, 'zebra')
    await expect.element(count).toHaveTextContent('In the text · 0 matches')
    expect(hits.query()).toBeNull()
  })

  it('names the printed page of a match in a paged book', async () => {
    await mountSearch({ paged: true })
    await userEvent.fill(searchBox, 'page 10')
    await expect.element(hits.getByText('The Search · p. 10')).toBeVisible()
  })

  it('brings the chapter list back when the search is cleared', async () => {
    await mountSearch()
    await userEvent.fill(searchBox, 's1')
    await expect.element(hits).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect.element(searchBox).toHaveValue('')
    await expect.element(chapterList).toBeVisible()
    expect(hits.query()).toBeNull()
  })

  it('opens the page a match is on, and lets the drawer close', async () => {
    const { router, onNavigate } = await mountSearch()
    await userEvent.fill(searchBox, 's1')
    await hits.click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/self-reliance'))
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it('searches the copy on this device when the reader is offline', async () => {
    const copy = catalogueCopy()
    await (await caches.open(BOOKS_CACHE)).put(offlineBookUrl('essays'), Response.json(copy))
    onTestFinished(() => caches.delete(BOOKS_CACHE).then(() => undefined))
    await mountSearch({ offline: true })
    await userEvent.fill(searchBox, 's1')
    await expect.element(hits).toHaveAttribute('href', '/read/essays/self-reliance')
    expect(server.searchInBook).not.toHaveBeenCalled()
  })

  it('says search needs a connection when the reader is offline with no copy of the book', async () => {
    await mountSearch({ offline: true })
    await expect.element(page.getByText('Search needs a connection for this book.')).toBeVisible()
    expect(searchBox.query()).toBeNull()
    await expect.element(chapterList).toBeVisible()
  })
})
