import { describe, expect, it } from 'vitest'
import { MEASURE_VALUES } from '~/client/features/reader/prefs'
import {
  inFlow,
  type SpreadRoom,
  spreadAt,
  spreadColumn,
  spreadCount,
  spreadScroll,
  spreadStep,
  startOffset,
  VERTICAL_MIN_HEIGHT,
  verticalScreen,
} from '~/client/features/reader/spread'

/** A reading area tall enough for a spread, so only the width and the type decide. */
const room = (areaWidth: number, fontSize: number, measure: number): SpreadRoom => ({
  areaWidth,
  freeHeight: 800,
  fontSize,
  measure,
})

const { narrow, normal, wide } = MEASURE_VALUES

describe('spreadColumn', () => {
  it('gives each column the full measure on a 1920 px area, at 19 px and at 27 px with a normal or wide measure', () => {
    for (const measure of [narrow, normal, wide]) expect(spreadColumn(room(1920, 19, measure))).toBe(measure)
    expect(spreadColumn(room(1920, 27, normal))).toBe(normal)
    expect(spreadColumn(room(1920, 27, wide))).toBe(wide)
  })

  it('turns the narrow measure off at 27 px, as 560 px holds under 24 characters’ worth (648 px)', () => {
    expect(spreadColumn(room(1920, 27, narrow))).toBeNull()
  })

  it('narrows the columns to the room on a 1366 px area: half of what the padding and gap leave', () => {
    expect(spreadColumn(room(1366, 19, narrow))).toBe(560)
    expect(spreadColumn(room(1366, 19, normal))).toBe(603)
    expect(spreadColumn(room(1366, 19, wide))).toBe(603)
  })

  it('turns every measure off at 27 px on a 1366 px area', () => {
    for (const measure of [narrow, normal, wide]) expect(spreadColumn(room(1366, 27, measure))).toBeNull()
  })

  it('gives 560 px columns on a 1280 px area at 19 px, and none at 27 px', () => {
    for (const measure of [narrow, normal, wide]) {
      expect(spreadColumn(room(1280, 19, measure))).toBe(560)
      expect(spreadColumn(room(1280, 27, measure))).toBeNull()
    }
  })

  it('rounds the column down to a whole pixel, so spreads sit a whole number of pixels apart', () => {
    expect(spreadColumn(room(1367, 19, wide))).toBe(603)
  })

  it('needs a free height of 480 px or more', () => {
    expect(spreadColumn({ areaWidth: 1920, freeHeight: 479, fontSize: 19, measure: normal })).toBeNull()
    expect(spreadColumn({ areaWidth: 1920, freeHeight: 480, fontSize: 19, measure: normal })).toBe(normal)
  })
})

describe('spreadStep', () => {
  it('shows the next spread while there is one', () => {
    expect(spreadStep('next', { index: 0, count: 3 })).toEqual({ kind: 'show', index: 1 })
    expect(spreadStep('next', { index: 1, count: 3 })).toEqual({ kind: 'show', index: 2 })
  })

  it('turns forward from the last spread', () => {
    expect(spreadStep('next', { index: 2, count: 3 })).toEqual({ kind: 'turn' })
  })

  it('shows the spread before while there is one, and turns back from the first', () => {
    expect(spreadStep('prev', { index: 2, count: 3 })).toEqual({ kind: 'show', index: 1 })
    expect(spreadStep('prev', { index: 0, count: 3 })).toEqual({ kind: 'turn' })
  })

  it('turns either way on a page that is a single spread', () => {
    expect(spreadStep('next', { index: 0, count: 1 })).toEqual({ kind: 'turn' })
    expect(spreadStep('prev', { index: 0, count: 1 })).toEqual({ kind: 'turn' })
  })
})

/** Two 600 px columns and a 64 px gap make a 1264 px flow, and the next spread starts a gap further on. */
const FLOW = 600 * 2 + 64
const PITCH = FLOW + 64

