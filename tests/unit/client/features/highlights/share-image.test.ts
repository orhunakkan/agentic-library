import type { MessageDescriptor } from '@lingui/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  browserShareDeps,
  downloadFile,
  highlightImageHref,
  IMAGE_FAILED,
  IMAGE_LIMITED,
  IMAGE_SAVED,
  type ShareImageDeps,
  shareHighlightImage,
} from '~/client/features/highlights/share-image'
import type { ShareNavigator } from '~/client/lib/share-file'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')

const ID = '6f1c0000-0000-4000-8000-000000000001'
const HIGHLIGHT = { id: ID, title: 'Pride and Prejudice' }
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

const card = (status = 200, disposition = 'inline; filename="pride-and-prejudice-quote.png"') =>
  vi.fn(
    async (_url: string) =>
      new Response(PNG, { status, headers: { 'content-type': 'image/png', 'content-disposition': disposition } }),
  )

function device(canShare: boolean, share: ShareNavigator['share'] = vi.fn(async () => {})) {
  return { canShare: vi.fn((_data: ShareData) => canShare), share }
}

function deps(over: Partial<ShareImageDeps> = {}) {
  return {
    fetch: card(),
    navigator: device(true),
    download: vi.fn((_file: File) => {}),
    toast: vi.fn((_message: MessageDescriptor) => {}),
    ...over,
  } satisfies ShareImageDeps
}

const failing = (name: string) =>
  vi.fn(async () => {
    throw new DOMException('No', name)
  })

describe('highlightImageHref', () => {
  it('names the card’s address, and its download', () => {
    expect(highlightImageHref(ID)).toBe(`/account/highlights/image/${ID}`)
    expect(highlightImageHref(ID, { download: true })).toBe(`/account/highlights/image/${ID}?download=1`)
  })
})

describe('shareHighlightImage', () => {
  it('fetches the card and opens the share sheet with it as a named PNG, titled for the book, saying nothing more', async () => {
    const given = deps()
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.fetch).toHaveBeenCalledExactlyOnceWith(`/account/highlights/image/${ID}`)
    const [data] = vi.mocked(given.navigator.share).mock.calls[0] ?? []
    expect(data?.title).toBe('Pride and Prejudice')
    const [file] = data?.files ?? []
    expect([file?.name, file?.type, file?.size]).toEqual(['pride-and-prejudice-quote.png', 'image/png', PNG.length])
    expect(given.download).not.toHaveBeenCalled()
    expect(given.toast).not.toHaveBeenCalled()
  })

  it('does nothing when the reader closes the share sheet', async () => {
    const given = deps({ navigator: device(true, failing('AbortError')) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.download).not.toHaveBeenCalled()
    expect(given.toast).not.toHaveBeenCalled()
  })

  it('downloads the image, and says so, where the device can’t share files', async () => {
    const given = deps({ navigator: device(false) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.navigator.share).not.toHaveBeenCalled()
    expect(vi.mocked(given.download).mock.calls[0]?.[0].name).toBe('pride-and-prejudice-quote.png')
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_SAVED)
  })

  it('downloads it where the browser has no share sheet at all', async () => {
    const given = deps({ navigator: undefined })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.download).toHaveBeenCalledOnce()
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_SAVED)
  })

  it('downloads it when the browser refuses the share because the tap is too long past', async () => {
    const given = deps({ navigator: device(true, failing('NotAllowedError')) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.download).toHaveBeenCalledOnce()
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_SAVED)
  })

  it('names the file "quote.png" when the answer names none', async () => {
    const given = deps({ fetch: card(200, 'inline'), navigator: device(false) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(vi.mocked(given.download).mock.calls[0]?.[0].name).toBe('quote.png')
  })

  it('asks the reader to wait when they have made a lot of images', async () => {
    const given = deps({ fetch: card(429) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_LIMITED)
    expect(english._(IMAGE_LIMITED)).toBe('You’ve made a lot of images. Try again in a few minutes.')
    expect(given.navigator.share).not.toHaveBeenCalled()
    expect(given.download).not.toHaveBeenCalled()
  })

  it('fails, sharing nothing, when the session has ended and the fetch is sent to the sign-in page', async () => {
    const signIn = Object.defineProperty(
      new Response('<!doctype html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } }),
      'redirected',
      { value: true },
    )
    const given = deps({ fetch: vi.fn(async () => signIn) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_FAILED)
    expect(given.navigator.share).not.toHaveBeenCalled()
    expect(given.download).not.toHaveBeenCalled()
  })

  it('fails on an answer that isn’t a PNG', async () => {
    const page = new Response('<p>Not found</p>', { headers: { 'content-type': 'text/html' } })
    const given = deps({ fetch: vi.fn(async () => page), navigator: device(false) })
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_FAILED)
    expect(given.download).not.toHaveBeenCalled()
  })

  it.each([
    ['the server refuses it', { fetch: card(500) }],
    ['the fetch fails', { fetch: vi.fn(async () => Promise.reject(new TypeError('offline'))) }],
    ['the share fails', { navigator: device(true, failing('DataError')) }],
  ])('says it couldn’t make the image when %s', async (_case, over) => {
    const given = deps(over)
    await shareHighlightImage(HIGHLIGHT, given)
    expect(given.toast).toHaveBeenCalledExactlyOnceWith(IMAGE_FAILED)
    expect(english._(IMAGE_FAILED)).toBe('Couldn’t make the image. Try again.')
    expect(given.download).not.toHaveBeenCalled()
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

describe('browserShareDeps', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses the browser’s fetch, navigator and a link download, with the page’s toast in its language', async () => {
    const fetched = vi.fn(async (_url: string) => new Response(PNG))
    vi.stubGlobal('fetch', fetched)
    const toast = vi.fn()
    const given = browserShareDeps(toast, (message) => english._(message))
    await given.fetch('/card')
    expect(fetched).toHaveBeenCalledWith('/card')
    expect(given.navigator).toBe(globalThis.navigator)
    expect(given.download).toBe(downloadFile)
    given.toast(IMAGE_SAVED)
    expect(toast).toHaveBeenCalledWith('Image saved')
  })

  it('has no navigator where there is none', () => {
    vi.stubGlobal('navigator', undefined)
    expect(browserShareDeps(vi.fn(), vi.fn()).navigator).toBeUndefined()
  })
})
