import { PAGE_WIDTH } from '~/shared/notes/page'
import { type Camera, clampCamera, panBy, zoomAround } from './camera'

/** Where the page's frame is on the screen, in CSS pixels. */
export interface FrameRect {
  left: number
  top: number
  width: number
  height: number
}

/** A screen point as fractions of the frame's width and height, from 0 to 1. */
export function frameAnchor(frame: FrameRect, clientX: number, clientY: number): [number, number] {
  const fraction = (value: number) => Math.min(1, Math.max(0, value))
  return [fraction((clientX - frame.left) / frame.width), fraction((clientY - frame.top) / frame.height)]
}

/** The parts of a wheel event that move the camera. */
export interface WheelInput {
  deltaX: number
  deltaY: number
  /** 0 for pixels, 1 for lines and 2 for pages, as `WheelEvent.DOM_DELTA_*` count them. */
  deltaMode: number
  ctrlKey: boolean
  metaKey: boolean
  clientX: number
  clientY: number
}

/** The CSS pixels one line of a wheel scrolls, where a browser counts in lines, as Firefox can. */
const LINE_PIXELS = 16

/**
 * What a wheel does to a page's camera: the camera it moves to, with the event to be cancelled, or null to leave the
 * event to the browser.
 *
 * - With Ctrl or ⌘ held, it zooms by e^(−deltaY / 300) around the pointer. Chrome, Edge and Firefox send a trackpad
 *   pinch this way. It always answers a camera, even at a limit, so the browser never zooms the document.
 * - Without them, while zoomed in, it pans by its deltas. At an edge, where the camera can't move, it answers null so
 *   the column scrolls on, and at 100% it answers null.
 */
export function wheelCamera(camera: Camera, wheel: WheelInput, frame: FrameRect): Camera | null {
  const perDelta = wheel.deltaMode === 1 ? LINE_PIXELS : wheel.deltaMode === 2 ? frame.height : 1
  const deltaX = wheel.deltaX * perDelta
  const deltaY = wheel.deltaY * perDelta
  if (wheel.ctrlKey || wheel.metaKey) {
    return zoomAround(camera, Math.exp(-deltaY / 300), frameAnchor(frame, wheel.clientX, wheel.clientY))
  }
  if (camera.zoom <= 1) return null
  const unitsPerPixel = PAGE_WIDTH / (frame.width * camera.zoom)
  const next = panBy(camera, deltaX * unitsPerPixel, deltaY * unitsPerPixel)
  const from = clampCamera(camera)
  return next.x === from.x && next.y === from.y ? null : next
}

/** A Safari gesture event's scale since the gesture began, and the point it is around. */
export interface Gesture {
  scale: number
  clientX: number
  clientY: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * Safari's `gesturechange` as a gesture, or null when it isn't one. The DOM's types leave out `GestureEvent`, so its
 * fields are read from `unknown`.
 */
export function gestureOf(event: unknown): Gesture | null {
  if (!isRecord(event)) return null
  const { scale, clientX, clientY } = event
  if (typeof scale !== 'number' || typeof clientX !== 'number' || typeof clientY !== 'number') return null
  if (!Number.isFinite(scale) || scale <= 0) return null
  return { scale, clientX, clientY }
}
