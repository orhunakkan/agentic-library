import { describe, expect, it } from 'vitest'
import { type CameraSpace, FIT, MAX_ZOOM } from '~/client/features/notes/canvas/camera'
import {
  fingersOf,
  frameAnchor,
  gestureOf,
  pinchCamera,
  previewTransform,
  wheelCamera,
} from '~/client/features/notes/canvas/gestures'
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

describe('fingersOf', () => {
  it("counts every touch but a stylus's as a finger, including one with no touchType, as Chrome on Android sends", () => {
    const finger = { identifier: 1, clientX: 0, clientY: 0, touchType: 'direct' }
    const bare = { identifier: 2, clientX: 0, clientY: 0 }
    const pencil = { identifier: 3, clientX: 0, clientY: 0, touchType: 'stylus' }
    expect(fingersOf([finger, pencil, bare])).toEqual([finger, bare])
    expect(fingersOf([pencil])).toEqual([])
  })
})

describe('pinchCamera', () => {
  const frame = { left: 0, top: 0, width: 700, height: 990 }
  const at = (clientX: number, clientY: number) => ({ clientX, clientY })

  it('zooms by how far the fingers moved apart, around their midpoint', () => {
    const zoomed = pinchCamera(FIT, [at(300, 495), at(400, 495)], [at(250, 495), at(450, 495)], frame)
    expect(zoomed).toEqual({ zoom: 2, x: PAGE_WIDTH / 4, y: PAGE_HEIGHT / 4 })
  })

  it('pans as the midpoint moves, keeping the page point under the fingers under them', () => {
    const start = { zoom: 2, x: 525, y: 742.5 }
    /** Both fingers move 70 pixels left and 30 up: at 200% on a 700-pixel frame, a pixel is 1.5 page units. */
    const moved = pinchCamera(start, [at(300, 400), at(400, 400)], [at(230, 370), at(330, 370)], frame)
    expect(moved.zoom).toBe(2)
    expect(moved.x).toBeCloseTo(525 + 105, 9)
    expect(moved.y).toBeCloseTo(742.5 + 45, 9)
  })

  it('keeps the zoom within 100% and 400% and the view on the page', () => {
    expect(pinchCamera(FIT, [at(300, 495), at(400, 495)], [at(340, 495), at(360, 495)], frame)).toEqual(FIT)
    const most = pinchCamera(FIT, [at(340, 495), at(360, 495)], [at(0, 495), at(700, 495)], frame)
    expect(most.zoom).toBe(MAX_ZOOM)
    expect(pinchCamera(FIT, [at(300, 495), at(400, 495)], [at(600, 900), at(700, 900)], frame)).toEqual(FIT)
  })

  it("doesn't zoom when the fingers started at one spot", () => {
    const start = { zoom: 2, x: 100, y: 100 }
    expect(pinchCamera(start, [at(300, 400), at(300, 400)], [at(250, 400), at(350, 400)], frame)).toEqual(start)
  })
})

describe('previewTransform', () => {
  it('shows a canvas drawn at one camera as it would be at another, without drawing it again', () => {
    expect(previewTransform(FIT, { zoom: 2, x: 525, y: 742.5 }, 700)).toBe('translate(-350px, -495px) scale(2)')
    expect(previewTransform({ zoom: 2, x: 525, y: 742.5 }, { zoom: 2, x: 630, y: 742.5 }, 700)).toBe(
      'translate(-70px, 0px) scale(1)',
    )
  })

  it('is no transform at all when the cameras are the same', () => {
    expect(previewTransform({ zoom: 3, x: 10, y: 20 }, { zoom: 3, x: 10, y: 20 }, 700)).toBe('')
  })
})

describe('gestures over another space', () => {
  /** A picture 400 by 300 units that zooms to 600%, in a frame 800 by 600 pixels, so at 100% a pixel is half a unit. */
  const SPACE: CameraSpace = { width: 400, height: 300, maxZoom: 6 }
  const frame = { left: 0, top: 0, width: 800, height: 600 }
  const at = (clientX: number, clientY: number) => ({ clientX, clientY })

  it('pinches around the midpoint, keeping its point of the space under it, up to the space’s deepest zoom', () => {
    const zoomed = pinchCamera(FIT, [at(350, 300), at(450, 300)], [at(250, 300), at(550, 300)], frame, SPACE)
    expect(zoomed.zoom).toBe(3)
    /** The midpoint, (400, 300), showed the space's (200, 150), and at 300% a pixel is a sixth of a unit. */
    expect(zoomed.x).toBeCloseTo(200 - 400 / 6, 9)
    expect(zoomed.y).toBeCloseTo(150 - 300 / 6, 9)
    expect(pinchCamera(FIT, [at(350, 300), at(450, 300)], [at(0, 300), at(800, 300)], frame, SPACE).zoom).toBe(6)
  })

  it('pans by the wheel’s pixels over the zoom, in the space’s units', () => {
    const camera = { zoom: 2, x: 100, y: 50 }
    const pan = wheel(40, { deltaX: -20 })
    /** At 200% on an 800-pixel frame over 400 units, a pixel is a quarter of a unit. */
    expect(wheelCamera(camera, pan, frame, SPACE)).toEqual({ zoom: 2, x: 95, y: 60 })
    expect(wheelCamera(camera, wheel(-300 * Math.log(10), { ctrlKey: true }), frame, SPACE)?.zoom).toBe(6)
  })

  it('previews a camera in the space’s units', () => {
    expect(previewTransform(FIT, { zoom: 2, x: 100, y: 75 }, 800, SPACE)).toBe('translate(-400px, -300px) scale(2)')
  })
})