describe('spreadCount', () => {
  it('counts one spread for a flow no wider than the area', () => {
    expect(spreadCount(FLOW, PITCH)).toBe(1)
  })

  it('counts whole spreads', () => {
    expect(spreadCount(PITCH + FLOW, PITCH)).toBe(2)
    expect(spreadCount(2 * PITCH + FLOW, PITCH)).toBe(3)
  })

  it('counts a last spread holding a single column', () => {
    expect(spreadCount(PITCH + 600, PITCH)).toBe(2)
  })

  it('counts at least one spread for an empty flow', () => {
    expect(spreadCount(0, PITCH)).toBe(1)
  })
})

describe('spreadAt', () => {
  it('finds the spread holding a point from the flow’s start edge', () => {
    expect(spreadAt(0, PITCH)).toBe(0)
    expect(spreadAt(PITCH - 1, PITCH)).toBe(0)
    expect(spreadAt(PITCH, PITCH)).toBe(1)
    expect(spreadAt(2 * PITCH + 700, PITCH)).toBe(2)
  })

  it('takes a point a little before the start as the first spread', () => {
    expect(spreadAt(-3, PITCH)).toBe(0)
  })
})

/** Two columns in a left-to-right or a right-to-left book, and the screens of a vertical page. */
const LTR = { axis: 'across', progression: 'ltr' } as const
const RTL = { axis: 'across', progression: 'rtl' } as const
const DOWN = { axis: 'down', progression: 'rtl' } as const

describe('spreadScroll', () => {
  it('counts rightward in a left-to-right book', () => {
    expect(spreadScroll(0, PITCH, LTR)).toBe(0)
    expect(spreadScroll(2, PITCH, LTR)).toBe(2 * PITCH)
  })

  it('counts leftward, as a negative scrollLeft, in a right-to-left book', () => {
    expect(spreadScroll(0, PITCH, RTL)).toBe(0)
    expect(spreadScroll(2, PITCH, RTL)).toBe(-2 * PITCH)
  })

  it('counts downward in vertical text, whose pages still turn right to left', () => {
    expect(spreadScroll(0, PITCH, DOWN)).toBe(0)
    expect(spreadScroll(2, PITCH, DOWN)).toBe(2 * PITCH)
  })
})

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})
const SCREEN = box(100, 50, 600, 400)

describe('startOffset', () => {
  it('measures from the edge the flow starts at: its left, its right, or its top', () => {
    const word = box(160, 90, 40, 20)
    expect(startOffset(LTR, SCREEN, word)).toBe(60)
    expect(startOffset(RTL, SCREEN, word)).toBe(500)
    expect(startOffset(DOWN, SCREEN, word)).toBe(40)
  })

  it('is below zero for what came before the spread shown', () => {
    expect(startOffset(LTR, SCREEN, box(-500, 90, 40, 20))).toBeLessThan(0)
    expect(startOffset(RTL, SCREEN, box(900, 90, 40, 20))).toBeLessThan(0)
    expect(startOffset(DOWN, SCREEN, box(160, -300, 40, 20))).toBeLessThan(0)
  })
})

describe('inFlow', () => {
  it('holds for a box any of which shows along the way the spreads follow one another', () => {
    for (const way of [LTR, RTL]) {
      expect(inFlow(way, SCREEN, box(80, 900, 40, 20))).toBe(true)
      expect(inFlow(way, SCREEN, box(40, 90, 40, 20))).toBe(false)
      expect(inFlow(way, SCREEN, box(710, 90, 40, 20))).toBe(false)
    }
    expect(inFlow(DOWN, SCREEN, box(900, 440, 40, 20))).toBe(true)
    expect(inFlow(DOWN, SCREEN, box(160, 460, 40, 20))).toBe(false)
    expect(inFlow(DOWN, SCREEN, box(160, 20, 40, 20))).toBe(false)
  })
})

describe('verticalScreen', () => {
  it('is as wide as the sheet and as tall as the free height less the padding, in whole pixels', () => {
    expect(verticalScreen({ width: 350, room: 700.6 })).toEqual({ axis: 'down', column: 350, height: 620 })
  })

  it('is never shorter than 240 px, so a page always shows', () => {
    expect(VERTICAL_MIN_HEIGHT).toBe(240)
    expect(verticalScreen({ width: 350, room: 200 })).toEqual({ axis: 'down', column: 350, height: 240 })
  })
})
