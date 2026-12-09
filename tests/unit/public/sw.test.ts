import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_SOURCE_BYTES } from '~/shared/import/limits'
import {
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  SHARE_NAME_HEADER,
  SHARE_SAVED_HEADER,
  sharedFileUrl,
  sharedLinkUrl,
} from '~/shared/share/stash'
import { FakeCacheStorage } from '../../fixtures/cache-storage'

const ORIGIN = 'https://folio.example'
const SHARE_ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
const SOURCE = readFileSync('public/sw.js', 'utf8')

/** What the worker's fetch listener is handed, with what it answered, if it answered. */
interface FetchEvent {
  request: Request
  preloadResponse: Promise<undefined>
  respondWith: (answer: Response | Promise<Response>) => void
}

type Listener = (event: FetchEvent) => void

/** What the worker's activate listener is handed: the promise it keeps the worker waiting on. */
interface ActivateEvent {
  waitUntil: (work: Promise<unknown>) => void
}

type ActivateListener = (event: ActivateEvent) => void

let storage: FakeCacheStorage
let network: ReturnType<typeof vi.fn<typeof fetch>>

/**
 * Runs the real `public/sw.js` in a context of its own, with stand-ins for the worker's globals: `self` with its
 * origin, Cache Storage, a network that records every request, and a fixed `crypto.randomUUID`.
 */
function loadWorker(): Listener {
  return loadListeners().fetchListener
}

function loadListeners(): { fetchListener: Listener; activate: ActivateListener } {
  /** sw.js runs untyped, so each listener it adds is taken as the kind its event type names. */
  const listeners = new Map<string, Listener & ActivateListener>()
  const self = {
    addEventListener: (type: string, listener: Listener & ActivateListener) => listeners.set(type, listener),
    location: { origin: ORIGIN },
    registration: { navigationPreload: null },
    clients: { claim: async () => undefined },
  }
  runInNewContext(SOURCE, {
    self,
    caches: storage.api,
    fetch: network,
    crypto: { randomUUID: () => SHARE_ID },
    Response,
    Request,
    URL,
    URLSearchParams,
  })
  const fetchListener = listeners.get('fetch')
  const activate = listeners.get('activate')
  if (!fetchListener || !activate) throw new Error('sw.js has no fetch or activate listener')
  return { fetchListener, activate }
}

/** Hands `request` to the worker, and gives back its answer, or null when it left the request to the network. */
async function dispatch(request: Request): Promise<Response | null> {
  let answer: Response | Promise<Response> | null = null
  loadWorker()({ request, preloadResponse: Promise.resolve(undefined), respondWith: (given) => (answer = given) })
  return answer && (await answer)
}

function share(fields: Record<string, string>, files: File[] = [], url = `${ORIGIN}/share`) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  for (const file of files) form.append('files', file)
  const request = new Request(url, { method: 'POST', body: new Blob(['multipart']) })
  /** Hands back the very File objects, so a test can stand in for a size without making a 100 MB file. */
  vi.spyOn(request, 'formData').mockResolvedValue(form)
  return request
}

