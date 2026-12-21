import '~/client/styles/app.css'
import { I18nProvider } from '@lingui/react'
import { type AnyRouter, createMemoryHistory, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { APP_CACHE_PREFIX, BOOKS_CACHE, saveNav } from '~/client/features/offline/store'
import { Route as RootRoute } from '~/routes/__root'
import { privateBookSlug } from '~/shared/content/book-slug'
import { pageI18n } from '~/shared/i18n/catalogs'
import type { SyncState } from '~/shared/sync/sync'
import { BOOK_ID } from '../../fixtures/private-books'
import { expectNoAxeViolations } from '../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords } from '../../support/client/i18n'
import { mount } from '../../support/client/mount'

/** What getNavData sends, as the shell's sidebar, top bar and footer read it. */
type NavData = Awaited<ReturnType<typeof import('~/server/functions').getNavData>>

/** The root's context and nav come from these; the search palette and sync ask through the others. */
const server = vi.hoisted(() => ({
  getRootContext:
    vi.fn<() => Promise<{ viewer: { username: string; role: 'admin' | 'member' } | null; locale: string }>>(),
  getNavData: vi.fn<() => Promise<NavData>>(),
}))
vi.mock('~/server/account-functions', () => ({
  getRootContext: server.getRootContext,
  /** A signed-in reader's sync asks for this once; nothing here is synced. */
  getSyncState: vi.fn(async (): Promise<SyncState> => ({ state: 'unavailable' })),
  /** The search palette asks for the reader's own books when it opens. */
  getMySearchIndex: vi.fn(async () => []),
}))
vi.mock('~/server/functions', () => ({
  getNavData: server.getNavData,
  getSearchIndex: vi.fn(),
  getSpeechChapter: vi.fn(),
}))

const NAV: NavData = {
  stats: { books: 6, series: 4, audiobooks: 2 },
  collections: [
    {
      slug: 'classics',
      title: 'Classics of Wisdom',
      kind: 'chapter',
      hue: 'violet',
      bookCount: 4,
      href: '/library?filter=classics',
    },
  ],
  featured: [],
  sourceUrl: 'https://example.com/folio-source',
  aiReports: false,
}

const NO_NETWORK = () => Promise.reject(new TypeError('Failed to fetch'))

/**
 * The root's shell component writes the whole document, `<html>` and all, which can't go inside the test's page;
 * the test renders the root's own component, its context and its loader, with a page under it at every path.
 */
/** `update` types only the options a file route can change; the shell is the root's own. */
RootRoute.update({ shellComponent: undefined } as never)
const anyPage = createRoute({
  getParentRoute: () => RootRoute,
  path: '$',
  component: () => (
    <>
      <p>The page itself</p>
      <ReportAnswer surface="ask" text="An answer." />
    </>
  ),
})
const brokenPage = createRoute({
  getParentRoute: () => RootRoute,
  path: 'broken',
  loader: () => {
    throw new Error('the server is down')
  },
  component: () => <p>Never shown</p>,
})
const routeTree = RootRoute.addChildren([anyPage, brokenPage])

async function openAt(url: string, requestId?: string, locale: TestLocale = 'en'): Promise<AnyRouter> {
  const router = createRouter({
    routeTree,
    context: { requestId },
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  await router.load()
  mount(<RouterProvider router={router} />, { locale })
  return router
}

beforeEach(async () => {
  localStorage.clear()
  delete document.documentElement.dataset.hydrated
  for (const name of await caches.keys())
    if (name === BOOKS_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
  server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en' })
  server.getNavData.mockResolvedValue(NAV)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

function rootMatch(router: AnyRouter) {
  const [match] = router.state.matches
  if (!match) throw new Error('the root has no match')
  return match
}
const rootContext = (router: AnyRouter): Record<string, unknown> => ({ ...router.state.matches[0]?.context })
/** The app at `url`, with the root's context as the offline shell carries it: as it was prerendered. */
async function openedFromShell(url: string): Promise<ReactNode> {
  const router = createRouter({
    routeTree,
    context: { requestId: undefined },
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  await router.load()
  Object.assign(rootMatch(router).context, { shell: true })
  return (
    <I18nProvider i18n={testI18n('en')}>
      <RouterProvider router={router} />
    </I18nProvider>
  )
}
const metaOf = (router: AnyRouter) => router.state.matches[0]?.meta ?? []
const body = page.getByText('The page itself')
const skipLink = page.getByRole('link', { name: 'Skip to content' })
const menuButton = page.getByRole('button', { name: 'Open menu' })
const sourceLink = page.getByRole('contentinfo').getByRole('link', { name: /source/i })

describe('the app shell', () => {
  it('has no accessibility problems, signed in', async () => {
    server.getRootContext.mockResolvedValue({ viewer: { username: 'ada', role: 'member' }, locale: 'en' })
    await openAt('/library')
    await expect.element(body).toBeVisible()
    await expect.element(menuButton).toBeVisible()
    await expectNoAxeViolations()
  })

  it('puts the page in the app’s frame: a skip link, the top bar and the footer, from the server’s nav', async () => {
    const router = await openAt('/library')
    await expect.element(body).toBeVisible()
    await expect.element(skipLink).toHaveAttribute('href', '#main')
    await expect.element(menuButton).toBeInTheDocument()
    await expect.element(sourceLink).toHaveAttribute('href', 'https://example.com/folio-source')
    expect(rootContext(router)).toMatchObject({ viewer: null, offline: false, shell: false })
    expect(document.documentElement.dataset.hydrated).toBe('true')
  })

  it('takes over the offline shell, which is the home page, at another page’s address, then draws that page’s frame', async () => {
    const shell = renderToString(await openedFromShell('/'))
    expect(shell).toContain('Skip to content')
    const host = document.createElement('div')
    host.innerHTML = shell
    document.body.append(host)
    const recovered = vi.fn()
    const root = hydrateRoot(host, await openedFromShell('/library'), { onRecoverableError: recovered })
    onTestFinished(() => {
      root.unmount()
      host.remove()
    })
    await expect.element(menuButton).toBeInTheDocument()
    expect(recovered).not.toHaveBeenCalled()
  })

  it('takes the reader from the server into the context', async () => {
    server.getRootContext.mockResolvedValue({ viewer: { username: 'ada', role: 'member' }, locale: 'en' })
    const router = await openAt('/library')
    await expect.element(body).toBeVisible()
    expect(rootContext(router)).toMatchObject({ viewer: { username: 'ada' }, offline: false })
  })

  it('takes the locale the server chose into the context, and loads its catalogue, which the page never carries', async () => {
    server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en-XA' })
    const router = await openAt('/library')
    await expect.element(body).toBeVisible()
    const context = rootContext(router)
    expect(context.locale).toBe('en-XA')
    expect(context).not.toHaveProperty('messages')
    expect(pageI18n({ locale: 'en-XA' }).messages).toEqual((await import('~/locales/en-XA/messages.po')).messages)
  })

  it("writes the page's description and og:locale in its locale", async () => {
    server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en-XA' })
    const tags = metaOf(await openAt('/library'))
    const description = tags.find((tag) => tag?.name === 'description')?.content
    expect(untranslatedWords([String(description)])).toEqual([])
    expect(tags).toContainEqual({ property: 'og:locale', content: 'en_XA' })
    server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en' })
    expect(metaOf(await openAt('/library'))).toContainEqual({ property: 'og:locale', content: 'en_US' })
  })

  it('offers to report an AI answer only on a site that takes reports', async () => {
    await openAt('/library')
    await expect.element(body).toBeVisible()
    expect(page.getByTestId('ai-report').query()).toBeNull()
    server.getNavData.mockResolvedValue({ ...NAV, aiReports: true })
    await openAt('/library')
    await expect.element(page.getByTestId('ai-report')).toBeVisible()
  })

  it('translates the skip link', async () => {
    server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en-XA' })
    await openAt('/library', undefined, 'en-XA')
    await expect.element(body).toBeVisible()
    const link = page.getByTestId('skip-link').element()
    expect(untranslatedWords([link.textContent ?? ''])).toEqual([])
  })

  it("remembers an online page's locale, and opens a page from the offline shell in it", async () => {
    server.getRootContext.mockResolvedValue({ viewer: null, locale: 'en-XA' })
    await openAt('/library')
    await expect.element(body).toBeVisible()
    await vi.waitFor(() => expect(localStorage.getItem('page-locale')).toBe('en-XA'))
    server.getRootContext.mockImplementation(NO_NETWORK)
    server.getNavData.mockImplementation(NO_NETWORK)
    expect(document.documentElement.lang).toBe('en')
    expect(rootContext(await openAt('/library'))).toMatchObject({ offline: true, locale: 'en-XA' })
  })

  it('gives the home page the whole window, with no top bar or footer', async () => {
    await openAt('/')
    await expect.element(body).toBeVisible()
    await expect.element(skipLink).toBeInTheDocument()
    expect(menuButton.query()).toBeNull()
    expect(page.getByRole('contentinfo').query()).toBeNull()
  })

  it('gives the reader no skip link, and keeps its top bar', async () => {
    await openAt('/read/essays/history')
    await expect.element(body).toBeVisible()
    expect(skipLink.query()).toBeNull()
    await expect.element(menuButton).toBeInTheDocument()
  })
})

describe('the error page', () => {
  it('shows when a page fails, with the page’s request id to quote', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await openAt('/broken', 'reader-ref-42')
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
    await expect.element(page.getByText('Reference: reader-ref-42')).toBeVisible()
  })
})

describe('the app shell offline', () => {
  it('opens with no reader and the nav this device kept when there’s no network', async () => {
    server.getRootContext.mockImplementation(NO_NETWORK)
    server.getNavData.mockImplementation(NO_NETWORK)
    await saveNav({ ...NAV, sourceUrl: 'https://example.com/kept-source' })
    const router = await openAt('/library')
    await expect.element(body).toBeVisible()
    expect(rootContext(router)).toMatchObject({ viewer: null, offline: true, shell: false })
    await expect.element(sourceLink).toHaveAttribute('href', 'https://example.com/kept-source')
  })

  it('keeps the language the page was shown in, when it has a catalogue', async () => {
    server.getRootContext.mockImplementation(NO_NETWORK)
    server.getNavData.mockImplementation(NO_NETWORK)
    document.documentElement.lang = 'en-XA'
    onTestFinished(() => {
      document.documentElement.lang = 'en'
    })
    expect(rootContext(await openAt('/library'))).toMatchObject({ offline: true, locale: 'en-XA' })
    document.documentElement.lang = 'fr'
    expect(rootContext(await openAt('/library'))).toMatchObject({ offline: true, locale: 'en' })
  })

  it('opens with an empty nav when this device kept none', async () => {
    server.getRootContext.mockImplementation(NO_NETWORK)
    server.getNavData.mockImplementation(NO_NETWORK)
    await openAt('/library')
    await expect.element(body).toBeVisible()
    expect(sourceLink.query()).toBeNull()
  })

  it('shows the error page, not the error’s text, for a failure that isn’t the network’s', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    server.getRootContext.mockRejectedValue(new Error('The session store is down'))
    await openAt('/library')
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(page.getByText('The session store is down').query()).toBeNull()
    expect(body.query()).toBeNull()
  })

  it('shows the error page when the nav fails for another reason', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    server.getNavData.mockRejectedValue(new Error('The catalogue is missing'))
    await openAt('/library')
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(page.getByText('The catalogue is missing').query()).toBeNull()
  })
})

describe('the app shell’s head', () => {
  const property = (router: AnyRouter, name: string) =>
    metaOf(router).find((tag) => tag && 'property' in tag && tag.property === name)

  it('gives link previews the site’s name', async () => {
    const router = await openAt('/library')
    await expect.element(body).toBeVisible()
    expect(property(router, 'og:site_name')).toMatchObject({ content: 'Folio' })
  })

  it('gives a private book’s pages no link-preview tags', async () => {
    const router = await openAt(`/read/${privateBookSlug(BOOK_ID)}/chapter-1`)
    await expect.element(body).toBeVisible()
    expect(property(router, 'og:site_name')).toBeUndefined()
    expect(metaOf(router).some((tag) => tag && 'title' in tag)).toBe(true)
  })
})
