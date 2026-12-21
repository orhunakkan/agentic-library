import { describe, expect, it } from 'vitest'
import {
  addPoint,
  isDrawingPointer,
  isStylusTouch,
  MOUSE_PRESSURE,
  toPagePoint,
} from '~/client/features/notes/canvas/input'
import type { Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'

const pointer = (pointerType: string, button = 0, isPrimary = true) => ({ pointerType, button, isPrimary })

describe('isDrawingPointer', () => {
  it('lets a pen or a mouse draw, and never a touch', () => {
    expect(isDrawingPointer(pointer('pen'))).toBe(true)
    expect(isDrawingPointer(pointer('mouse'))).toBe(true)
    expect(isDrawingPointer(pointer('touch'))).toBe(false)
    expect(isDrawingPointer(pointer(''))).toBe(false)
  })

  it("doesn't draw with a mouse's other buttons, or a second pointer", () => {
    expect(isDrawingPointer(pointer('mouse', 2))).toBe(false)
    expect(isDrawingPointer(pointer('pen', 5))).toBe(false)
    expect(isDrawingPointer(pointer('pen', 0, false))).toBe(false)
  })

  it('lets the first finger down draw where fingers may, and no finger after it', () => {
    expect(isDrawingPointer(pointer('touch'), true)).toBe(true)
    expect(isDrawingPointer(pointer('touch', 0, false), true)).toBe(false)
    expect(isDrawingPointer(pointer('pen'), true)).toBe(true)
    expect(isDrawingPointer(pointer(''), true)).toBe(false)
  })
})

describe('isStylusTouch', () => {
  it('finds a stylus among the touches that changed, and not a finger', () => {
    expect(isStylusTouch({ changedTouches: [{ touchType: 'stylus' }] })).toBe(true)
    expect(isStylusTouch({ changedTouches: [{ touchType: 'direct' }, { touchType: 'stylus' }] })).toBe(true)
    expect(isStylusTouch({ changedTouches: [{ touchType: 'direct' }] })).toBe(false)
    expect(isStylusTouch({ changedTouches: [{}] })).toBe(false)
    expect(isStylusTouch({ changedTouches: [] })).toBe(false)
  })

  it('takes a touch with no type for a stylus’s while a pen is down, and a finger’s own type before that', () => {
    expect(isStylusTouch({ changedTouches: [{}] }, true)).toBe(true)
    expect(isStylusTouch({ changedTouches: [{ touchType: 'direct' }] }, true)).toBe(false)
  })
})

describe('toPagePoint', () => {
  /** A pen at a screen point, pressed halfway. */
  const pen = (clientX: number, clientY: number) => ({ clientX, clientY, pressure: 0.5, pointerType: 'pen' })

  it('turns a screen point into page units exactly, at any page scale', () => {
    for (const width of [420, 840, 1050, 2100]) {
      const box = { left: 30, top: 200, width }
      const scale = width / PAGE_WIDTH
      expect(toPagePoint(pen(30, 200), box)).toEqual([0, 0, 50])
      expect(toPagePoint(pen(30 + 1000 * scale, 200 + 1500 * scale), box)).toEqual([1000, 1500, 50])
      expect(toPagePoint(pen(30 + PAGE_WIDTH * scale, 200 + PAGE_HEIGHT * scale), box)).toEqual([
        PAGE_WIDTH,
        PAGE_HEIGHT,
        50,
      ])
    }
  })

  it('keeps a point inside the part of the page shown, and gives a finger middling pressure', () => {
    const box = { left: 0, top: 0, width: 1050, shownHeight: 700 }
    expect(toPagePoint(pen(10, 349), box)).toEqual([20, 698, 50])
    expect(toPagePoint(pen(10, 600), box)).toEqual([20, 700, 50])
    expect(toPagePoint({ ...pen(10, 20), pointerType: 'touch', pressure: 1 }, box)).toEqual([20, 40, MOUSE_PRESSURE])
  })

  it('rounds to whole page units and keeps a point that strays off the page on its edge', () => {
    const box = { left: 0, top: 0, width: 1050 }
    expect(toPagePoint(pen(10.3, 20.2), box)).toEqual([21, 40, 50])
    expect(toPagePoint(pen(-40, 5000), box)).toEqual([0, PAGE_HEIGHT, 50])
  })

  it('turns a screen point into the page units the camera shows there', () => {
    const box = { left: 30, top: 200, width: 1050 }
    const camera = { zoom: 2, x: 1050, y: 0 }
    /** At 200% on a page 1,050 pixels wide, a pixel is one page unit. */
    expect(toPagePoint(pen(30, 200), box, camera)).toEqual([1050, 0, 50])
    expect(toPagePoint(pen(30 + 525, 200 + 700), box, camera)).toEqual([1575, 700, 50])
    expect(toPagePoint(pen(30 + 100.4, 200 + 10.6), box, { zoom: 4, x: 300, y: 2000 })).toEqual([350, 2005, 50])
  })

  it('keeps a point the camera puts off the page on its edge', () => {
    const box = { left: 0, top: 0, width: 1050 }
    expect(toPagePoint(pen(1100, 1500), box, { zoom: 2, x: 1050, y: 1485 })).toEqual([PAGE_WIDTH, PAGE_HEIGHT, 50])
    expect(toPagePoint(pen(-50, -50), box, { zoom: 2, x: 0, y: 0 })).toEqual([0, 0, 50])
    /** Off the frame but still on the page, a point keeps its place: a stroke may run out of the view. */
    expect(toPagePoint(pen(-50, 0), box, { zoom: 2, x: 1050, y: 0 })).toEqual([1000, 0, 50])
  })

  it("keeps a pen's pressure from 0 to 100, and gives a mouse a constant one", () => {
    const box = { left: 0, top: 0, width: PAGE_WIDTH }
    const at = (pressure: number, pointerType: string) =>
      toPagePoint({ clientX: 5, clientY: 5, pressure, pointerType }, box)[2]
    expect(at(0.123, 'pen')).toBe(12)
    expect(at(1, 'pen')).toBe(100)
    expect(at(0, 'pen')).toBe(0)
    expect(at(1.4, 'pen')).toBe(100)
    expect(at(0.5, 'mouse')).toBe(MOUSE_PRESSURE)
    expect(at(0, 'mouse')).toBe(MOUSE_PRESSURE)
  })
})

describe('addPoint', () => {
  const live = (points: number[]): Stroke => ({ tool: 'pen', color: 'blue', width: 'fine', points })

  it('adds a point to the stroke being drawn', () => {
    const stroke = live([1, 2, 3])
    expect(addPoint(stroke, [4, 5, 6])).toEqual({ live: live([1, 2, 3, 4, 5, 6]), ended: null })
  })

  it('skips a point at the same place as the last one', () => {
    const stroke = live([1, 2, 3])
    expect(addPoint(stroke, [1, 2, 40]).live.points).toEqual([1, 2, 3])
  })

  it('ends a stroke at 2,000 points and starts the next one with the new point, in the same ink', () => {
    const full = live(Array.from({ length: MAX_POINTS_PER_STROKE }, (_, i) => [i, 0, 50]).flat())
    const { live: next, ended } = addPoint(full, [9, 9, 9])
    expect(ended).toBe(full)
    expect(next).toEqual(live([9, 9, 9]))
  })
})
