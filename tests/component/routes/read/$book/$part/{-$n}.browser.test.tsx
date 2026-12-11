import { notFound } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { APP_CACHE_PREFIX, BOOKS_CACHE, CHECKED_KEY, readCopy } from '~/client/features/offline/store'
import { PREFS_AT_KEY, PREFS_KEY } from '~/client/features/reader/prefs'
import { Route } from '~/routes/read/$book/$part/{-$n}'
import type { ReaderPage } from '~/server/books/book'
import { buildReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import { type OfflineBook, offlineBookUrl } from '~/shared/offline/book'
import { encodeSummary, SUMMARY_HEADER } from '~/shared/offline/summary'
import { chapterFixture, metaFor } from '../../../../../fixtures/books'
import { fixtureCatalog } from '../../../../../fixtures/catalog'
import { catalogueCopy, privateCopy } from '../../../../../fixtures/offline-books'
import { pageTitle, untranslatedWords } from '../../../../../support/client/i18n'
import { pageText } from '../../../../../support/client/page-text'
import { withPlayer } from '../../../../../support/client/player'
import { mountRoute, type TestRouteContext } from '../../../../../support/client/router'

/**
 * The loader's page comes from this server function; offline, it fails as a fetch does with no network. The Reader
 * also loads its signed-in extras through account functions, which these signed-out tests never call.
 */
const server = vi.hoisted(() => ({
  getReaderPage: vi.fn<(options: { data: { book: string; part: string; n?: string } }) => Promise<ReaderPage>>(),
}))
vi.mock('~/server/functions', () => ({ getReaderPage: server.getReaderPage, getSpeechChapter: vi.fn() }))
vi.mock('~/server/account-functions', () => ({
  getAskSetup: vi.fn(),
  getAudioBookmarks: vi.fn(),
  getBookBookmarks: vi.fn(),
  getBookHighlights: vi.fn(),
  getReadingPlace: vi.fn(),
  getSpeechVoices: vi.fn(),
}))

const SIGNED_OUT: TestRouteContext = { viewer: null }
const NO_NETWORK = () => Promise.reject(new TypeError('Failed to fetch'))
const NOT_FOUND = async () => {
  throw notFound()
}

/** The reader page the server sends for `content` at `part`, with `offlineVersion` as the copy it would download. */
function readerPage(content: ChapterBook, part: string, offlineVersion = ''): ReaderPage {
  const meta = metaFor(content.slug)
  const view = buildReaderView({ meta, catalog: fixtureCatalog }, content, part, undefined)
  if (!view) throw new Error(`No page ${part} in ${content.slug}`)
  return { view, cover: meta.cover, audio: null, offlineVersion }
}

/** Keeps `copy` in the books cache as a finished download leaves it, without fetching its pictures. */
async function keepCopy(copy: OfflineBook) {
  const cache = await caches.open(BOOKS_CACHE)
  const summary = encodeSummary({
    slug: copy.slug,
    title: copy.title,
    author: copy.author,
    owner: copy.owner,
    bytes: copy.bytes,
    savedAt: 1,
    start: `/read/${copy.slug}`,
  })
  await cache.put(
    offlineBookUrl(copy.slug),
    new Response(JSON.stringify(copy), { headers: { 'content-type': 'application/json', [SUMMARY_HEADER]: summary } }),
  )
}

const kept = async (slug: string) => (await caches.open(BOOKS_CACHE)).match(offlineBookUrl(slug))

let fetchSpy: MockInstance<typeof fetch>

beforeEach(async () => {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  localStorage.removeItem(CHECKED_KEY)
  for (const name of await caches.keys())
    if (name === BOOKS_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
  server.getReaderPage.mockImplementation(async ({ data }) => readerPage(chapterFixture, data.part))
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const openReader = (url: string, context: TestRouteContext = SIGNED_OUT) =>
  mountRoute(Route, '/read/$book/$part/{-$n}', { sourceUrl: null }, { url, context, wrap: withPlayer })

/** The reader's article is the page being read; its chapter title is a heading inside it. */
const chapterHeading = (name: string) => page.getByRole('heading', { name, exact: true })
/** The Offline chip is a plain label in the reader's bars (one for each layout), with no role of its own. */
const offlineChip = page.getByTestId('reader-offline')

describe('the reader route', () => {
  it('opens the page the address names, from the server', async () => {
    await openReader('/read/essays/self-reliance')
    await expect.element(chapterHeading('Self-Reliance')).toBeVisible()
    expect(server.getReaderPage).toHaveBeenCalledWith({ data: { book: 'essays', part: 'self-reliance', n: undefined } })
    expect(offlineChip.query()).toBeNull()
  })

  it('passes the page number in the address to the server', async () => {
    await openReader('/read/essays/history/2')
    await expect.element(chapterHeading('History')).toBeVisible()
    expect(server.getReaderPage).toHaveBeenCalledWith({ data: { book: 'essays', part: 'history', n: '2' } })
  })

  it('opens the copy on this device when there’s no network, marked Offline', async () => {
    server.getReaderPage.mockImplementation(NO_NETWORK)
    await keepCopy(catalogueCopy({ pictures: [] }))
    await openReader('/read/essays/history')
    await expect.element(chapterHeading('History')).toBeVisible()
    await expect.element(offlineChip.first()).toHaveTextContent('Offline')
  })

  it('says the book isn’t downloaded when there’s no network and no copy', async () => {
    /** The router warns of the loader's error, which is this page's whole point. */
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.getReaderPage.mockImplementation(NO_NETWORK)
    await openReader('/read/essays/history')
    await expect.element(page.getByRole('heading', { level: 1, name: 'You’re offline' })).toBeVisible()
    await expect.element(page.getByText('This book isn’t downloaded on this device.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Downloaded books' })).toHaveAttribute('href', '/offline.html')
  })

  it('shows the error page, not the error’s text, for a failure that isn’t the network’s', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    server.getReaderPage.mockRejectedValue(new Error('The book store is down'))
    await openReader('/read/essays/history')
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(page.getByText('The book store is down').query()).toBeNull()
    expect(page.getByRole('heading', { name: 'You’re offline' }).query()).toBeNull()
  })

  it('shows the not-found page for a page the book hasn’t', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.getReaderPage.mockImplementation(NOT_FOUND)
    await openReader('/read/essays/nowhere')
    await expect.element(page.getByRole('heading', { level: 1, name: 'This page isn’t on our shelves' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Back to the library' })).toHaveAttribute('href', '/library')
  })

  it('deletes this device’s copy of a private book the server no longer has', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const copy = privateCopy('ada', { pictures: [] })
    await keepCopy(copy)
    server.getReaderPage.mockImplementation(NOT_FOUND)
    await openReader(`/read/${copy.slug}/chapter-1`, { viewer: { username: 'ada' } })
    await expect.element(page.getByRole('heading', { name: 'This page isn’t on our shelves' })).toBeVisible()
    await expect.poll(() => kept(copy.slug)).toBeUndefined()
  })

  it('keeps a catalogue book’s copy when the server says a page isn’t there', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await keepCopy(catalogueCopy({ pictures: [] }))
    server.getReaderPage.mockImplementation(NOT_FOUND)
    await openReader('/read/essays/nowhere')
    await expect.element(page.getByRole('heading', { name: 'This page isn’t on our shelves' })).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await kept('essays')).toBeDefined()
  })
})

describe('the reader route’s downloaded copy', () => {
  /** Each book is compared once a page load, so each test opens a book of its own. */
  const walden: ChapterBook = { ...chapterFixture, slug: 'walden' }
  const meditations: ChapterBook = { ...chapterFixture, slug: 'meditations' }

  const copyOf = (content: ChapterBook, version: string) => {
    const meta = metaFor(content.slug)
    const essays = catalogueCopy()
    return catalogueCopy({
      slug: content.slug,
      version,
      title: meta.title,
      content,
      context: { meta, catalog: fixtureCatalog },
      speech: { ...essays.speech, slug: content.slug },
      pictures: [],
    })
  }

  const OLD = '0123456789abcdef'
  const NEW = 'fedcba9876543210'

  it('reads a kept copy the way the route does', async () => {
    await keepCopy(copyOf(walden, OLD))
    expect((await readCopy('walden'))?.version).toBe(OLD)
  })

  it('downloads the book again when the server has a newer copy than this device, once', async () => {
    await keepCopy(copyOf(walden, OLD))
    server.getReaderPage.mockImplementation(async ({ data }) => readerPage(walden, data.part, NEW))
    await openReader('/read/walden/history')
    await expect.element(chapterHeading('History')).toBeVisible()
    await expect.poll(() => fetchSpy.mock.calls.map(([input]) => String(input))).toContain(offlineBookUrl('walden'))
    const asked = fetchSpy.mock.calls.length
    document.body.replaceChildren()
    await openReader('/read/walden/self-reliance')
    await expect.element(chapterHeading('Self-Reliance')).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fetchSpy.mock.calls.length).toBe(asked)
  })

  it('leaves a copy alone when it’s the server’s version', async () => {
    await keepCopy(copyOf(meditations, OLD))
    server.getReaderPage.mockImplementation(async ({ data }) => readerPage(meditations, data.part, OLD))
    await openReader('/read/meditations/history')
    await expect.element(chapterHeading('History')).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fetchSpy.mock.calls.map(([input]) => String(input))).not.toContain(offlineBookUrl('meditations'))
  })
})

