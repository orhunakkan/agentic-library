import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { featureGraphic, opaquePng, storeIcon } from '../../../../scripts/android/store-graphics.ts'

/** A PNG's size and colour type: 2 is RGB, with no alpha, and 6 RGB with alpha. */
function header(png: Uint8Array) {
  const bytes = Buffer.from(png)
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), depth: bytes[24], colour: bytes[25] }
}

describe('the store’s graphics', () => {
  it('has an icon as Play takes it: 512 pixels square, 32-bit, at most 1 MB', () => {
    const icon = storeIcon()
    expect(header(icon)).toEqual({ width: 512, height: 512, depth: 8, colour: 6 })
    expect(icon.length).toBeLessThanOrEqual(1024 * 1024)
  })

  it('has a feature graphic of 1024 by 500 without alpha, which differs with its tagline', () => {
    const english = featureGraphic('A quiet place to read and listen.')
    expect(header(english)).toEqual({ width: 1024, height: 500, depth: 8, colour: 2 })
    expect(Buffer.from(english).equals(Buffer.from(featureGraphic('Another tagline.')))).toBe(false)
  })

  it('keeps every pixel’s colour when it drops the alpha', () => {
    const png = Buffer.from(
      opaquePng(Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]), 2, 2),
    )
    const start = png.indexOf('IDAT')
    const data = png.subarray(start + 4, start + 4 + png.readUInt32BE(start - 4))
    /** Each row starts with its filter, 0 for none. */
    expect([...inflateSync(data)]).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 7, 8, 9, 10, 11, 12])
  })
})
