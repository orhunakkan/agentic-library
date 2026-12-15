import { describe, expect, it } from 'vitest'
import { MEASURE_VALUES } from '~/client/features/reader/prefs'
import {
  type SpreadRoom,
  spreadAt,
  spreadColumn,
  spreadCount,
  spreadScrollLeft,
  spreadStep,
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

describe('spreadScrollLeft', () => {
  it('counts rightward in a left-to-right book', () => {
    expect(spreadScrollLeft(0, PITCH, 'ltr')).toBe(0)
    expect(spreadScrollLeft(2, PITCH, 'ltr')).toBe(2 * PITCH)
  })

  it('counts leftward, as a negative scrollLeft, in a right-to-left book', () => {
    expect(spreadScrollLeft(0, PITCH, 'rtl')).toBe(0)
    expect(spreadScrollLeft(2, PITCH, 'rtl')).toBe(-2 * PITCH)
  })
})
