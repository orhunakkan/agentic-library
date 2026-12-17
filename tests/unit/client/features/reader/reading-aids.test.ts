import { describe, expect, it } from 'vitest'
import {
  AUTO_SCROLL_KEY,
  autoScrollPace,
  rulerBand,
  scrollSpeed,
  stepPace,
} from '~/client/features/reader/reading-aids'
import { MAX_WPM, MIN_WPM } from '~/client/features/reader/reading-speed'

const VIEW = { top: 60, bottom: 740 }

describe('rulerBand', () => {
  it('is 1.6 lines tall, centred on the place asked for', () => {
    expect(rulerBand(400, 30, VIEW)).toEqual({ top: 376, bottom: 424 })
  })

  it('stays inside the free band at its top and its bottom', () => {
    expect(rulerBand(0, 30, VIEW)).toEqual({ top: 60, bottom: 108 })
    expect(rulerBand(70, 30, VIEW)).toEqual({ top: 60, bottom: 108 })
    expect(rulerBand(900, 30, VIEW)).toEqual({ top: 692, bottom: 740 })
  })

  it('fills a free band shorter than itself', () => {
    expect(rulerBand(80, 30, { top: 60, bottom: 90 })).toEqual({ top: 60, bottom: 90 })
  })

  it('stands within the window’s width beside vertical lines', () => {
    const across = { top: 0, bottom: 1280 }
    expect(rulerBand(640, 30, across)).toEqual({ top: 616, bottom: 664 })
    expect(rulerBand(1279, 30, across)).toEqual({ top: 1232, bottom: 1280 })
  })
})

describe('autoScrollPace', () => {
  it('is kept under its own key', () => {
    expect(AUTO_SCROLL_KEY).toBe('auto-scroll-wpm')
  })

  it('starts from the pace saved last', () => {
    expect(autoScrollPace('310', 250)).toBe(310)
  })

  it('starts from the learnt pace, to the nearest 10, when none is saved or the saved one is unreadable', () => {
    expect(autoScrollPace(null, 247.4)).toBe(250)
    expect(autoScrollPace('fast', 247.4)).toBe(250)
    expect(autoScrollPace('', 247.4)).toBe(250)
    expect(autoScrollPace('-40', 247.4)).toBe(250)
  })

  it('starts at 220 when there is neither', () => {
    expect(autoScrollPace(null, null)).toBe(220)
  })

  it('keeps within the reading speed’s limits', () => {
    expect(autoScrollPace('20', null)).toBe(MIN_WPM)
    expect(autoScrollPace('5000', null)).toBe(MAX_WPM)
    expect(autoScrollPace(null, 4000)).toBe(MAX_WPM)
    expect(autoScrollPace(null, 12)).toBe(MIN_WPM)
  })
})

describe('stepPace', () => {
  it('goes 10% faster or slower, rounded to 10', () => {
    expect(stepPace(240, 1)).toBe(260)
    expect(stepPace(240, -1)).toBe(220)
    expect(stepPace(300, 1)).toBe(330)
  })

  it('stops at the limits', () => {
    expect(stepPace(MIN_WPM, -1)).toBe(MIN_WPM)
    expect(stepPace(MAX_WPM, 1)).toBe(MAX_WPM)
    expect(stepPace(950, 1)).toBe(MAX_WPM)
  })
})

describe('scrollSpeed', () => {
  it('moves through a page in the time its words take at the pace', () => {
    /** 300 words at 300 a minute take a minute, so 1200px pass at 20px a second. */
    expect(scrollSpeed(300, 300, 1200)).toBe(20)
    expect(scrollSpeed(600, 300, 1200)).toBe(40)
  })

  it('moves through a page of few words, or none, as if it held a word every 20px', () => {
    expect(scrollSpeed(300, 0, 1200)).toBe(scrollSpeed(300, 60, 1200))
    expect(scrollSpeed(300, 10, 1200)).toBe((300 / 60) * 20)
    expect(scrollSpeed(300, 0, 0)).toBe(0)
  })
})
