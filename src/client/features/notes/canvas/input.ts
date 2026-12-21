import type { Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE, MAX_PRESSURE } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { type Camera, FIT } from './camera'

/** A mouse or a finger has no real pressure, so every one of its points is drawn at middling pressure. */
export const MOUSE_PRESSURE = 50

/** The parts of a pointer event that decide whether it draws. */
export interface PointerKind {
  pointerType: string
  button: number
  isPrimary: boolean
}

/**
 * Whether a pointer draws: a pen or a mouse, with its main button, and only the first pointer down. A touch draws only
 * where `fingers` may, which is all the palm rejection there is: a palm is a touch.
 */
export const isDrawingPointer = ({ pointerType, button, isPrimary }: PointerKind, fingers = false): boolean =>
  (pointerType === 'pen' || pointerType === 'mouse' || (fingers && pointerType === 'touch')) &&
  button === 0 &&
  isPrimary

/**
 * Whether a touch event comes from a stylus, whose default (scrolling) is cancelled so the Pencil draws instead. Safari
 * gives each touch a `touchType`, `'stylus'` for an Apple Pencil and `'direct'` for a finger, which the DOM's types
 * leave out. Chrome gives none, so there `penDown` decides: whether a pen's pointerdown came and it hasn't lifted.
 */
export function isStylusTouch(event: { changedTouches: ArrayLike<object> }, penDown = false): boolean {
  return Array.from(event.changedTouches).some((touch) =>
    'touchType' in touch ? touch.touchType === 'stylus' : penDown,
  )
}

/** Where the page is on the screen. Its scale follows from its width, as the page's shape is fixed. */
export interface PageBox {
  left: number
  top: number
  width: number
  /** How much of the page shows from its top, in page units, for one cropped: the whole page without it. */
  shownHeight?: number
}

export interface ScreenPoint {
  clientX: number
  clientY: number
  pressure: number
  pointerType: string
}

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))

/**
 * A screen point as a stroke stores it: whole page units on the page, and a pressure from 0 to 100. `box` is the frame
 * on the screen, which no point lies outside, and `camera` the part of the page it shows.
 */
export function toPagePoint(point: ScreenPoint, box: PageBox, camera: Camera = FIT): [number, number, number] {
  const unitsPerPixel = PAGE_WIDTH / (box.width * camera.zoom)
  const x = clamp(Math.round(camera.x + (point.clientX - box.left) * unitsPerPixel), PAGE_WIDTH)
  const y = clamp(Math.round(camera.y + (point.clientY - box.top) * unitsPerPixel), box.shownHeight ?? PAGE_HEIGHT)
  const pressure =
    point.pointerType === 'pen' ? clamp(Math.round(point.pressure * MAX_PRESSURE), MAX_PRESSURE) : MOUSE_PRESSURE
  return [x, y, pressure]
}

/**
 * Adds a point to the stroke being drawn, in place. A point where the last one already is adds nothing. A stroke that
 * already has 2,000 points ends there, and the new point starts the next stroke in the same ink.
 */
export function addPoint(
  live: Stroke,
  point: readonly [number, number, number],
): { live: Stroke; ended: Stroke | null } {
  const { points } = live
  const length = points.length
  if (points[length - 3] === point[0] && points[length - 2] === point[1]) return { live, ended: null }
  if (length / 3 >= MAX_POINTS_PER_STROKE) return { live: { ...live, points: [...point] }, ended: live }
  points.push(...point)
  return { live, ended: null }
}
