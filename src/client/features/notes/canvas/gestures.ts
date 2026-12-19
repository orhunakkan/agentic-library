import { type Camera, type CameraSpace, clampCamera, NOTE_PAGE, panBy, zoomAround } from './camera'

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

/** CSS pixels represented by one wheel delta unit for `deltaMode` (0 = pixels, 1 = lines, 2 = pages). */
function wheelUnitPixels(deltaMode: number, frameHeight: number): number {
  if (deltaMode === 1) return LINE_PIXELS
  if (deltaMode === 2) return frameHeight
  return 1
}

/**
 * What a wheel does to a camera over a space, a note page unless another is given: the camera it moves to, with the
 * event to be cancelled, or null to leave the event to the browser.
 *
 * - With Ctrl or ⌘ held, it zooms by e^(−deltaY / 300) around the pointer. Chrome, Edge and Firefox send a trackpad
 *   pinch this way. It always answers a camera, even at a limit, so the browser never zooms the document.
 * - Without them, while zoomed in, it pans by its deltas. At an edge, where the camera can't move, it answers null so
 *   the column scrolls on, and at 100% it answers null.
 */
export function wheelCamera(
  camera: Camera,
  wheel: WheelInput,
  frame: FrameRect,
  space: CameraSpace = NOTE_PAGE,
): Camera | null {
  const perDelta = wheelUnitPixels(wheel.deltaMode, frame.height)
  const deltaX = wheel.deltaX * perDelta
  const deltaY = wheel.deltaY * perDelta
  if (wheel.ctrlKey || wheel.metaKey) {
    return zoomAround(camera, Math.exp(-deltaY / 300), frameAnchor(frame, wheel.clientX, wheel.clientY), space)
  }
  if (camera.zoom <= 1) return null
  const unitsPerPixel = space.width / (frame.width * camera.zoom)
  const next = panBy(camera, deltaX * unitsPerPixel, deltaY * unitsPerPixel, space)
  const from = clampCamera(camera, space)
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

/** A touch as the pinch reads it. Safari adds `touchType`, `'stylus'` for an Apple Pencil, which the DOM's types leave out. */
export interface TouchPoint {
  identifier: number
  clientX: number
  clientY: number
}

/** The fingers among `touches`: every touch but a stylus. Chrome on Android sends no `touchType`, so those count. */
export const fingersOf = <T extends TouchPoint>(touches: ArrayLike<T>): T[] =>
  Array.from(touches).filter((touch) => !('touchType' in touch && touch.touchType === 'stylus'))

type ScreenPair = readonly [Pick<TouchPoint, 'clientX' | 'clientY'>, Pick<TouchPoint, 'clientX' | 'clientY'>]

const midpoint = ([a, b]: ScreenPair) => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2] as const
const spread = ([a, b]: ScreenPair) => Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)

/**
 * The camera two fingers move a space to, a note page unless another is given: from `start`, where they were `from`,
 * to where they are now, `to`. The zoom follows the distance between them, and the space's point under their midpoint
 * at the start stays under their midpoint.
 */
export function pinchCamera(
  start: Camera,
  from: ScreenPair,
  to: ScreenPair,
  frame: FrameRect,
  space: CameraSpace = NOTE_PAGE,
): Camera {
  const before = spread(from)
  const zoom = clampCamera(
    { ...start, zoom: before === 0 ? start.zoom : (start.zoom * spread(to)) / before },
    space,
  ).zoom
  const [fromX, fromY] = midpoint(from)
  const [toX, toY] = midpoint(to)
  const startUnits = space.width / (frame.width * start.zoom)
  const units = space.width / (frame.width * zoom)
  const pointX = start.x + (fromX - frame.left) * startUnits
  const pointY = start.y + (fromY - frame.top) * startUnits
  return clampCamera({ zoom, x: pointX - (toX - frame.left) * units, y: pointY - (toY - frame.top) * units }, space)
}

/**
 * The CSS transform, from the top left, that shows a canvas drawn at camera `shown` as it would be drawn at `next`, on
 * a frame `frameWidth` CSS pixels wide: how a pinch is shown while it moves, without drawing the page again.
 */
export function previewTransform(
  shown: Camera,
  next: Camera,
  frameWidth: number,
  space: CameraSpace = NOTE_PAGE,
): string {
  if (shown.zoom === next.zoom && shown.x === next.x && shown.y === next.y) return ''
  const pixelsPerUnit = (frameWidth * next.zoom) / space.width
  const moveX = (shown.x - next.x) * pixelsPerUnit
  const moveY = (shown.y - next.y) * pixelsPerUnit
  return `translate(${moveX}px, ${moveY}px) scale(${next.zoom / shown.zoom})`
}
