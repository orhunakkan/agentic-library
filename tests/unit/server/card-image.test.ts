import { Resvg } from '@resvg/resvg-js'
import { describe, expect, it } from 'vitest'
import { CARD_FONTS, cardOptions, renderCardPng } from '~/server/card-image'

const LINE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120" viewBox="0 0 600 120"><rect width="600" height="120" fill="#ffffff"/><text x="20" y="80" fill="#000000" font-family="Literata" font-size="56">Folio reads</text></svg>`

/** How many pixels in the text's box are dark. */
function darkPixels(rendered: { pixels: Buffer; width: number }): number {
  /** Read once: each read of `pixels` copies the whole image. */
  const { pixels, width } = rendered
  let dark = 0
  for (let y = 30; y < 95; y++) {
    for (let x = 20; x < 360; x++) {
      if ((pixels[(y * width + x) * 4] ?? 255) < 100) dark++
    }
  }
  return dark
}

describe('the card renderer', () => {
  it('ships Literata Regular, Italic and SemiBold as TrueType files', () => {
    expect(CARD_FONTS.map((path) => path.split('/').at(-1))).toEqual([
      'Literata_400Regular.ttf',
      'Literata_400Regular_Italic.ttf',
      'Literata_600SemiBold.ttf',
    ])
  })

  it('draws Literata text from the shipped fonts, with no system font', () => {
    const rendered = new Resvg(LINE, cardOptions(600, { loadSystemFonts: false })).render()
    expect(darkPixels(rendered)).toBeGreaterThan(500)
  })

  it('draws no text with neither the shipped nor a system font, so the test above shows the shipped font at work', () => {
    const rendered = new Resvg(LINE, {
      fitTo: { mode: 'width', value: 600 },
      font: { loadSystemFonts: false },
    }).render()
    expect(darkPixels(rendered)).toBe(0)
  })

  it('answers a PNG of the width asked for', () => {
    const png = renderCardPng(LINE, 300)
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([300, 60])
  })
})
