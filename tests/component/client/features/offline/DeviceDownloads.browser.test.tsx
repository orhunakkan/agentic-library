import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type Locator, page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { DeviceDownloads } from '~/client/features/offline/DeviceDownloads'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import { MB } from '~/shared/import/limits'
import { offlineBookUrl } from '~/shared/offline/book'
import {
  encodeRepoSummary,
  REPO_SUMMARY_HEADER,
  REPOS_CACHE,
  type RepoCopySummary,
  repoCopyUrl,
} from '~/shared/offline/repo'
import { encodeSummary, SUMMARY_HEADER } from '~/shared/offline/summary'
import { REPO_ID } from '../../../../fixtures/offline-repos'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { audioFolderOf, clearAudioCopies, keepAudioCopy } from '../../../../support/client/audio-copies'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { shownText } from '../../../../support/client/page-text'

/**
 * The downloads are kept for real in Chromium's Cache Storage and OPFS, as finished downloads leave them, and removed
 * for real. Only the browser's storage estimate is a stand-in, since Chromium's depends on the disk it runs on.
 */

/** Keeps a book's entry in the books cache, with `bytes` in its summary. */
async function keepBook(bytes: number, title = 'Essays') {
  const summary = {
    slug: 'essays',
    title,
    author: 'Emerson',
    owner: null,
    bytes,
    savedAt: 1,
    start: '/read/essays',
  }
  const cache = await caches.open(BOOKS_CACHE)
  await cache.put(
    offlineBookUrl('essays'),
    new Response('{}', { headers: { [SUMMARY_HEADER]: encodeSummary(summary) } }),
  )
}

/** Keeps a repository's entry in the repositories cache, with `bytes` in its summary. */
async function keepRepo(bytes: number, owner = 'folio-test', name = 'sample') {
  const summary: RepoCopySummary = {
    id: REPO_ID,
    account: 'ada',
    owner,
    name,
    commit: '1'.repeat(40),
    bytes,
    savedAt: 2,
    picturesSkipped: false,
  }
  const cache = await caches.open(REPOS_CACHE)
  await cache.put(
    repoCopyUrl(REPO_ID),
    new Response('{}', { headers: { [REPO_SUMMARY_HEADER]: encodeRepoSummary(summary) } }),
  )
}

const keepAudio = (bytes: number, title = 'The Waves') =>
  keepAudioCopy(privateAudiobook({ title, files: [{ n: 1, bytes, mediaType: 'audio/mp4' }], audioBytes: bytes }))

const estimate = (value: StorageEstimate) => vi.spyOn(navigator.storage, 'estimate').mockResolvedValue(value)

const show = () =>
  mount(
    <ToastProvider>
      <DeviceDownloads />
    </ToastProvider>,
  )

const rows = page.getByTestId('device-download')

/** A row's kind, title and size, each on its own line. */
const linesOf = (row: Locator) => [...row.element().querySelectorAll('p')].map((line) => line.textContent)

beforeEach(async () => {
  await caches.delete(BOOKS_CACHE)
  await caches.delete(REPOS_CACHE)
  await clearAudioCopies()
  estimate({ quota: 10 * 1024 * MB, usage: 1536 * MB })
})

describe('DeviceDownloads', () => {
  it('lists each download with its kind, title and size, then the total and the browser’s allowance', async () => {
    await keepBook(2 * MB)
    await keepRepo(3 * MB)
    await keepAudio(4096)
    show()
    await expect.element(page.getByRole('heading', { name: 'On this device' })).toBeVisible()
    await expect.poll(() => rows.all().length).toBe(3)
    expect(rows.all().map(linesOf)).toEqual([
      ['Audiobook', 'The Waves', '4 KB'],
      ['Repository', 'folio-test/sample', '3 MB'],
      ['Book', 'Essays', '2 MB'],
    ])
    await expect.element(page.getByTestId('device-downloads-total')).toHaveTextContent('3 downloads, 5 MB in all')
    await expect
      .element(page.getByTestId('device-downloads-allowance'))
      .toHaveTextContent('This browser lets Folio use about 10 GB; 1.5 GB is in use.')
  })

  it('leaves out the allowance when the browser gives none', async () => {
    estimate({})
    await keepBook(2 * MB)
    show()
    await expect.element(page.getByTestId('device-downloads-total')).toHaveTextContent('1 download, 2 MB in all')
    expect(page.getByTestId('device-downloads-allowance').query()).toBeNull()
  })

  it('removes one download, says so, and moves focus to the next Remove button', async () => {
    await keepBook(2 * MB)
    await keepAudio(4096)
    show()
    await userEvent.click(page.getByRole('button', { name: 'Remove The Waves' }))
    await expect.poll(() => rows.all().length).toBe(1)
    await expect.poll(() => audioFolderOf(BOOK_ID)).toBeNull()
    await expect.element(page.getByText('Download removed.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Remove Essays' })).toHaveFocus()
    await expect.element(page.getByTestId('device-downloads-total')).toHaveTextContent('1 download, 2 MB in all')
  })

  it('shows nothing at all when there are no downloads, and goes once the last is removed', async () => {
    const empty = show()
    /** An empty list and one still loading both render nothing, so give the lists time to come back. */
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(page.getByTestId('device-downloads').query()).toBeNull()
    empty.unmount()
    await keepRepo(MB)
    show()
    await userEvent.click(page.getByRole('button', { name: 'Remove folio-test/sample' }))
    await expect.poll(() => page.getByTestId('device-downloads').query()).toBeNull()
    expect(await caches.has(REPOS_CACHE)).toBe(false)
  })
})

/** Keeps a download of each kind, their titles accented so no data reads as English. */
async function keepOneOfEach() {
  await keepBook(2 * MB, 'Éśśáýś')
  await keepRepo(3 * MB, 'ƒóļíó', 'śáḿƥļé')
  await keepAudio(4096, 'Ŵáṽéś')
}

describe('DeviceDownloads’ text', () => {
  it('reads in English as it did before translation: three downloads', async () => {
    await keepOneOfEach()
    show()
    await expect.poll(() => rows.all().length).toBe(3)
    await expect.element(page.getByTestId('device-downloads-allowance')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: one removed', async () => {
    await keepOneOfEach()
    show()
    await userEvent.click(page.getByRole('button', { name: 'Remove Ŵáṽéś' }))
    await expect.poll(() => rows.all().length).toBe(2)
    await expect.element(page.getByRole('status').last()).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })
})

describe('DeviceDownloads in the pseudo-locale', () => {
  it('leaves no English, after a removal too', async () => {
    await keepOneOfEach()
    mount(
      <ToastProvider>
        <DeviceDownloads />
      </ToastProvider>,
      { locale: 'en-XA' },
    )
    await expect.poll(() => rows.all().length).toBe(3)
    await expect.element(page.getByTestId('device-downloads-allowance')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
    await userEvent.click(page.getByRole('button', { name: /Ŵáṽéś/ }))
    await expect.poll(() => rows.all().length).toBe(2)
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
