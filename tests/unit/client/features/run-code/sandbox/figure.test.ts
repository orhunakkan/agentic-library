import { describe, expect, it } from 'vitest'
import { isFigurePng, MAX_FIGURE_BYTES, MAX_FIGURE_PIXELS } from '~/client/features/run-code/sandbox/figure'
import { pngHeader } from '../../../../../support/client/png'

const text = (content: string) => new TextEncoder().encode(content)

describe('isFigurePng', () => {
  it('takes a PNG from 1 to 4,000 pixels each way', () => {
    expect(MAX_FIGURE_PIXELS).toBe(4_000)
    for (const [width, height] of [
      [1, 1],
      [1280, 960],
      [4_000, 4_000],
    ] as const)
      expect([width, height, isFigurePng(pngHeader(width, height))]).toEqual([width, height, true])
    for (const [width, height] of [
      [0, 10],
      [10, 0],
      [4_001, 10],
      [10, 4_001],
      [30_000, 30_000],
      [0xffffffff, 10],
    ] as const)
      expect([width, height, isFigurePng(pngHeader(width, height))]).toEqual([width, height, false])
  })

  it('refuses any other kind of file, and a PNG cut off inside its header', () => {
    const jpeg = pngHeader(10, 10)
    jpeg.set([0xff, 0xd8, 0xff, 0xe0])
    const notIhdrFirst = pngHeader(10, 10)
    notIhdrFirst.set(text('IDAT'), 12)
    const wrongLength = pngHeader(10, 10)
    wrongLength[11] = 12
    for (const bytes of [
      new Uint8Array(),
      jpeg,
      notIhdrFirst,
      wrongLength,
      pngHeader(10, 10).slice(0, 32),
      text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
    ])
      expect(isFigurePng(bytes)).toBe(false)
  })

  it('refuses too many bytes', () => {
    expect(isFigurePng(pngHeader(10, 10, MAX_FIGURE_BYTES))).toBe(true)
    expect(isFigurePng(pngHeader(10, 10, MAX_FIGURE_BYTES + 1))).toBe(false)
  })

  it('refuses a view that doesn’t fill its buffer, which would keep the rest of it in memory', () => {
    const png = pngHeader(10, 10)
    const roomy = new Uint8Array(1_000)
    roomy.set(png)
    expect(isFigurePng(roomy.subarray(0, png.length))).toBe(false)
    const growing = new Uint8Array(new ArrayBuffer(png.length, { maxByteLength: 1_000 }))
    growing.set(png)
    expect(isFigurePng(growing)).toBe(false)
  })

  it('refuses anything but a Uint8Array over its own memory', () => {
    const png = pngHeader(10, 10)
    const shared = new Uint8Array(new SharedArrayBuffer(png.length))
    shared.set(png)
    for (const value of [null, undefined, 'data:image/png;base64,AAAA', [...png], png.buffer, shared, { ...png }])
      expect(isFigurePng(value)).toBe(false)
  })
})
