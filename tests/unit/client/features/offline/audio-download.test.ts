import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_RETRIES, downloadAudiobook, LARGE_AUDIO_BYTES } from '~/client/features/offline/audio-download'
import { audioFile, listAudioCopies, readAudioCopy, sweepAudioOrphans } from '~/client/features/offline/audio-store'
import { APP_CACHE_PREFIX, type OfflineEnv, readNav } from '~/client/features/offline/store'
import { AUDIO_CACHE, offlineAudioUrl } from '~/shared/offline/audio'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

const MANIFEST = { build: 'aaaaaaaaaaaa', files: ['/_shell.html', '/assets/a.js'] }
const COVER_SHA = 'b'.repeat(64)

/** Each file's bytes, different at every position, so a file put together wrongly after a resume shows. */
const content = (n: number, size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + n) % 256)

/** The fixture audiobook in three MP3s of 10, 20 and 30 bytes, one chapter each, with a cover. */
const sizes = [10, 20, 30]
const files = sizes.map((bytes, i) => ({ n: i + 1, bytes, mediaType: 'audio/mpeg' as const }))
const page = privateAudiobook({
  type: 'mp3',
  fileCount: 3,
  files,
  audioBytes: 60,
  withCover: true,
  cover: { width: 400, height: 600, sha256: COVER_SHA, source: 'audio' },
  chapters: files.map(({ n }) => ({ position: n, title: `Part ${n}`, fileN: n, startMs: 0, durationMs: 60_000 })),
})

interface Answer {
  /** The bytes this answer sends before its stream breaks; all of them when left out. */
  breakAfter?: number
  /** Answers 200 with the whole file, as a server that ignores `Range` does. */
  ignoreRange?: boolean
  status?: number
}

/**
 * The server's audio route, as `serveAudio` answers it: the whole file, or with `Range` the bytes from a start, as
 * 206. `answers[n]` says how its next answers for file n go wrong, one entry per request, in turn.
 */
