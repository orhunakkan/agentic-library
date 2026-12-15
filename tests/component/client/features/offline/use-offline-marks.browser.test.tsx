import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/client/components/Toast'
import { useBookmarks } from '~/client/features/bookmarks/use-bookmarks'
import { useHighlights } from '~/client/features/highlights/use-highlights'
import { MARKS_CACHE, readMarks } from '~/client/features/offline/marks-store'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import { SAVE_AFTER_MS, useOfflineMarks } from '~/client/features/offline/use-offline-marks'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightView } from '~/shared/highlights/group'
import { offlineBookUrl } from '~/shared/offline/book'
import { mountHook } from '../../../../support/client/mount'

/** Both lists, as the server functions load them; each test says what they answer. */
const server = vi.hoisted(() => ({ getBookHighlights: vi.fn(), getBookBookmarks: vi.fn() }))
vi.mock('~/server/account-functions', () => server)

const BOOK = 'essays'

function highlight(id: string): HighlightView {
  return {
    id,
    color: 'yellow',
    style: 'fill',
    note: null,
    tags: [],
    text: `Passage ${id}`,
    status: 'ok',
    place: {
      chapterIndex: 0,
      chapterTitle: 'History',
      chapter: 'history',
      page: 1,
      pageHref: '/read/essays/history',
      href: `/read/essays/history#highlight-${id}`,
      label: 'Ch. 1 · p. 1',
      position: 0,
      start: 0,
      end: 10,
    },
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  }
}

const bookmark: BookmarkView = {
  id: 'b1',
  status: 'ok',
  opening: 'There is one mind',
  place: {
    chapterIndex: 0,
    chapterTitle: 'History',
    chapter: 'history',
    page: 1,
    pageHref: '/read/essays/history',
    label: 'Ch. 1 · p. 1',
    position: 0,
  },
  createdAt: '2026-11-01T10:00:00.000Z',
}

/** The reader as the Reader runs it: both lists, and the snapshot kept from them for `account`. */
function useReaderMarks({ account }: { account: string | null }) {
  const highlights = useHighlights(BOOK, { signedIn: true, embedded: false })
  const bookmarks = useBookmarks(BOOK, { signedIn: true, embedded: false })
  useOfflineMarks(BOOK, highlights, bookmarks, account)
  return { highlights, bookmarks }
}

const withToasts = (children: ReactNode) => <ToastProvider>{children}</ToastProvider>

const mountReader = (account: string | null) => mountHook(useReaderMarks, { account }, withToasts)

/** Marks the book as downloaded on this device: its copy's entry is all the hook looks for. */
async function download() {
  await (await caches.open(BOOKS_CACHE)).put(offlineBookUrl(BOOK), Response.json({ slug: BOOK }))
}

/** Waits for the next task, so a write the hook should not make has had its chance. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50))

/** The book search reads a downloaded copy before the server, so no copy may outlive its test. */
afterEach(async () => {
  await caches.delete(BOOKS_CACHE)
  await caches.delete(MARKS_CACHE)
})

beforeEach(async () => {
  await caches.delete(BOOKS_CACHE)
  await caches.delete(MARKS_CACHE)
  server.getBookHighlights.mockResolvedValue({ state: 'ready', highlights: [highlight('h1')] })
  server.getBookBookmarks.mockResolvedValue({ state: 'ready', bookmarks: [bookmark] })
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer for this request'))
})

describe('useOfflineMarks', () => {
  it('keeps both lists for a downloaded book once both are ready, as the account’s', async () => {
    await download()
    mountReader('ada')
    await expect
      .poll(() => readMarks(BOOK))
      .toMatchObject({
        account: 'ada',
        book: BOOK,
        highlights: [highlight('h1')],
        bookmarks: [bookmark],
      })
  })

  it('keeps nothing for a book not downloaded here, or for a reader with no account', async () => {
    const notDownloaded = mountReader('ada')
    await vi.waitFor(() => expect(notDownloaded.current.bookmarks.state).toBe('ready'))
    await settled()
    expect(await readMarks(BOOK)).toBeNull()
    notDownloaded.unmount()

    await download()
    const noAccount = mountReader(null)
    await vi.waitFor(() => expect(noAccount.current.bookmarks.state).toBe('ready'))
    await settled()
    expect(await readMarks(BOOK)).toBeNull()
  })

  it('keeps nothing while a list hasn’t loaded', async () => {
    await download()
    server.getBookBookmarks.mockResolvedValue({ state: 'unavailable' })
    const reader = mountReader('ada')
    await vi.waitFor(() => expect(reader.current.bookmarks.state).toBe('unavailable'))
    await settled()
    expect(await readMarks(BOOK)).toBeNull()
  })

  it('writes again once a change has settled and two seconds have passed', async () => {
    await download()
    const reader = mountReader('ada')
    await expect.poll(() => readMarks(BOOK)).not.toBeNull()
    vi.mocked(fetch).mockResolvedValue(Response.json({ highlight: highlight('h2') }, { status: 201 }))
    reader.current.highlights.create({
      position: { chapter: 'history', page: 1 },
      start: 20,
      end: 30,
      text: 'Passage h2',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 1,
        pageHref: '/read/essays/history',
        label: 'Ch. 1 · p. 1',
        position: 0,
        start: 20,
        end: 30,
      },
    })
    await vi.waitFor(() => expect(reader.current.highlights.items.some((h) => h.pending)).toBe(false))
    await settled()
    expect((await readMarks(BOOK))?.highlights.map((h) => h.id)).toEqual(['h1'])
    await expect
      .poll(async () => (await readMarks(BOOK))?.highlights.map((h) => h.id), { timeout: SAVE_AFTER_MS + 2000 })
      .toEqual(['h1', 'h2'])
  })
})