/** A file of `size` bytes, as far as anything but reading it can tell. */
function sized(name: string, size: number, type = 'application/epub+zip') {
  const file = new File(['book bytes'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

/** The cache the current worker keeps the offline page in, as `CACHE` in `public/sw.js` names it. */
const OFFLINE_CACHE = SOURCE.match(/^const CACHE = '([^']+)'/m)?.[1] ?? ''

const kept = () => storage.caches.get(SHARE_CACHE)?.paths() ?? []
/** The share's first file as the worker kept it, if it kept one. */
const storedFile = async () => (await storage.open(SHARE_CACHE)).match(sharedFileUrl(SHARE_ID, 0))

beforeEach(() => {
  storage = new FakeCacheStorage()
  network = vi.fn<typeof fetch>(async () => new Response('from the network'))
})

describe('the service worker, given a share', () => {
  it('keeps a shared book file in the share cache and opens My books on it, sending nothing to the server', async () => {
    const before = Date.now()
    const answer = await dispatch(share({ title: 'Çalıkuşu' }, [new File(['book bytes'], 'Çalıkuşu.epub')]))
    expect(answer?.status).toBe(303)
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/account/books?shared=${SHARE_ID}`)
    expect(kept()).toEqual([sharedFileUrl(SHARE_ID, 0)])
    const stored = await storedFile()
    expect(await stored?.text()).toBe('book bytes')
    expect(decodeURIComponent(stored?.headers.get(SHARE_NAME_HEADER) ?? '')).toBe('Çalıkuşu.epub')
    const savedAt = Number(stored?.headers.get(SHARE_SAVED_HEADER))
    expect(savedAt).toBeGreaterThanOrEqual(before)
    expect(savedAt).toBeLessThanOrEqual(Date.now())
    expect(network).not.toHaveBeenCalled()
  })

  it('keeps the file’s type when it has one', async () => {
    await dispatch(share({}, [new File(['%PDF'], 'paper.pdf', { type: 'application/pdf' })]))
    const stored = await storedFile()
    expect(stored?.headers.get('content-type')).toBe('application/pdf')
  })

  it('keeps only the first file that fits, since the importer takes one book', async () => {
    const answer = await dispatch(
      share({}, [sized('huge.epub', MAX_SOURCE_BYTES + 1), sized('fits.epub', MAX_SOURCE_BYTES), sized('third.md', 9)]),
    )
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/account/books?shared=${SHARE_ID}`)
    expect(kept()).toEqual([sharedFileUrl(SHARE_ID, 0)])
    const stored = await storedFile()
    expect(stored?.headers.get(SHARE_NAME_HEADER)).toBe('fits.epub')
  })

  it('keeps nothing and says so when every file is over the importer’s limit', async () => {
    const answer = await dispatch(share({}, [sized('huge.epub', MAX_SOURCE_BYTES + 1)]))
    expect(answer?.status).toBe(303)
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/account/books?shared=too-large`)
    expect(kept()).toEqual([])
  })

  it('sends a share with no file on to the share page, with its fields and the mark that it is a real share', async () => {
    const answer = await dispatch(share({ title: 'A long read', text: 'See https://a.example/x', url: '' }))
    expect(answer?.status).toBe(303)
    const location = new URL(answer?.headers.get('location') ?? '')
    expect(location.origin + location.pathname).toBe(`${ORIGIN}/share`)
    expect(Object.fromEntries(location.searchParams)).toEqual({
      title: 'A long read',
      text: 'See https://a.example/x',
      share: SHARE_ID,
    })
    expect(kept()).toEqual([sharedLinkUrl(SHARE_ID)])
    const mark = await (await storage.open(SHARE_CACHE)).match(sharedLinkUrl(SHARE_ID))
    expect(Number(mark?.headers.get(SHARE_SAVED_HEADER))).toBeGreaterThan(0)
  })

  it('still sends a link share on, unmarked, when the mark can’t be kept', async () => {
    vi.spyOn(storage, 'open').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'))
    const answer = await dispatch(share({ url: 'https://a.example/x' }))
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/share?url=https%3A%2F%2Fa.example%2Fx`)
  })

  it('sweeps shares older than an hour whenever a new one comes in', async () => {
    const cache = await storage.open(SHARE_CACHE)
    const old = '1c9b6a2f-4d3e-4f70-9bac-2d3e4f5a6b7c'
    const saved = (at: number) => new Response('x', { headers: { [SHARE_SAVED_HEADER]: String(at) } })
    await cache.put(sharedFileUrl(old, 0), saved(Date.now() - SHARE_MAX_AGE_MS - 1000))
    await cache.put(sharedLinkUrl('2dac7b30-5e4f-4081-acbd-3e4f5a6b7c8d'), new Response('no time'))
    const recent = '3ebd8c41-6f50-4192-bdce-4f5a6b7c8d9e'
    await cache.put(sharedFileUrl(recent, 0), saved(Date.now() - 1000))
    await dispatch(share({}, [new File(['book'], 'new.epub')]))
    expect(kept()).toEqual([sharedFileUrl(recent, 0), sharedFileUrl(SHARE_ID, 0)].sort())
  })

  it('keeps a file whose name isn’t well-formed text, under a name that is', async () => {
    const answer = await dispatch(share({}, [new File(['book'], 'broken\uD800.epub')]))
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/account/books?shared=${SHARE_ID}`)
    const stored = await storedFile()
    expect(decodeURIComponent(stored?.headers.get(SHARE_NAME_HEADER) ?? '')).toBe('broken\uFFFD.epub')
  })

  it('cuts each field to 2,000 characters on the way', async () => {
    const answer = await dispatch(share({ text: 'x'.repeat(5000) }))
    const location = new URL(answer?.headers.get('location') ?? '')
    expect(location.searchParams.get('text')).toHaveLength(2000)
  })

  it('sends an empty share to the share page, with only its mark', async () => {
    const answer = await dispatch(share({}))
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/share?share=${SHARE_ID}`)
  })

  it('falls back to the share page when the share can’t be read', async () => {
    const request = share({})
    vi.mocked(request.formData).mockRejectedValue(new TypeError('not multipart'))
    const answer = await dispatch(request)
    expect(answer?.status).toBe(303)
    expect(answer?.headers.get('location')).toBe(`${ORIGIN}/share`)
  })

  it('leaves other POSTs, and a POST to another site’s /share, to the network', async () => {
    expect(await dispatch(share({}, [], `${ORIGIN}/account/books`))).toBeNull()
    expect(await dispatch(share({}, [], 'https://elsewhere.example/share'))).toBeNull()
  })
})

