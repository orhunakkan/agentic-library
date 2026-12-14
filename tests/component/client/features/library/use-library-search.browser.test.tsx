import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLibrarySearch } from '~/client/features/library/use-library-search'
import type { LibraryHit } from '~/shared/library-search/query'
import { mountHook } from '../../../../support/client/mount'

/** The server's library search; each test says what it answers. */
const server = vi.hoisted(() => ({
  searchMyLibrary: vi.fn<(input: { data: { q: string } }) => Promise<LibraryHit[]>>(),
}))
vi.mock('~/server/account-functions', () => server)

/** One hit whose snippet is the query itself, so a test can tell which query an answer was for. */
const hitFor = (q: string): LibraryHit => ({
  href: `/read/my-book/one/${q}`,
  kind: 'book',
  bookTitle: 'Essays',
  chapterTitle: 'One',
  page: 1,
  snippet: [{ text: q, hit: true }],
})

const useSearch = ({ query, enabled }: { query: string; enabled: boolean }) => useLibrarySearch(query, enabled)

beforeEach(() => {
  server.searchMyLibrary.mockImplementation(async ({ data }) => [hitFor(data.q)])
})

describe('useLibrarySearch', () => {
  it('asks nothing and has no hits under two characters', async () => {
    const search = mountHook(useSearch, { query: 'h', enabled: true })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.searchMyLibrary).not.toHaveBeenCalled()
    expect(search.current).toBeNull()
  })

  it('asks nothing when it isn’t enabled, as for a reader who is signed out', async () => {
    const search = mountHook(useSearch, { query: 'history', enabled: false })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.searchMyLibrary).not.toHaveBeenCalled()
    expect(search.current).toBeNull()
  })

  it('waits for the reader to stop typing, then asks once for the latest query', async () => {
    const search = mountHook(useSearch, { query: 'hi', enabled: true })
    search.rerender({ query: 'his', enabled: true })
    search.rerender({ query: 'hist', enabled: true })
    expect(search.current).toBeNull()
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('hist')]))
    expect(server.searchMyLibrary).toHaveBeenCalledTimes(1)
    expect(server.searchMyLibrary).toHaveBeenCalledWith({ data: { q: 'hist' } })
  })

  it('has no hits while the answer for a new query is coming, and drops an answer for an old one', async () => {
    const slow = Promise.withResolvers<LibraryHit[]>()
    const search = mountHook(useSearch, { query: 'self', enabled: true })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('self')]))
    server.searchMyLibrary.mockImplementationOnce(() => slow.promise)
    search.rerender({ query: 'selfish', enabled: true })
    expect(search.current).toBeNull()
    await vi.waitFor(() => expect(server.searchMyLibrary).toHaveBeenCalledTimes(2))
    search.rerender({ query: 'self-reliance', enabled: true })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('self-reliance')]))
    slow.resolve([hitFor('selfish')])
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(search.current).toEqual([hitFor('self-reliance')])
  })

  it('has no hits when the search fails', async () => {
    server.searchMyLibrary.mockRejectedValue(new TypeError('Failed to fetch'))
    const search = mountHook(useSearch, { query: 'history', enabled: true })
    await vi.waitFor(() => expect(search.current).toEqual([]))
  })

  it('searches the query without the spaces around it', async () => {
    const search = mountHook(useSearch, { query: '  history ', enabled: true })
    await vi.waitFor(() => expect(search.current).toEqual([hitFor('history')]))
  })
})
