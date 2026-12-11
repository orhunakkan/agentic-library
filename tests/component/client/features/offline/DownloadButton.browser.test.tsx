import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import type { InstallOffer, InstallStore } from '~/client/features/install/install-offer'
import { DownloadButton } from '~/client/features/offline/DownloadButton'
import type { DownloadOptions, DownloadResult } from '~/client/features/offline/download'
import { APP_CACHE_PREFIX, BOOKS_CACHE, CHECKED_KEY } from '~/client/features/offline/store'
import { isPrivateBookSlug, privateBookSlug } from '~/shared/content/book-slug'
import { offlineBookUrl } from '~/shared/offline/book'
import { encodeSummary, SUMMARY_HEADER } from '~/shared/offline/summary'
import { catalogueCopy } from '../../../../fixtures/offline-books'
import { BOOK_ID } from '../../../../fixtures/private-books'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/**
 * Downloading saves each file with `Cache.add`, which fetches on its own rather than through `fetch`, so a stubbed
 * `fetch` can't answer it; `download.ts`'s own tests cover that pipeline. Here it is a stand-in each test drives,
 * while the list of downloads and removing one run for real against Chromium's Cache Storage.
 */
const downloads = vi.hoisted(() => ({ downloadBook: vi.fn() }))
vi.mock('~/client/features/offline/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/client/features/offline/download')>()),
  downloadBook: downloads.downloadBook,
}))

/**
 * Whether the browser offers an install is the platform's to say, and the hook keeps one store for the page; each
 * test says what the store offers instead, the way `use-install`'s test does.
 */
const install = vi.hoisted(() => ({ offer: null as InstallOffer }))
vi.mock('~/client/features/install/install-offer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/client/features/install/install-offer')>()),
  createInstallStore: (): InstallStore => ({
    subscribe: () => () => {},
    getSnapshot: () => install.offer,
    onInstalled: () => () => {},
    promptInstall: async () => 'unavailable',
  }),
}))

const SLUG = 'essays'
const TITLE = 'Essays'

/** Keeps `slug` in the books cache the way a finished download leaves it, a private book as `ada`'s. */
async function keepDownloaded(slug: string, bytes: number) {
  const cache = await caches.open(BOOKS_CACHE)
  const owner = isPrivateBookSlug(slug) ? 'ada' : null
  const summary = encodeSummary({
    slug,
    title: TITLE,
    author: 'Anon',
    owner,
    bytes,
    savedAt: 1,
    start: `/read/${slug}`,
  })
  await cache.put(
    offlineBookUrl(slug),
    new Response('{}', { headers: { 'content-type': 'application/json', [SUMMARY_HEADER]: summary } }),
  )
}

/** A download the test finishes by hand, moving its progress on first if it likes. */
function heldDownload() {
  let finish: (result: DownloadResult) => void = () => {}
  let options: DownloadOptions = {}
  downloads.downloadBook.mockImplementation(
    (_slug: string, given: DownloadOptions) =>
      new Promise<DownloadResult>((resolve) => {
        options = given
        finish = resolve
      }),
  )
  return {
    finish: (result: DownloadResult) => finish(result),
    progress: (percent: number) => options.onProgress?.(percent),
    aborted: () => options.signal?.aborted === true,
  }
}

