import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import type { InstallOffer, InstallStore } from '~/client/features/install/install-offer'
import { AudioDownloadButton } from '~/client/features/offline/AudioDownloadButton'
import { APP_CACHE_PREFIX, CHECKED_KEY } from '~/client/features/offline/store'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { AUDIO_CACHE, AUDIO_FOLDER, offlineAudioUrl } from '~/shared/offline/audio'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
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
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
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
  return { fetcher, release: () => release() }
}

async function audioFolder(): Promise<FileSystemDirectoryHandle | null> {
  const root = await navigator.storage.getDirectory()
  try {
    return await (await root.getDirectoryHandle(AUDIO_FOLDER)).getDirectoryHandle(BOOK_ID)
  } catch {
    return null
  }
}

/** Keeps the audiobook on this device as a finished download leaves it, for `ada`. */
async function keepDownloaded(bytes = SIZE) {
  const root = await navigator.storage.getDirectory()
  const folder = await (await root.getDirectoryHandle(AUDIO_FOLDER, { create: true })).getDirectoryHandle(BOOK_ID, {
    create: true,
  })
  const writable = await (await folder.getFileHandle('1.m4b', { create: true })).createWritable()
  await writable.write(new Uint8Array(bytes))
  await writable.close()
  const { saveAudioCopy } = await import('~/client/features/offline/audio-store')
  await saveAudioCopy({ id: BOOK_ID, account: 'ada', page: audiobook(bytes) })
}

beforeEach(async () => {
  install.offer = null
  for (const name of await caches.keys())
    if (name === AUDIO_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
  await (await navigator.storage.getDirectory()).removeEntry(AUDIO_FOLDER, { recursive: true }).catch(() => {})
  localStorage.removeItem(CHECKED_KEY)
  localStorage.removeItem('offline-persist-asked')
})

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
    await keepDownloaded()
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
