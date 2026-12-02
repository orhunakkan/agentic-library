import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { useInBookSearch } from '~/client/features/library/use-in-book-search'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import { type BookSearchHit, searchBook } from '~/shared/content/book-search'
import { offlineBookUrl } from '~/shared/offline/book'
import { catalogueCopy } from '../../../../fixtures/offline-books'
import { mountHook } from '../../../../support/client/mount'

/** The server's in-book search; each test says what it answers. */
const server = vi.hoisted(() => ({
  searchInBook: vi.fn<(input: { data: { book: string; q: string } }) => Promise<BookSearchHit[]>>(),
}))
vi.mock('~/server/functions', () => server)

/** One match whose snippet is the query itself, so a test can tell which query an answer was for. */
const hitFor = (q: string): BookSearchHit => ({
  href: `/read/essays/history/${q}`,
  chapterTitle: 'History',
  page: 1,
  snippet: [{ text: q, hit: true }],
})

const useSearch = ({ slug, query }: { slug: string; query: string }) => useInBookSearch(slug, query)

/** A promise the test settles by hand, to hold an answer back until a later one has arrived. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

beforeEach(() => {
  server.searchInBook.mockImplementation(async ({ data }) => [hitFor(data.q)])
})

describe('useInBookSearch', () => {
  it('asks nothing and has no hits under two characters', async () => {
    const search = mountHook(useSearch, { slug: 'essays', query: 'h' })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.searchInBook).not.toHaveBeenCalled()
    expect(search.current).toBeNull()
  })

  it('waits for the reader to stop typing, then asks once for the latest query', async () => {
    const search = mountHook(useSearch, { slug: 'essays', query: 'hi' })
    search.rerender({ slug: 'essays', query: 'his' })
    search.rerender({ slug: 'essays', query: 'hist' })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('hist')]))
    expect(server.searchInBook).toHaveBeenCalledTimes(1)
    expect(server.searchInBook).toHaveBeenCalledWith({ data: { book: 'essays', q: 'hist' } })
  })

  it('drops an answer that comes back after the query has changed', async () => {
    const slow = deferred<BookSearchHit[]>()
    server.searchInBook.mockImplementationOnce(() => slow.promise)
    const search = mountHook(useSearch, { slug: 'essays', query: 'hi' })
    await vi.waitFor(() => expect(server.searchInBook).toHaveBeenCalledTimes(1))
    search.rerender({ slug: 'essays', query: 'self' })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('self')]))
    slow.resolve([hitFor('hi')])
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(search.current).toEqual([hitFor('self')])
  })

  it('has no hits when the search fails', async () => {
    server.searchInBook.mockRejectedValue(new TypeError('Failed to fetch'))
    const search = mountHook(useSearch, { slug: 'essays', query: 'history' })
    await vi.waitFor(() => expect(search.current).toEqual([]))
  })

  it('searches a copy downloaded to this device, without asking the server', async () => {
    const copy = catalogueCopy()
    await (await caches.open(BOOKS_CACHE)).put(offlineBookUrl('essays'), Response.json(copy))
    onTestFinished(() => caches.delete(BOOKS_CACHE).then(() => undefined))
    const search = mountHook(useSearch, { slug: 'essays', query: 's1' })
    await vi.waitFor(() => expect(search.current).toEqual(searchBook(copy.content, 's1')))
    expect(search.current).toHaveLength(1)
    expect(server.searchInBook).not.toHaveBeenCalled()
  })

  it('asks the server when this browser’s downloads can’t be read', async () => {
    vi.stubGlobal('caches', { has: () => Promise.reject(new DOMException('Blocked', 'SecurityError')) })
    const search = mountHook(useSearch, { slug: 'essays', query: 's1' })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('s1')]))
    expect(server.searchInBook).toHaveBeenCalledWith({ data: { book: 'essays', q: 's1' } })
  })

  it('clears its hits when the query drops under two characters', async () => {
    const search = mountHook(useSearch, { slug: 'essays', query: 'history' })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('history')]))
    search.rerender({ slug: 'essays', query: 'h' })
    await vi.waitFor(() => expect(search.current).toBeNull())
  })
})