/** Forgets every download, before each test and after it, so no other file finds a book these left downloaded. */
async function forgetDownloads() {
  for (const name of await caches.keys())
    if (name === BOOKS_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
  localStorage.removeItem(CHECKED_KEY)
}

beforeEach(async () => {
  downloads.downloadBook.mockReset()
  install.offer = null
  await forgetDownloads()
})

afterEach(forgetDownloads)

const withToasts = (children: ReactNode) => <ToastProvider>{children}</ToastProvider>

const mountButton = (slug = SLUG) =>
  mountAt(`/library/emerson/${slug}`, withToasts(<DownloadButton slug={slug} title={TITLE} />), {
    viewer: { username: 'ada' },
  })

const downloadButton = page.getByRole('button', { name: 'Download for offline' })
const cancelButton = page.getByRole('button', { name: 'Cancel' })
const removeButton = page.getByRole('button', { name: 'Remove download' })
const toast = page.getByTestId('toast')

describe('DownloadButton', () => {
  it('offers the download for a book not on this device', async () => {
    await mountButton()
    await expect.element(downloadButton).toBeVisible()
  })

  it('shows nothing where downloads can’t work, as in an embedded page', async () => {
    document.documentElement.dataset.embed = 'on'
    try {
      await mountButton()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(downloadButton.query()).toBeNull()
      expect(page.getByTestId('download-done').query()).toBeNull()
    } finally {
      delete document.documentElement.dataset.embed
    }
  })

  it('shows its progress while downloading, then that it’s downloaded, with focus on Remove', async () => {
    const held = heldDownload()
    await mountButton()
    await userEvent.click(downloadButton)
    const bar = page.getByRole('progressbar', { name: 'Downloading Essays' })
    await expect.element(bar).toBeVisible()
    await expect.element(cancelButton).toHaveFocus()
    held.progress(40)
    await expect.element(bar).toHaveAttribute('value', '40')
    await expect.element(page.getByText('Downloading… 40%')).toBeVisible()
    held.finish({ result: 'ok', book: catalogueCopy({ bytes: 2_500_000 }) })
    await expect.element(page.getByText('Downloaded · 2.4 MB')).toBeVisible()
    await expect.element(removeButton).toHaveFocus()
    await expect.element(toast).toHaveTextContent('Downloaded for offline reading.')
    expect(downloads.downloadBook).toHaveBeenCalledWith(SLUG, expect.objectContaining({ nav: undefined }))
  })

  it('stops a download on Cancel, going back to the Download button with focus on it', async () => {
    const held = heldDownload()
    await mountButton()
    await userEvent.click(downloadButton)
    await userEvent.click(cancelButton)
    expect(held.aborted()).toBe(true)
    held.finish({ result: 'cancelled' })
    await expect.element(downloadButton).toHaveFocus()
    await expect.element(toast).toBeEmptyDOMElement()
  })

  it('says when there isn’t room for the book', async () => {
    const held = heldDownload()
    await mountButton()
    await userEvent.click(downloadButton)
    held.finish({ result: 'no_room', bytes: 3_145_728 })
    await expect.element(toast).toHaveTextContent('There isn’t room on this device for this book (3 MB).')
    await expect.element(downloadButton).toHaveFocus()
  })

  it('says when the download failed', async () => {
    const held = heldDownload()
    await mountButton()
    await userEvent.click(downloadButton)
    held.finish({ result: 'failed' })
    await expect.element(toast).toHaveTextContent('Couldn’t download this book. Check your connection and try again.')
    await expect.element(downloadButton).toBeVisible()
  })

  it('shows a book already on this device as downloaded, and removes it', async () => {
    await keepDownloaded(SLUG, 1_048_576)
    await mountButton()
    await expect.element(page.getByText('Downloaded · 1 MB')).toBeVisible()
    expect(page.getByTestId('download-private-note').query()).toBeNull()
    await userEvent.click(removeButton)
    await expect.element(downloadButton).toHaveFocus()
    await expect.element(toast).toHaveTextContent('Download removed.')
    expect(await (await caches.open(BOOKS_CACHE)).match(offlineBookUrl(SLUG))).toBeUndefined()
  })

  it('says a downloaded private book is removed on sign-out', async () => {
    const slug = privateBookSlug(BOOK_ID)
    await keepDownloaded(slug, 2048)
    await mountButton(slug)
    await expect.element(page.getByText('Removed when you sign out.')).toBeVisible()
  })

  it('warns that Safari may remove downloads, where it offers Add to Home Screen', async () => {
    install.offer = 'ios'
    await keepDownloaded(SLUG, 2048)
    await mountButton()
    await expect
      .element(
        page.getByText(
          'Safari may remove downloads after 7 days without a visit. Add Folio to your Home Screen to keep them.',
        ),
      )
      .toBeVisible()
    expect(page.getByText('Removed when you sign out.').query()).toBeNull()
  })
})

/** Opens the button for the catalogue book on a page in `locale`. */
const mountIn = (locale: TestLocale) =>
  mountAt(`/library/emerson/${SLUG}`, withToasts(<DownloadButton slug={SLUG} title={TITLE} />), {
    viewer: { username: 'ada' },
    locale,
  })

/** The button's states that say a size: a book on this device, and a download with no room for it. */
const DOWNLOAD_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
  [
    'downloaded',
    async (locale) => {
      await keepDownloaded(SLUG, 1_610_612_736)
      await mountIn(locale)
      await expect.element(page.getByTestId('download-done')).toBeVisible()
    },
  ],
  [
    'no room',
    async (locale) => {
      const held = heldDownload()
      await mountIn(locale)
      await userEvent.click(page.getByTestId('download-offline'))
      held.finish({ result: 'no_room', bytes: 3_145_728 })
      await expect.element(toast).not.toBeEmptyDOMElement()
    },
  ],
]

describe('DownloadButton’s text', () => {
  it.each(DOWNLOAD_STATES)('reads in English: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(DOWNLOAD_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
