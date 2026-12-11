import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import type { InstallOffer, InstallStore } from '~/client/features/install/install-offer'
import { AudioDownloadButton } from '~/client/features/offline/AudioDownloadButton'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { AUDIO_CACHE, offlineAudioUrl } from '~/shared/offline/audio'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { audioFolderOf, clearAudioCopies, keepAudioCopy } from '../../../../support/client/audio-copies'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/** As in DownloadButton's test: whether the browser offers an install is the platform's to say. */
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

const GB = 1024 * 1024 * 1024
const SIZE = 3000

/** The fixture audiobook as one small M4B of `bytes`, with no cover, so the download fetches only through `fetch`. */
const audiobook = (bytes = SIZE): PrivateAudiobookPage =>
  privateAudiobook({ files: [{ n: 1, bytes, mediaType: 'audio/mp4' }], audioBytes: bytes })

const AUDIO = Uint8Array.from({ length: SIZE }, (_, i) => i % 251)

/**
 * Stands in for the server: the app's files list, empty, and the audio file, whose stream waits for `release()`
 * after its first half when held.
 */
function fakeServer({ hold = false, status = 200 } = {}) {
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), location.href).pathname
    if (path === '/app-files.json') return Response.json({ build: 'aaaaaaaaaaaa', files: [] })
    if (path !== `/account/books/${BOOK_ID}/audio/1`) return new Response('', { status: 404 })
    if (status !== 200) return new Response('', { status })
    let step = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (step++ === 0) return controller.enqueue(AUDIO.slice(0, SIZE / 2))
        if (hold) await released
        if (init?.signal?.aborted) return controller.error(init.signal.reason)
        controller.enqueue(AUDIO.slice(SIZE / 2))
        controller.close()
      },
    })
    return new Response(body, { headers: { 'content-length': String(SIZE) } })
  })
  vi.stubGlobal('fetch', fetcher)
  return { fetcher, release }
}

beforeEach(async () => {
  install.offer = null
  await clearAudioCopies()
  localStorage.removeItem('offline-persist-asked')
})

const audioFolder = () => audioFolderOf(BOOK_ID)

const withToasts = (children: ReactNode) => <ToastProvider>{children}</ToastProvider>

const mountButton = (book = audiobook()) =>
  mountAt(`/account/books/${BOOK_ID}`, withToasts(<AudioDownloadButton page={book} />), {
    viewer: { username: 'ada' },
  })

const downloadButton = page.getByTestId('audio-download-offline')
const cancelButton = page.getByRole('button', { name: 'Cancel' })
const removeButton = page.getByRole('button', { name: 'Remove download' })
const toast = page.getByTestId('toast')