function audioServer(answers: Record<number, Answer[]> = {}, stored: Record<number, Uint8Array> = {}) {
  const asked: { n: number; range: string | null }[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost')
    if (url.pathname === '/app-files.json') return Response.json(MANIFEST)
    const match = /^\/account\/books\/[0-9a-f-]{36}\/audio\/(\d+)$/.exec(url.pathname)
    if (!match) return new Response('', { status: 404 })
    init?.signal?.throwIfAborted()
    const n = Number(match[1])
    const range = new Headers(init?.headers).get('range')
    asked.push({ n, range })
    const answer = answers[n]?.shift() ?? {}
    if (answer.status) return new Response('', { status: answer.status })
    const whole = stored[n] ?? content(n, sizes[n - 1] ?? 0)
    const start = range && !answer.ignoreRange ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0
    const body = whole.slice(start)
    const sent = answer.breakAfter ?? body.length
    /** The bytes go first; the break comes on the next read, as a dropped connection's does. */
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0 && sent > 0) controller.enqueue(body.slice(0, sent))
        else if (sent < body.length) controller.error(new TypeError('network error'))
        else controller.close()
      },
    })
    const headers = { 'content-type': 'audio/mpeg', 'content-length': String(body.length) }
    if (start === 0) return new Response(stream, { status: 200, headers })
    return new Response(stream, {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${whole.length - 1}/${whole.length}` },
    })
  }) as typeof fetch & { mock: unknown }
  return { fetcher: fetcher as typeof fetch, asked }
}

const roomy = () => ({
  estimate: vi.fn(async () => ({ quota: 10_000_000, usage: 0 })),
  persist: vi.fn(async () => true),
})

let caches: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv

beforeEach(() => {
  caches = new FakeCacheStorage()
  caches.fetcher = async () => new Response('cover')
  opfs = new FakeOpfs()
  env = { caches: caches.api, storage: memoryStorage(), now: () => 7, files: async () => opfs.api }
})

const download = (fetcher: typeof fetch, more: Partial<Parameters<typeof downloadAudiobook>[1]> = {}) =>
  downloadAudiobook(page, { account: 'ada', fetcher, storageManager: roomy(), ...more }, env)

async function keptWhole() {
  for (const file of files)
    expect(new Uint8Array(await ((await audioFile(BOOK_ID, file.n, env)) as File).arrayBuffer())).toEqual(
      content(file.n, file.bytes),
    )
}

const leftNothing = async () => {
  expect(opfs.files()).toEqual({})
  expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
  expect(caches.caches.get(AUDIO_CACHE)?.paths() ?? []).toEqual([])
  expect(await appCaches()).toEqual([])
}

const appCaches = async () => (await caches.api.keys()).filter((name) => name.startsWith(APP_CACHE_PREFIX))

/** The server, with file 2's answer held until `release()`, so a test can act while a download is partway. */
function heldServer() {
  const { fetcher } = audioServer()
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let reached: () => void = () => {}
  const waiting = new Promise<void>((resolve) => {
    reached = resolve
  })
  const held = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/audio/2')) {
      reached()
      await released
    }
    return fetcher(input, init)
  })
  return { fetcher: held as typeof fetch, waiting, release }
}

describe('downloadAudiobook', () => {
  it('keeps the app’s files, the cover, every file and then the entry, with progress by the byte', async () => {
    const { fetcher, asked } = audioServer()
    const progress: number[] = []
    const result = await download(fetcher, { nav: { stats: 1 }, onProgress: (p) => progress.push(p) })
    expect(result).toEqual({ result: 'ok', copy: await readAudioCopy(BOOK_ID, env) })
    await keptWhole()
    expect(asked).toEqual([1, 2, 3].map((n) => ({ n, range: null })))
    expect(caches.caches.get(AUDIO_CACHE)?.paths()).toEqual([page.image?.src, offlineAudioUrl(BOOK_ID)])
    expect(await caches.has('folio-app-aaaaaaaaaaaa')).toBe(true)
    expect(await readNav(env)).toEqual({ stats: 1 })
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(100)
    expect(progress).toContain(50)
    expect([...progress].sort((a, b) => a - b)).toEqual(progress)
  })

  it('fetches each file with the reader’s cookie and around the HTTP cache', async () => {
    const { fetcher } = audioServer()
    await download(fetcher)
    const calls = (fetcher as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls
    const audio = calls.filter(([url]) => String(url).includes('/audio/'))
    expect(audio.map(([, init]) => [init.credentials, init.cache])).toEqual([
      ['same-origin', 'no-store'],
      ['same-origin', 'no-store'],
      ['same-origin', 'no-store'],
    ])
  })

  it('carries on a broken file from the bytes it has, asking for the rest with Range', async () => {
    const { fetcher, asked } = audioServer({ 2: [{ breakAfter: 7 }, { breakAfter: 5 }] })
    expect((await download(fetcher)).result).toBe('ok')
    await keptWhole()
    expect(asked.filter((a) => a.n === 2)).toEqual([
      { n: 2, range: null },
      { n: 2, range: 'bytes=7-' },
      { n: 2, range: 'bytes=12-' },
    ])
  })

  it('starts a file again when the server ignores Range and sends it whole', async () => {
    const { fetcher, asked } = audioServer({ 3: [{ breakAfter: 11 }, { ignoreRange: true }] })
    expect((await download(fetcher)).result).toBe('ok')
    await keptWhole()
    expect(asked.filter((a) => a.n === 3).map((a) => a.range)).toEqual([null, 'bytes=11-'])
  })

  it('asks again when a request fails before any byte arrives', async () => {
    const { fetcher, asked } = audioServer()
    let failed = false
    const flaky: typeof fetch = async (input, init) => {
      if (!failed && String(input).endsWith('/audio/2')) {
        failed = true
        throw new TypeError('Failed to fetch')
      }
      return fetcher(input, init)
    }
    expect((await download(flaky)).result).toBe('ok')
    await keptWhole()
    expect(asked.filter((a) => a.n === 2).map((a) => a.range)).toEqual([null])
  })

  it('refuses a 206 that doesn’t start where it was asked to, leaving nothing behind', async () => {
    const { fetcher } = audioServer({ 2: [{ breakAfter: 7 }] })
    const shifted: typeof fetch = async (input, init) => {
      const response = await fetcher(input, init)
      if (response.status !== 206) return response
      return new Response(response.body, { status: 206, headers: { 'content-range': 'bytes 0-19/20' } })
    }
    expect(await download(shifted)).toEqual({ result: 'failed' })
    await leftNothing()
  })

  it('fails on an answer with no body, leaving nothing behind', async () => {
    const { fetcher } = audioServer()
    const empty: typeof fetch = async (input, init) =>
      String(input).endsWith('/audio/1') ? new Response(null, { status: 200 }) : fetcher(input, init)
    expect(await download(empty)).toEqual({ result: 'failed' })
    await leftNothing()
  })

  it('uses the browser’s own fetch and storage estimate when given none', async () => {
    const { fetcher } = audioServer()
    vi.stubGlobal('fetch', fetcher)
    expect((await downloadAudiobook(page, { account: 'ada' }, env)).result).toBe('ok')
  })

  it(`gives up on a file after ${AUDIO_RETRIES} more tries, leaving nothing behind`, async () => {
    const breaks = Array.from({ length: AUDIO_RETRIES + 1 }, () => ({ breakAfter: 1 }))
    const { fetcher, asked } = audioServer({ 2: breaks })
    expect(await download(fetcher)).toEqual({ result: 'failed' })
    expect(asked.filter((a) => a.n === 2)).toHaveLength(AUDIO_RETRIES + 1)
    await leftNothing()
  })

  it('fails on a file of the wrong size, leaving nothing behind', async () => {
    const { fetcher } = audioServer({}, { 2: content(2, 19) })
    expect(await download(fetcher)).toEqual({ result: 'failed' })
    await leftNothing()
  })

  it('fails at once on an answer that won’t change by asking again, leaving nothing behind', async () => {
    const { fetcher, asked } = audioServer({ 2: [{ status: 404 }] })
    expect(await download(fetcher)).toEqual({ result: 'failed' })
    expect(asked.filter((a) => a.n === 2)).toHaveLength(1)
    await leftNothing()
  })

  it('asks again after a server error, as a proxy’s passing 502 or 503', async () => {
    const { fetcher, asked } = audioServer({ 2: [{ status: 502 }, { status: 503 }] })
    expect((await download(fetcher)).result).toBe('ok')
    expect(asked.filter((a) => a.n === 2)).toHaveLength(3)
    await keptWhole()
  })

  it('still says it failed when deleting what it wrote fails too', async () => {
    const { fetcher } = audioServer({ 2: [{ status: 404 }] })
    const folder = await opfs.root.getDirectoryHandle('folio-audio', { create: true })
    folder.removeEntry = async () => {
      throw new DOMException('In use', 'NoModificationAllowedError')
    }
    expect(await download(fetcher)).toEqual({ result: 'failed' })
  })

  it('says there’s no room up front from the estimate, fetching no audio', async () => {
    const { fetcher, asked } = audioServer()
    const manager = { estimate: async () => ({ quota: 70, usage: 0 }), persist: vi.fn(async () => true) }
    expect(await download(fetcher, { storageManager: manager })).toEqual({ result: 'no_room', bytes: 60 })
    expect(asked).toEqual([])
    expect(manager.persist).not.toHaveBeenCalled()
  })

  it('says there’s no room when the device runs out partway, leaving nothing behind', async () => {
    opfs.quota = 25
    const { fetcher } = audioServer()
    expect(await download(fetcher)).toEqual({ result: 'no_room', bytes: 60 })
    await leftNothing()
  })

  it('stops when cancelled, leaving nothing behind', async () => {
    const abort = new AbortController()
    const { fetcher } = audioServer()
    const cancelling: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/audio/2')) abort.abort()
      return fetcher(input, init)
    }
    expect(await download(cancelling, { signal: abort.signal })).toEqual({ result: 'cancelled' })
    await leftNothing()
  })

  it('fails without the app’s files list, leaving nothing behind', async () => {
    const fetcher: typeof fetch = async () => new Response('', { status: 503 })
    expect(await download(fetcher)).toEqual({ result: 'failed' })
    await leftNothing()
  })

  it('is unavailable where the browser can’t write files, or has no Cache Storage', async () => {
    const { fetcher, asked } = audioServer()
    env = { ...env, files: async () => null }
    expect(await download(fetcher)).toEqual({ result: 'unavailable' })
    env = { ...env, files: undefined }
    expect(await download(fetcher)).toEqual({ result: 'unavailable' })
    env = { ...env, files: async () => opfs.api, caches: null }
    expect(await download(fetcher)).toEqual({ result: 'unavailable' })
    expect(asked).toEqual([])
  })

  it('keeps its cover and the app’s files through a sweep that runs partway, as another tab’s page load does', async () => {
    const server = heldServer()
    const downloading = download(server.fetcher)
    await server.waiting
    await sweepAudioOrphans(env)
    server.release()
    expect((await downloading).result).toBe('ok')
    expect(caches.caches.get(AUDIO_CACHE)?.paths()).toContain(page.image?.src)
    expect(await appCaches()).toEqual([`${APP_CACHE_PREFIX}${MANIFEST.build}`])
  })

  it('lets a second download of the same book, queued behind the first, end with its copy and fetch no audio', async () => {
    const server = heldServer()
    const first = download(server.fetcher)
    await server.waiting
    const second = download(server.fetcher)
    server.release()
    expect((await first).result).toBe('ok')
    const audioAsked = () => vi.mocked(server.fetcher).mock.calls.filter(([url]) => /\/audio\//.test(String(url)))
    const before = audioAsked().length
    expect((await second).result).toBe('ok')
    expect(audioAsked()).toHaveLength(before)
    await keptWhole()
  })

  it('fails, asking no more, when a broken file is gone by the time it carries on', async () => {
    const server = audioServer({ 2: [{ breakAfter: 5 }] })
    const fetcher: typeof fetch = async (input, init) => {
      if (new Headers(init?.headers).has('range'))
        await opfs.root.getDirectoryHandle('folio-audio').then((root) => root.removeEntry(BOOK_ID, { recursive: true }))
      return server.fetcher(input, init)
    }
    expect((await download(fetcher)).result).toBe('failed')
    expect(server.asked.filter(({ n }) => n === 2)).toHaveLength(2)
    await leftNothing()
  })

  it('downloads again over a whole copy that another account kept', async () => {
    const server = audioServer()
    expect((await download(server.fetcher, { account: 'grace' })).result).toBe('ok')
    const result = await download(server.fetcher)
    expect(result).toMatchObject({ result: 'ok', copy: { account: 'ada' } })
    expect(server.asked).toHaveLength(6)
  })

  it('cancelled while queued behind another download of the book, leaves that one’s copy whole', async () => {
    const server = heldServer()
    const first = download(server.fetcher)
    await server.waiting
    const controller = new AbortController()
    const second = download(server.fetcher, { signal: controller.signal })
    let settled = false
    void second.then(() => {
      settled = true
    })
    controller.abort()
    try {
      await vi.waitFor(() => expect(settled).toBe(true))
    } finally {
      server.release()
    }
    expect((await second).result).toBe('cancelled')
    expect((await first).result).toBe('ok')
    expect(await readAudioCopy(BOOK_ID, env)).not.toBeNull()
    await keptWhole()
  })

  it('keeps a book with no cover, and lists the copy', async () => {
    const { fetcher } = audioServer()
    const bare = { ...page, image: null }
    expect((await downloadAudiobook(bare, { account: 'ada', fetcher, storageManager: null }, env)).result).toBe('ok')
    expect(caches.caches.get(AUDIO_CACHE)?.paths()).toEqual([offlineAudioUrl(BOOK_ID)])
    expect((await listAudioCopies(env)).map((c) => c.account)).toEqual(['ada'])
  })

  it('warns from half a gigabyte', () => {
    expect(LARGE_AUDIO_BYTES).toBe(500 * 1024 * 1024)
  })
})
