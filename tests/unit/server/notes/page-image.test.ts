import { describe, expect, it } from 'vitest'
import { PAGE_IMAGE_HEIGHT, pageImage } from '~/server/notes/page-image'
import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** The width and height a PNG's IHDR chunk gives, which always comes first, right after the signature. */
function pngSize(png: Uint8Array): { width: number; height: number; chunk: string } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return {
    chunk: new TextDecoder().decode(png.subarray(12, 16)),
    width: view.getUint32(16),
    height: view.getUint32(20),
  }
}

const written: NotePage = {
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'bold', points: [200, 200, 50, 1800, 2600, 50] }],
}

describe('pageImage', () => {
  it('draws a page as a PNG 1,568 pixels tall, A4 wide', () => {
    const png = pageImage(written)
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE)
    expect(PAGE_IMAGE_HEIGHT).toBe(1568)
    expect(pngSize(png)).toEqual({ chunk: 'IHDR', width: 1109, height: 1568 })
  })

  it('draws an empty page', () => {
    const png = pageImage(EMPTY_PAGE)
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE)
    expect(pngSize(png)).toMatchObject({ width: 1109, height: 1568 })
  })

  it('leaves out a page’s ruling, so a model reads the ink alone', () => {
    const image = pageImage(written)
    for (const template of ['lined', 'dotted', 'cornell', 'blank'] as const) {
      expect(pageImage({ ...written, template })).toEqual(image)
    }
  })

  it('draws ink on a page, so an inked page differs from an empty one', () => {
    expect(pageImage(written).length).toBeGreaterThan(pageImage(EMPTY_PAGE).length)
  })
})