/** The page's description, as the route's head gives it to search engines and link previews. */
function pageDescription(router: Awaited<ReturnType<typeof openReader>>): string {
  const tags = router.state.matches.flatMap((match) => match.meta ?? [])
  const tag = tags.find((meta) => meta !== undefined && 'name' in meta && meta.name === 'description')
  return tag && 'content' in tag ? String(tag.content) : ''
}

/**
 * The route's own text: the title and description it gives a page, and the page it shows offline for a book this device
 * hasn't kept. The book's title, author and chapter are data, the same in every language.
 */
const ROUTE_STATES: [string, (context: TestRouteContext) => Promise<unknown>][] = [
  [
    'a page from the server',
    async (context) => {
      const router = await openReader('/read/essays/history', context)
      await expect.element(chapterHeading('History')).toBeVisible()
      return { title: pageTitle(router), description: pageDescription(router) }
    },
  ],
  [
    'offline, with no copy of the book',
    async (context) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      server.getReaderPage.mockImplementation(NO_NETWORK)
      const router = await openReader('/read/essays/history', context)
      await expect.element(page.getByTestId('reader-offline-title')).toBeVisible()
      return pageText(router)
    },
  ],
]

describe('the reader route’s text', () => {
  it.each(ROUTE_STATES)('reads in English as it did before translation: %s', async (_state, open) => {
    expect(await open(SIGNED_OUT)).toMatchSnapshot()
  })

  it.each(ROUTE_STATES)('leaves no English in the pseudo-locale: %s', async (_state, open) => {
    const shown = await open({ ...SIGNED_OUT, locale: 'en-XA' })
    const texts = Object.values(shown as Record<string, string | string[]>).flat()
    /** The fixture's title, author and chapter, and the site's name. */
    const data = ['Essays', 'Author', 'History', 'Folio']
    expect(untranslatedWords(texts, data)).toEqual([])
  })
})
