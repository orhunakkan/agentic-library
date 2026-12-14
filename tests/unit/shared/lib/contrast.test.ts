import { describe, expect, it } from 'vitest'
import { blend, contrast, hexRgb, luminance } from '~/shared/lib/contrast'

describe('hexRgb', () => {
  it('reads the channels of a #rrggbb colour, in either case', () => {
    expect(hexRgb('#000000')).toEqual([0, 0, 0])
    expect(hexRgb('#ffffff')).toEqual([255, 255, 255])
    expect(hexRgb('#2a3450')).toEqual([42, 52, 80])
    expect(hexRgb('#FBF5E9')).toEqual([251, 245, 233])
  })
})

describe('luminance', () => {
  it('is 0 for black and 1 for white', () => {
    expect(luminance([0, 0, 0])).toBe(0)
    expect(luminance([255, 255, 255])).toBe(1)
  })

  it('weighs green above red above blue, as WCAG does', () => {
    expect(luminance([255, 0, 0])).toBeCloseTo(0.2126, 4)
    expect(luminance([0, 255, 0])).toBeCloseTo(0.7152, 4)
    expect(luminance([0, 0, 255])).toBeCloseTo(0.0722, 4)
  })

  it('treats the darkest channel values as linear', () => {
    expect(luminance([10, 10, 10])).toBeCloseTo(10 / 255 / 12.92, 6)
  })
})

describe('contrast', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBe(21)
    expect(contrast([42, 52, 80], [42, 52, 80])).toBe(1)
  })

  it('is the same whichever colour comes first', () => {
    expect(contrast([255, 255, 255], [118, 118, 118])).toBe(contrast([118, 118, 118], [255, 255, 255]))
  })

  it('puts #767676 on white just over 4.5:1, the AA line for text', () => {
    expect(contrast(hexRgb('#767676'), hexRgb('#ffffff'))).toBeCloseTo(4.54, 2)
  })
})

describe('blend', () => {
  it('paints the top colour at the given opacity over the bottom one', () => {
    expect(blend([255, 255, 255], [0, 0, 0], 0)).toEqual([0, 0, 0])
    expect(blend([255, 255, 255], [0, 0, 0], 1)).toEqual([255, 255, 255])
    expect(blend([200, 100, 0], [0, 100, 200], 0.25)).toEqual([50, 100, 150])
  })
})
