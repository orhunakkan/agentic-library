import { describe, expect, it, vi } from 'vitest'
import { serverMarks } from '~/client/features/offline/server-marks'

/** The server functions the lists load through; each test says what they answer. */
const server = vi.hoisted(() => ({
  getBookHighlights: vi.fn(async () => ({ state: 'ready', highlights: [] })),
  getBookBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
}))
vi.mock('~/server/account-functions', () => server)

describe('serverMarks', () => {
  it('loads a book’s highlights and bookmarks through the server functions the reader uses', async () => {
    expect(await serverMarks.highlights('essays')).toEqual({ state: 'ready', highlights: [] })
    expect(await serverMarks.bookmarks('essays')).toEqual({ state: 'ready', bookmarks: [] })
    expect(server.getBookHighlights).toHaveBeenCalledExactlyOnceWith({ data: { book: 'essays' } })
    expect(server.getBookBookmarks).toHaveBeenCalledExactlyOnceWith({ data: { book: 'essays' } })
  })
})
