import { describe, expect, it, vi } from 'vitest'
import { canShareImage, type ShareNavigator, shareImage } from '~/client/lib/share-file'

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

const loader = (status = 200) => vi.fn(async (_url: string) => new Response(PNG, { status }))

function device(canShare: boolean, share: ShareNavigator['share'] = vi.fn(async () => {})) {
  return { canShare: vi.fn((_data: ShareData) => canShare), share }
}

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

  it('refuses, without sharing, when the device can’t share the file', async () => {
    const nav = device(false)
    expect(await shareImage('/image', 'folio-2026.png', 'My 2026 in reading', nav, loader())).toBe('unsupported')
    expect(nav.share).not.toHaveBeenCalled()
  })

  it('reads a cancelled share sheet as cancelled', async () => {
    const nav = device(
      true,
      vi.fn(async () => {
        throw new DOMException('Share canceled', 'AbortError')
      }),
    )
    expect(await shareImage('/image', 'folio-2026.png', 'title', nav, loader())).toBe('cancelled')
  })

  it('fails on any other error, or an image that doesn’t load', async () => {
    const refused = device(
      true,
      vi.fn(async () => {
        throw new DOMException('Not allowed', 'NotAllowedError')
      }),
    )
    expect(await shareImage('/image', 'folio-2026.png', 'title', refused, loader())).toBe('failed')
    expect(await shareImage('/image', 'folio-2026.png', 'title', device(true), loader(404))).toBe('failed')
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await shareImage('/image', 'folio-2026.png', 'title', device(true), offline)).toBe('failed')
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
