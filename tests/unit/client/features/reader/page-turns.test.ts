import { describe, expect, it } from 'vitest'
import { type ScreenBand, screenStep, swipeDirection, tapZone, turnVariants } from '~/client/features/reader/page-turns'

/** A window whose free part runs from 64 px, under the site's bar, to 740 px, above the page bar: 676 px tall. */
const VIEW = { viewTop: 64, viewBottom: 740 }
const FREE = 676
/** One screen, less the tenth kept in view so the last lines read stay on screen. */
const SCREEN = FREE * 0.9

const band = (pageTop: number, pageBottom: number): ScreenBand => ({ pageTop, pageBottom, ...VIEW })

describe('screenStep forward', () => {
  it('scrolls down a screen, less a tenth, while the page goes on below the window', () => {
    expect(screenStep('next', band(64, 3000))).toEqual({ kind: 'scroll', by: SCREEN })
  })

  it('scrolls only as far as the page’s bottom, never past it', () => {
    expect(screenStep('next', band(-1000, 900))).toEqual({ kind: 'scroll', by: 160 })
  })

  it('turns once the page’s bottom is in view', () => {
    expect(screenStep('next', band(-1000, 700))).toEqual({ kind: 'turn' })
  })

  it('turns when the page’s bottom is within 8 px below the window', () => {
    expect(screenStep('next', band(-1000, 748))).toEqual({ kind: 'turn' })
    expect(screenStep('next', band(-1000, 749))).toEqual({ kind: 'scroll', by: 9 })
  })
})

describe('screenStep back', () => {
  it('scrolls up a screen, less a tenth, while the page goes on above the window', () => {
    expect(screenStep('prev', band(-2000, 900))).toEqual({ kind: 'scroll', by: -SCREEN })
  })

  it('scrolls only as far as the page’s top, never past it', () => {
    expect(screenStep('prev', band(-100, 900))).toEqual({ kind: 'scroll', by: -164 })
  })

  it('turns once the page’s top is in view', () => {
    expect(screenStep('prev', band(100, 900))).toEqual({ kind: 'turn' })
  })

  it('turns when the page’s top is within 8 px above the window', () => {
    expect(screenStep('prev', band(56, 900))).toEqual({ kind: 'turn' })
    expect(screenStep('prev', band(55, 900))).toEqual({ kind: 'scroll', by: -9 })
  })
})

describe('tapZone', () => {
  const WIDTH = 400

  it('steps back on the left 30% of the screen', () => {
    expect(tapZone(0, WIDTH, 'ltr')).toBe('prev')
    expect(tapZone(WIDTH * 0.29, WIDTH, 'ltr')).toBe('prev')
  })

  it('leaves the middle to words, footnotes and highlights', () => {
    expect(tapZone(WIDTH * 0.3, WIDTH, 'ltr')).toBeNull()
    expect(tapZone(WIDTH * 0.5, WIDTH, 'ltr')).toBeNull()
    expect(tapZone(WIDTH * 0.7, WIDTH, 'ltr')).toBeNull()
  })

  it('steps forward on the right 30% of the screen', () => {
    expect(tapZone(WIDTH * 0.71, WIDTH, 'ltr')).toBe('next')
    expect(tapZone(WIDTH, WIDTH, 'ltr')).toBe('next')
  })

  it('swaps the edges in a right-to-left book: forward on the left, back on the right', () => {
    expect(tapZone(0, WIDTH, 'rtl')).toBe('next')
    expect(tapZone(WIDTH * 0.29, WIDTH, 'rtl')).toBe('next')
    expect(tapZone(WIDTH * 0.5, WIDTH, 'rtl')).toBeNull()
    expect(tapZone(WIDTH * 0.71, WIDTH, 'rtl')).toBe('prev')
    expect(tapZone(WIDTH, WIDTH, 'rtl')).toBe('prev')
  })
})

describe('swipeDirection', () => {
  it('turns forward on a swipe to the left, and back on one to the right', () => {
    expect(swipeDirection(-80, 'ltr')).toBe('next')
    expect(swipeDirection(80, 'ltr')).toBe('prev')
  })

  it('reads a missing progression as left to right, as the keys and tap zones do', () => {
    const missing = undefined as unknown as 'ltr'
    expect(swipeDirection(-80, missing)).toBe('next')
    expect(tapZone(0, 400, missing)).toBe('prev')
  })

  it('turns forward on a swipe to the right in a right-to-left book', () => {
    expect(swipeDirection(80, 'rtl')).toBe('next')
    expect(swipeDirection(-80, 'rtl')).toBe('prev')
  })
})

describe('turnVariants', () => {
  const xOf = (value: unknown) => (value as { x: number }).x
  const rotateOf = (value: unknown) => (value as { rotateY: number }).rotateY

  it('brings the next page in from the right and sends the old one left in a left-to-right book', () => {
    const variants = turnVariants('ltr')
    expect(xOf(variants.enter('forward'))).toBeGreaterThan(0)
    expect(xOf(variants.exit('forward'))).toBeLessThan(0)
    expect(rotateOf(variants.exit('forward'))).toBeLessThan(0)
    expect(xOf(variants.enter('back'))).toBeLessThan(0)
  })

  it('mirrors every offset in a right-to-left book, so the next page comes in from the left', () => {
    const ltr = turnVariants('ltr')
    const rtl = turnVariants('rtl')
    for (const turn of ['forward', 'back'] as const) {
      expect(xOf(rtl.enter(turn))).toBe(-xOf(ltr.enter(turn)))
      expect(xOf(rtl.exit(turn))).toBe(-xOf(ltr.exit(turn)))
      expect(rotateOf(rtl.exit(turn))).toBe(-rotateOf(ltr.exit(turn)))
    }
  })

  it('fades a jump the same way in either direction', () => {
    expect(turnVariants('rtl').enter('fade')).toEqual(turnVariants('ltr').enter('fade'))
    expect(turnVariants('rtl').exit('fade')).toEqual(turnVariants('ltr').exit('fade'))
  })
})
