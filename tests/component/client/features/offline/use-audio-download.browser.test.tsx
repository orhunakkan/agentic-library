import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AudioDownloadOptions, AudioDownloadResult } from '~/client/features/offline/audio-download'
import { APP_CACHE_PREFIX } from '~/client/features/offline/store'
import { useAudioDownload } from '~/client/features/offline/use-audio-download'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import {
  AUDIO_CACHE,
  AUDIO_SUMMARY_HEADER,
  encodeAudioSummary,
  type OfflineAudiobook,
  offlineAudioUrl,
} from '~/shared/offline/audio'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { mountHookAt, type TestRouteContext } from '../../../../support/client/router'

/**
 * The download itself is `audio-download.ts`'s, which its unit tests and AudioDownloadButton's test cover; here it is
 * a stand-in each test drives, while the list of copies runs for real against Chromium's Cache Storage.
 */
const downloads = vi.hoisted(() => ({ downloadAudiobook: vi.fn() }))
vi.mock('~/client/features/offline/audio-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/client/features/offline/audio-download')>()),
  downloadAudiobook: downloads.downloadAudiobook,
}))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }
const NAV = { stats: 1 }
const PAGE = privateAudiobook()

const useDownloadOf = ({ page }: { page: PrivateAudiobookPage }) => useAudioDownload(page, NAV)

/** Keeps an entry for the audiobook, as `account`'s, the way a finished download leaves it. */
async function keepEntry(account: string, bytes = 4096) {
  const summary = { id: BOOK_ID, account, title: PAGE.title, author: PAGE.author, bytes, savedAt: 1 }
  await (await caches.open(AUDIO_CACHE)).put(
    offlineAudioUrl(BOOK_ID),
    new Response('{}', { headers: { [AUDIO_SUMMARY_HEADER]: encodeAudioSummary(summary) } }),
  )
}

/** A download the test finishes by hand, after seeing what the hook passed it. */
function heldDownload() {
  let finish: (result: AudioDownloadResult) => void = () => {}
  let options: AudioDownloadOptions | null = null
  downloads.downloadAudiobook.mockImplementation((_page: PrivateAudiobookPage, given: AudioDownloadOptions) => {
    options = given
    return new Promise<AudioDownloadResult>((resolve) => {
      finish = resolve
    })
  })
  return { finish: (result: AudioDownloadResult) => finish(result), options: () => options }
}

beforeEach(async () => {
  downloads.downloadAudiobook.mockReset()
  for (const name of await caches.keys())
    if (name === AUDIO_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
})

describe('useAudioDownload', () => {
  it('starts unavailable, then shows a copy this account kept, and offers one another account kept', async () => {
    await keepEntry('ada')
    const mine = await mountHookAt('/', useDownloadOf, { page: PAGE }, { context: SIGNED_IN })
    expect(mine.current.state).toEqual({ kind: 'unavailable' })
    await expect.poll(() => mine.current.state).toEqual({ kind: 'downloaded', bytes: 4096 })
    mine.unmount()
    await keepEntry('grace')
    const theirs = await mountHookAt('/', useDownloadOf, { page: PAGE }, { context: SIGNED_IN })
    await expect.poll(() => theirs.current.state).toEqual({ kind: 'idle' })
  })

  it('stays unavailable signed out, and downloads nothing', async () => {
    const hook = await mountHookAt('/', useDownloadOf, { page: PAGE }, { context: { viewer: null } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(hook.current.state).toEqual({ kind: 'unavailable' })
    expect(await hook.current.download()).toBeNull()
    expect(downloads.downloadAudiobook).not.toHaveBeenCalled()
  })

  it('passes the page, the account, the sidebar’s data and its signal, and Cancel aborts it', async () => {
    const held = heldDownload()
    const hook = await mountHookAt('/', useDownloadOf, { page: PAGE }, { context: SIGNED_IN })
    await expect.poll(() => hook.current.state.kind).toBe('idle')
    const running = hook.current.download()
    await expect.poll(() => hook.current.state).toEqual({ kind: 'downloading', percent: 0 })
    expect(downloads.downloadAudiobook).toHaveBeenCalledWith(PAGE, expect.anything())
    const options = held.options()
    expect(options).toMatchObject({ account: 'ada', nav: NAV })
    options?.onProgress?.(40)
    await expect.poll(() => hook.current.state).toEqual({ kind: 'downloading', percent: 40 })
    hook.current.cancel()
    expect(options?.signal?.aborted).toBe(true)
    held.finish({ result: 'cancelled' })
    await running
    await expect.poll(() => hook.current.state).toEqual({ kind: 'idle' })
  })

  it('shows the copy once downloaded, and hides itself when the browser turns out unable to keep it', async () => {
    const held = heldDownload()
    const hook = await mountHookAt('/', useDownloadOf, { page: PAGE }, { context: SIGNED_IN })
    await expect.poll(() => hook.current.state.kind).toBe('idle')
    let running = hook.current.download()
    held.finish({ result: 'ok', copy: { bytes: 5000 } as OfflineAudiobook })
    await running
    await expect.poll(() => hook.current.state).toEqual({ kind: 'downloaded', bytes: 5000 })
    running = hook.current.download()
    held.finish({ result: 'unavailable' })
    await running
    await expect.poll(() => hook.current.state).toEqual({ kind: 'unavailable' })
  })
})
