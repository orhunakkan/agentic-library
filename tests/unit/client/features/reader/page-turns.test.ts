import { describe, expect, it } from 'vitest'
import { type ScreenBand, screenStep } from '~/client/features/reader/page-turns'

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
