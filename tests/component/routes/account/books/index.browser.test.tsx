import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SHARED_FILE_GONE } from '~/client/features/import/import-problems'
import { Route } from '~/routes/account/books/index'
import { privateCover } from '~/shared/content/private-book'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { SHARE_CACHE, SHARE_NAME_HEADER, SHARE_SAVED_HEADER, sharedFileUrl } from '~/shared/share/stash'
import gardenDiaryUrl from '../../../../fixtures/imports/garden-diary.md?url'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getMyBooksPage: vi.fn() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the delete POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/book-actions', () => ({ handleBooksForm: vi.fn() }))

const SHARE_ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

beforeEach(async () => {
  await caches.delete(SHARE_CACHE)
  server.getMyBooksPage.mockResolvedValue({
    books: [],
    articleIds: [],
    imageBytesUsed: 0,
    audiobooks: false,
    audioBytesUsed: 0,
    bookCount: 0,
    limits: DEFAULT_LIMITS,
  })
})

/** Keeps a shared file the way the service worker does. */
async function stash(id: string) {
  const bytes = await (await fetch(gardenDiaryUrl)).arrayBuffer()
  const cache = await caches.open(SHARE_CACHE)
  await cache.put(
    sharedFileUrl(id, 0),
    new Response(bytes, {
      headers: {
        'content-type': 'text/markdown',
        [SHARE_NAME_HEADER]: encodeURIComponent('garden-diary.md'),
        [SHARE_SAVED_HEADER]: String(Date.now()),
      },
    }),
  )
}

const open = (query: string, context = SIGNED_IN) =>
  mountRoute(Route, '/account/books/', { sourceUrl: null }, { url: `/account/books${query}`, context })

const review = page.getByRole('form', { name: 'Review before saving' })
const pickError = page.getByTestId('import-pick-error')

describe('My books opened from a share', () => {
  it('opens the shared file’s review, deletes the file it kept, and takes the share out of the address', async () => {
    await stash(SHARE_ID)
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(review).toBeVisible()
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/books'))
    expect(await (await caches.open(SHARE_CACHE)).match(sharedFileUrl(SHARE_ID, 0))).toBeUndefined()
  })

  it('says a shared file that isn’t kept any more is gone', async () => {
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(pickError).toHaveTextContent(SHARED_FILE_GONE)
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/books'))
  })

  it('says the shared file is gone when it can’t be read back', async () => {
    await stash(SHARE_ID)
    vi.spyOn(caches, 'has').mockRejectedValue(new DOMException('blocked', 'SecurityError'))
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(pickError).toHaveTextContent(SHARED_FILE_GONE)
    expect(router.state.location.href).toBe('/account/books')
  })

  it('says the file was too large when none was kept', async () => {
    await open('?shared=too-large')
    await expect.element(pickError).toHaveTextContent('The file is larger than 100 MB.')
  })

  it('ignores a shared value that is neither an id nor too-large', async () => {
    const router = await open('?shared=..%2Fx')
    await expect.element(page.getByRole('button', { name: 'Choose book files' })).toBeVisible()
    expect(pickError.query()).toBeNull()
    expect(router.state.location.search).toEqual({})
  })

  it('keeps the share in the sign-in page’s next, so it carries on after signing in', async () => {
    const router = await open(`?shared=${SHARE_ID}`, { viewer: null })
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toEqual({ next: `/account/books?shared=${SHARE_ID}` })
  })
})

describe('My books after importing several files', () => {
  const book = {
    id: 'book-1',
    title: 'Garden Diary',
    author: 'Ada',
    chapterCount: 3,
    importedAt: '2026-12-04T10:00:00.000Z',
    href: '/account/books/book-1',
    readHref: '/account/books/book-1/read',
    htmlBytes: 100,
    cover: privateCover('Garden Diary'),
    image: null,
    audioMs: null,
  }

  it('lists the books the queue imported once it finishes, without leaving the page', async () => {
    const diary = new File([await (await fetch(gardenDiaryUrl)).arrayBuffer()], 'garden-diary.md')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (path === '/account/books/new') return Response.json({ id: 'book-1', imageBytesLeft: 0 }, { status: 201 })
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      return Response.json({}, { status: 404 })
    })
    const router = await open('')
    await expect.element(page.getByTestId('my-books-empty')).toBeVisible()
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), books: [book], bookCount: 1 })

    await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [
      diary,
      new File(['x'], 'notes.jpg'),
    ])

    await expect.element(page.getByTestId('import-queue-summary')).toHaveTextContent('1 of 2 imported')
    await expect.element(page.getByTestId('my-books-open')).toHaveTextContent('Garden Diary')
    expect(router.state.location.pathname).toBe('/account/books')
  })
})
