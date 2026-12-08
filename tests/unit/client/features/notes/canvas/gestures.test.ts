import { describe, expect, it } from 'vitest'
import { FIT, MAX_ZOOM } from '~/client/features/notes/canvas/camera'
import { frameAnchor, gestureOf, wheelCamera } from '~/client/features/notes/canvas/gestures'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'

/** A frame 700 pixels wide, so at 100% three page units are one pixel. */
const FRAME = { left: 100, top: 50, width: 700, height: 990 }

const wheel = (deltaY: number, extra: Partial<Parameters<typeof wheelCamera>[1]> = {}) => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  clientX: FRAME.left + FRAME.width / 2,
  clientY: FRAME.top + FRAME.height / 2,
  ...extra,
})

describe('frameAnchor', () => {
  it('is a screen point as fractions of the frame, kept within it', () => {
    expect(frameAnchor(FRAME, 100 + 175, 50 + 990)).toEqual([0.25, 1])
    expect(frameAnchor(FRAME, 0, 5000)).toEqual([0, 1])
  })
})

describe('wheelCamera', () => {
  it('zooms with Ctrl or ⌘ held, around the pointer, by e to the power of -deltaY / 300', () => {
    const atQuarter = { clientX: 100 + 175, clientY: 50 + 247.5 }
    const zoomed = wheelCamera(FIT, wheel(-300 * Math.log(2), { ctrlKey: true, ...atQuarter }), FRAME)
    expect(zoomed?.zoom).toBeCloseTo(2, 9)
    expect(zoomed?.x).toBeCloseTo(PAGE_WIDTH / 8, 6)
    expect(zoomed?.y).toBeCloseTo(PAGE_HEIGHT / 8, 6)
    expect(wheelCamera(FIT, wheel(-300 * Math.log(2), { metaKey: true }), FRAME)?.zoom).toBeCloseTo(2, 9)
  })

  it('answers a camera for every Ctrl wheel, so the browser never zooms the document, even at a limit', () => {
    expect(wheelCamera(FIT, wheel(100, { ctrlKey: true }), FRAME)).toEqual(FIT)
    const most = { zoom: MAX_ZOOM, x: 0, y: 0 }
    expect(wheelCamera(most, wheel(-100, { ctrlKey: true }), FRAME)).toEqual(most)
  })

  it('leaves a plain wheel to the browser at 100%, so the column scrolls', () => {
    expect(wheelCamera(FIT, wheel(120), FRAME)).toBeNull()
  })

  it('pans a zoomed page by the wheel, turning pixels into page units', () => {
    const camera = { zoom: 2, x: 300, y: 300 }
    /** At 200% on a 700-pixel frame, a pixel is 1.5 page units. */
    expect(wheelCamera(camera, wheel(40, { deltaX: -20 }), FRAME)).toEqual({ zoom: 2, x: 270, y: 360 })
  })

  it('leaves the wheel to the browser at the edge, so the column scrolls on', () => {
    const atBottom = { zoom: 2, x: 0, y: PAGE_HEIGHT / 2 }
    expect(wheelCamera(atBottom, wheel(40), FRAME)).toBeNull()
    expect(wheelCamera(atBottom, wheel(-40), FRAME)).toEqual({ zoom: 2, x: 0, y: PAGE_HEIGHT / 2 - 60 })
  })

  it('reads a wheel counted in lines or pages as pixels', () => {
    const camera = { zoom: 2, x: 300, y: 300 }
    expect(wheelCamera(camera, wheel(3, { deltaMode: 1 }), FRAME)).toEqual({ zoom: 2, x: 300, y: 300 + 3 * 16 * 1.5 })
    expect(wheelCamera(camera, wheel(-0.25, { deltaMode: 2 }), FRAME)).toEqual({ zoom: 2, x: 300, y: 0 })
  })
})

describe('gestureOf', () => {
  it("reads Safari's gesture scale and place", () => {
    expect(gestureOf({ scale: 1.5, clientX: 10, clientY: 20 })).toEqual({ scale: 1.5, clientX: 10, clientY: 20 })
  })

  it("is null for anything that isn't one", () => {
    expect(gestureOf(null)).toBeNull()
    expect(gestureOf('gesture')).toBeNull()
    expect(gestureOf({ scale: '2', clientX: 10, clientY: 20 })).toBeNull()
    expect(gestureOf({ scale: 2, clientX: 10 })).toBeNull()
    expect(gestureOf({ scale: Number.NaN, clientX: 10, clientY: 20 })).toBeNull()
    expect(gestureOf({ scale: 0, clientX: 10, clientY: 20 })).toBeNull()
  })
})
