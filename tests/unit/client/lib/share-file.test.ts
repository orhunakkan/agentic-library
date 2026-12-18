import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canShareEpub,
  canShareImage,
  downloadFile,
  fetchFile,
  openShareSheet,
  type ShareNavigator,
  shareImage,
} from '~/client/lib/share-file'

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const EPUB = new Uint8Array([80, 75, 3, 4])
const EPUB_TYPE = 'application/epub+zip'

const loader = (status = 200) =>
  vi.fn(async (_url: string) => new Response(PNG, { status, headers: { 'content-type': 'image/png' } }))

function device(canShare: boolean, share: ShareNavigator['share'] = vi.fn(async () => {})) {
  return { canShare: vi.fn((_data: ShareData) => canShare), share }
}

const failing = (name: string) =>
  vi.fn(async () => {
    throw new DOMException('No', name)
  })

/** An answer the browser followed from a redirect, as fetch gives one when the session has ended. */
const signInPage = () =>
  Object.defineProperty(
    new Response('<!doctype html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } }),
    'redirected',
    { value: true },
  )

const epubAnswer = (headers: Record<string, string> = {}, status = 200) =>
  new Response(EPUB, { status, headers: { 'content-type': EPUB_TYPE, ...headers } })

describe('fetchFile', () => {
  it('gives the answer as a file of the asked type, named as the server named it', async () => {
    const load = vi.fn(async (_url: string) =>
      epubAnswer({ 'content-disposition': 'attachment; filename="pride-and-prejudice.epub"' }),
    )
    const result = await fetchFile('/account/books/1/epub', EPUB_TYPE, 'book.epub', load)
    expect(load).toHaveBeenCalledExactlyOnceWith('/account/books/1/epub')
    if (!result.ok) throw new Error(`expected a file, got ${result.problem}`)
    expect([result.file.name, result.file.type, result.file.size]).toEqual([
      'pride-and-prejudice.epub',
      EPUB_TYPE,
      EPUB.length,
    ])
  })

  it('names the file as the caller says when the server names none', async () => {
    const result = await fetchFile('/epub', EPUB_TYPE, 'book.epub', async () => epubAnswer({}))
    expect(result.ok && result.file.name).toBe('book.epub')
  })

  it('compares the type up to any parameters', async () => {
    const load = async () => epubAnswer({ 'content-type': `${EPUB_TYPE}; charset=binary` })
    expect((await fetchFile('/epub', EPUB_TYPE, 'book.epub', load)).ok).toBe(true)
  })

  it('says a spent hourly limit is limited', async () => {
    const load = async () => new Response('Too many', { status: 429, headers: { 'content-type': 'text/plain' } })
    expect(await fetchFile('/epub', EPUB_TYPE, 'book.epub', load)).toEqual({ ok: false, problem: 'limited' })
  })

  it('says an answer sent on to the sign-in page is signed out', async () => {
    expect(await fetchFile('/epub', EPUB_TYPE, 'book.epub', async () => signInPage())).toEqual({
      ok: false,
      problem: 'signed-out',
    })
  })

  it.each([
    ['another status', async () => epubAnswer({}, 404)],
    ['another type', async () => new Response('<p>Hi</p>', { headers: { 'content-type': 'text/html' } })],
    ['no type', async () => new Response(EPUB)],
    [
      'a network error',
      async (): Promise<Response> => {
        throw new TypeError('Failed to fetch')
      },
    ],
  ])('fails on %s', async (_case, load) => {
    expect(await fetchFile('/epub', EPUB_TYPE, 'book.epub', load)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('openShareSheet', () => {
  const file = new File([EPUB], 'book.epub', { type: EPUB_TYPE })

  it('shares the file alone, or with a title when given one', async () => {
    const nav = device(true)
    expect(await openShareSheet(file, nav)).toBe('shared')
    expect(vi.mocked(nav.share).mock.calls[0]?.[0]).toEqual({ files: [file] })
    await openShareSheet(file, nav, 'Pride and Prejudice')
    expect(vi.mocked(nav.share).mock.calls[1]?.[0]).toEqual({ files: [file], title: 'Pride and Prejudice' })
  })

  it('calls share before it gives back its promise, while the tap is still fresh', () => {
    const nav = device(true)
    const pending = openShareSheet(file, nav)
    expect(nav.share).toHaveBeenCalledOnce()
    return pending
  })

  it.each([
    ['AbortError', 'cancelled'],
    ['NotAllowedError', 'refused'],
    ['DataError', 'failed'],
  ])('reads %s as %s', async (name, result) => {
    expect(await openShareSheet(file, device(true, failing(name)))).toBe(result)
  })

  it('fails on an error that isn’t a DOMException', async () => {
    const nav = device(
      true,
      vi.fn(async () => {
        throw new TypeError('No')
      }),
    )
    expect(await openShareSheet(file, nav)).toBe('failed')
  })

  it('fails when share throws before it gives a promise', async () => {
    const nav = device(
      true,
      vi.fn((_data: ShareData): Promise<void> => {
        throw new DOMException('No', 'NotAllowedError')
      }),
    )
    expect(await openShareSheet(file, nav)).toBe('refused')
  })
})

describe('shareImage', () => {
  it('fetches the image and shares it as a named PNG file, with the title', async () => {
    const nav = device(true)
    const load = loader()
    expect(await shareImage('/account/stats/year/2026/image', 'folio-2026.png', 'My 2026 in reading', nav, load)).toBe(
      'shared',
    )
    expect(load).toHaveBeenCalledWith('/account/stats/year/2026/image')
    const [data] = vi.mocked(nav.share).mock.calls[0] ?? []
    expect(data?.title).toBe('My 2026 in reading')
    const [file] = data?.files ?? []
    expect([file?.name, file?.type, file?.size]).toEqual(['folio-2026.png', 'image/png', PNG.length])
  })

  it('names the file as its caller says, whatever the server names it', async () => {
    const nav = device(true)
    const load = async () =>
      new Response(PNG, { headers: { 'content-type': 'image/png', 'content-disposition': 'inline; filename="x.png"' } })
    await shareImage('/image', 'folio-2026.png', 'title', nav, load)
    expect(vi.mocked(nav.share).mock.calls[0]?.[0]?.files?.[0]?.name).toBe('folio-2026.png')
  })

  it('refuses, without sharing, when the device can’t share the file', async () => {
    const nav = device(false)
    expect(await shareImage('/image', 'folio-2026.png', 'My 2026 in reading', nav, loader())).toBe('unsupported')
    expect(nav.share).not.toHaveBeenCalled()
  })

  it('reads a cancelled share sheet as cancelled', async () => {
    const nav = device(true, failing('AbortError'))
    expect(await shareImage('/image', 'folio-2026.png', 'title', nav, loader())).toBe('cancelled')
  })

  it('fails on any other error, or an image that doesn’t load', async () => {
    const refused = device(true, failing('NotAllowedError'))
    expect(await shareImage('/image', 'folio-2026.png', 'title', refused, loader())).toBe('failed')
    expect(await shareImage('/image', 'folio-2026.png', 'title', device(true), loader(404))).toBe('failed')
    expect(await shareImage('/image', 'folio-2026.png', 'title', device(true), loader(429))).toBe('failed')
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await shareImage('/image', 'folio-2026.png', 'title', device(true), offline)).toBe('failed')
  })

  it('fails when canShare throws, as it did before fetchFile', async () => {
    const nav = {
      canShare: vi.fn((_data: ShareData): boolean => {
        throw new TypeError('No')
      }),
      share: vi.fn(async () => {}),
    }
    expect(await shareImage('/image', 'folio-2026.png', 'title', nav, loader())).toBe('failed')
  })

  it('fails, sharing nothing, when the session has ended and the fetch is sent to the sign-in page', async () => {
    const nav = device(true)
    expect(await shareImage('/image', 'folio-2026.png', 'title', nav, async () => signInPage())).toBe('failed')
    expect(nav.share).not.toHaveBeenCalled()
  })
})

describe('canShareImage', () => {
  it('asks the device about a PNG file, and says no when it has no canShare', () => {
    const nav = device(true)
    expect(canShareImage('folio-2026.png', nav)).toBe(true)
    const [file] = vi.mocked(nav.canShare).mock.calls[0]?.[0]?.files ?? []
    expect([file?.name, file?.type]).toEqual(['folio-2026.png', 'image/png'])
    expect(canShareImage('folio-2026.png', device(false))).toBe(false)
    expect(canShareImage('folio-2026.png', { share: vi.fn() })).toBe(false)
    expect(canShareImage('folio-2026.png', undefined)).toBe(false)
  })
})

describe('canShareEpub', () => {
  it('says yes with WebKit’s shape, asking about an empty book.epub of the EPUB type', () => {
    const nav = device(true)
    expect(canShareEpub(nav)).toBe(true)
    const [file] = vi.mocked(nav.canShare).mock.calls[0]?.[0]?.files ?? []
    expect([file?.name, file?.type, file?.size]).toEqual(['book.epub', EPUB_TYPE, 0])
  })

  it('says no where canShare is missing, says no, or throws', () => {
    expect(canShareEpub({ share: vi.fn() })).toBe(false)
    expect(canShareEpub(device(false))).toBe(false)
    const throwing = {
      share: vi.fn(),
      canShare: vi.fn((_data: ShareData): boolean => {
        throw new TypeError('No')
      }),
    }
    expect(canShareEpub(throwing)).toBe(false)
    expect(canShareEpub(undefined)).toBe(false)
  })

  it('says no in Chromium, whose canShare says yes to a file its share refuses', () => {
    const chromium = { ...device(true), userAgentData: { brands: [], mobile: true } }
    expect(canShareEpub(chromium)).toBe(false)
  })
})

describe('downloadFile', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('downloads the file through a temporary link, and lets go of its address afterwards', () => {
    vi.useFakeTimers()
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
    const body = { append: vi.fn() }
    const createElement = vi.fn((_tag: string) => link)
    vi.stubGlobal('document', { createElement, body })
    const revoke = vi.fn()
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:card'), revokeObjectURL: revoke })

    downloadFile(new File([PNG], 'pride-and-prejudice-quote.png', { type: 'image/png' }))

    expect(createElement).toHaveBeenCalledWith('a')
    expect([link.href, link.download]).toEqual(['blob:card', 'pride-and-prejudice-quote.png'])
    expect(body.append).toHaveBeenCalledWith(link)
    expect(link.click).toHaveBeenCalledOnce()
    expect(link.remove).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:card')
  })
})