describe('AudioDownloadButton', () => {
  it('offers the download with the audiobook’s size', async () => {
    await mountButton()
    await expect.element(downloadButton).toHaveTextContent('Download for offline · 3 KB')
  })

  it('downloads the audiobook to this device, showing its progress, then that it’s downloaded', async () => {
    const server = fakeServer({ hold: true })
    await mountButton()
    await userEvent.click(downloadButton)
    const bar = page.getByRole('progressbar', { name: 'Downloading The Waves' })
    await expect.element(bar).toHaveAttribute('value', '50')
    await expect.element(page.getByText('Downloading… 50%')).toBeVisible()
    await expect.element(cancelButton).toHaveFocus()
    server.release()
    await expect.element(page.getByText('Downloaded · 3 KB')).toBeVisible()
    await expect.element(removeButton).toHaveFocus()
    await expect.element(toast).toHaveTextContent('Downloaded for offline listening.')
    await expect.element(page.getByText('Removed when you sign out.')).toBeVisible()
    const file = await (await (await audioFolder())?.getFileHandle('1.m4b'))?.getFile()
    expect(new Uint8Array((await file?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(AUDIO)
    expect(await (await caches.open(AUDIO_CACHE)).match(offlineAudioUrl(BOOK_ID))).toBeDefined()
  })

  it('stops on Cancel, keeping nothing, with focus back on Download', async () => {
    const server = fakeServer({ hold: true })
    await mountButton()
    await userEvent.click(downloadButton)
    await expect.element(page.getByText('Downloading… 50%')).toBeVisible()
    await userEvent.click(cancelButton)
    server.release()
    await expect.element(downloadButton).toHaveFocus()
    await expect.element(toast).toBeEmptyDOMElement()
    expect(await audioFolder()).toBeNull()
  })

  it('asks first over 500 MB, with the room this browser has, and goes back on Cancel', async () => {
    fakeServer({ status: 503 })
    vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 10 * GB, usage: 2 * GB })
    await mountButton(audiobook(1.2 * GB))
    await expect.element(downloadButton).toHaveTextContent('Download for offline · 1.2 GB')
    await userEvent.click(downloadButton)
    await expect
      .element(page.getByTestId('audio-download-confirm-text'))
      .toHaveTextContent('This audiobook is 1.2 GB. Download it to this device?')
    await expect.element(page.getByTestId('audio-download-room')).toHaveTextContent('This browser has about 8 GB free.')
    await userEvent.click(page.getByTestId('audio-download-dismiss'))
    await expect.element(downloadButton).toHaveFocus()
    await userEvent.click(downloadButton)
    await userEvent.click(page.getByTestId('audio-download-confirm'))
    await expect
      .element(toast)
      .toHaveTextContent('Couldn’t download this audiobook. Check your connection and try again.')
    await expect.element(downloadButton).toBeVisible()
  })

  it('says when there isn’t room, before fetching any audio', async () => {
    const server = fakeServer()
    vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 3000, usage: 0 })
    await mountButton()
    await userEvent.click(downloadButton)
    await expect.element(toast).toHaveTextContent('There isn’t room on this device for this audiobook (3 KB).')
    expect(server.fetcher).not.toHaveBeenCalled()
  })

  it('shows an audiobook already on this device as downloaded, and removes it', async () => {
    install.offer = 'ios'
    await keepAudioCopy(audiobook())
    await mountButton()
    await expect.element(page.getByText('Downloaded · 3 KB')).toBeVisible()
    await expect.element(page.getByTestId('audio-download-safari-note')).toBeVisible()
    await userEvent.click(removeButton)
    await expect.element(downloadButton).toHaveFocus()
    await expect.element(toast).toHaveTextContent('Download removed.')
    expect(await audioFolder()).toBeNull()
  })

  it('shows nothing in an embedded page', async () => {
    document.documentElement.dataset.embed = 'on'
    try {
      await mountButton()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(downloadButton.query()).toBeNull()
    } finally {
      delete document.documentElement.dataset.embed
    }
  })
})

/** Opens the button for `book` on a page in `locale`. */
const mountIn = (locale: TestLocale, book = audiobook()) =>
  mountAt(`/account/books/${BOOK_ID}`, withToasts(<AudioDownloadButton page={book} />), {
    viewer: { username: 'ada' },
    locale,
  })

/**
 * The button's states that say a size: offered, on this device, with no room for it, and the question asked before
 * a large download, with the room the browser has.
 */
const AUDIO_DOWNLOAD_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
  [
    'offered',
    async (locale) => {
      await mountIn(locale)
      await expect.element(downloadButton).toBeVisible()
    },
  ],
  [
    'downloaded',
    async (locale) => {
      await keepAudioCopy(audiobook())
      await mountIn(locale)
      await expect.element(page.getByTestId('audio-download-done')).toBeVisible()
    },
  ],
  [
    'no room',
    async (locale) => {
      fakeServer()
      vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 3000, usage: 0 })
      await mountIn(locale)
      await userEvent.click(downloadButton)
      await expect.element(toast).not.toBeEmptyDOMElement()
    },
  ],
  [
    'asking before a large download',
    async (locale) => {
      fakeServer({ status: 503 })
      vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 10 * GB, usage: 2 * GB })
      await mountIn(locale, audiobook(1.2 * GB))
      await userEvent.click(downloadButton)
      await expect.element(page.getByTestId('audio-download-room')).toBeVisible()
    },
  ],
]

describe('AudioDownloadButton’s text', () => {
  it.each(AUDIO_DOWNLOAD_STATES)('reads in English: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(AUDIO_DOWNLOAD_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