describe('the service worker, offline, given a downloaded audiobook', () => {
  const BOOK = '0b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'
  const COVER = `${ORIGIN}/account/books/${BOOK}/cover?v=abcdef12`

  /** A page load, which `new Request` can't make, as the browser hands the worker one. */
  function navigation(path: string) {
    const request = new Request(`${ORIGIN}${path}`)
    Object.defineProperty(request, 'mode', { value: 'navigate' })
    return request
  }

  beforeEach(async () => {
    network.mockRejectedValue(new TypeError('Failed to fetch'))
    /** The worker looks these up by path, as the fake cache keeps a path: under its own stand-in origin. */
    await (await storage.open('folio-app-aaaaaaaaaaaa')).put('/_shell.html', new Response('the app shell'))
    await (await storage.open(OFFLINE_CACHE)).put('/offline.html', new Response('the offline page'))
  })

  it('opens the audiobook’s page in the app shell when its copy is kept', async () => {
    await (await storage.open('folio-audio-v1')).put(`/offline-audio/${BOOK}.json`, Response.json({}))
    expect(await (await dispatch(navigation(`/account/books/${BOOK}`)))?.text()).toBe('the app shell')
    expect(await (await dispatch(navigation(`/account/books/${BOOK}/`)))?.text()).toBe('the app shell')
  })

  it('shows the offline page for an audiobook with no copy kept', async () => {
    await (await storage.open('folio-audio-v1')).put(COVER, new Response('png'))
    expect(await (await dispatch(navigation(`/account/books/${BOOK}`)))?.text()).toBe('the offline page')
  })

  it('answers the cover from the audio cache when the network is down', async () => {
    await (await storage.open('folio-audio-v1')).put(COVER, new Response('png'))
    expect(await (await dispatch(new Request(COVER)))?.text()).toBe('png')
  })

  it('leaves a range request for the audio to the network, since the player plays the file on the device', async () => {
    const request = new Request(`${ORIGIN}/account/books/${BOOK}/audio/1`, { headers: { range: 'bytes=0-' } })
    expect(await dispatch(request)).toBeNull()
  })
})

describe('the service worker, on activate', () => {
  it('drops the offline page an older worker kept, the one with the ring logo, and keeps the other caches', async () => {
    await (await storage.open('folio-offline-v2')).put('/offline.html', new Response('the ring page'))
    await (await storage.open(OFFLINE_CACHE)).put('/offline.html', new Response('the Folded F page'))
    await storage.open('folio-books-v1')
    const work: Promise<unknown>[] = []
    loadListeners().activate({ waitUntil: (promise) => work.push(promise) })
    await Promise.all(work)
    expect(await storage.has('folio-offline-v2')).toBe(false)
    expect((await storage.api.keys()).sort()).toEqual([OFFLINE_CACHE, 'folio-books-v1'].sort())
    expect(await (await (await storage.open(OFFLINE_CACHE)).match('/offline.html'))?.text()).toBe('the Folded F page')
  })
})
