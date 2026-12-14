import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { Box } from './bounds'

/**
 * Which part of a space the frame shows: a note page, unless another space is given. At `zoom` 1 the space fits the
 * frame. `x` and `y` are the space's units at the frame's top left. The frame has the space's shape, so it shows
 * width / zoom by height / zoom units.
 */
export interface Camera {
  zoom: number
  x: number
  y: number
}

export const FIT: Camera = { zoom: 1, x: 0, y: 0 }
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
/** How much one press of Zoom in or Zoom out changes the zoom. */
export const ZOOM_STEP = 1.25

/** What a camera moves over: its size in its own units, with the frame in the same shape, and its deepest zoom. */
export interface CameraSpace {
  width: number
  height: number
  maxZoom: number
}
export const NOTE_PAGE: CameraSpace = { width: PAGE_WIDTH, height: PAGE_HEIGHT, maxZoom: MAX_ZOOM }

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The camera with its zoom from 100% to the space's deepest, and its view on the space. */
export function clampCamera({ zoom, x, y }: Camera, space: CameraSpace = NOTE_PAGE): Camera {
  const clamped = within(zoom, MIN_ZOOM, space.maxZoom)
  return {
    zoom: clamped,
    x: within(x, 0, space.width - space.width / clamped),
    y: within(y, 0, space.height - space.height / clamped),
  }
}

/**
 * Zooms by `factor` around `anchor`, a point of the frame as fractions of its width and height from 0 to 1: the
 * space's point under the anchor stays under it, unless the view would leave the space.
 */
export function zoomAround(
  camera: Camera,
  factor: number,
  [across, down]: readonly [number, number],
  space: CameraSpace = NOTE_PAGE,
): Camera {
  const { width, height } = space
  const zoom = within(camera.zoom * factor, MIN_ZOOM, space.maxZoom)
  const anchorX = camera.x + (across * width) / camera.zoom
  const anchorY = camera.y + (down * height) / camera.zoom
  return clampCamera({ zoom, x: anchorX - (across * width) / zoom, y: anchorY - (down * height) / zoom }, space)
}

/** Moves the view by `dx` and `dy` of the space's units, as far as its edges. */
export const panBy = (camera: Camera, dx: number, dy: number, space: CameraSpace = NOTE_PAGE): Camera =>
  clampCamera({ zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy }, space)

/** The part of the space in view, in its units. */
export function visibleBox(camera: Camera, space: CameraSpace = NOTE_PAGE): Box {
  const { zoom, x, y } = clampCamera(camera, space)
  return { minX: x, minY: y, maxX: x + space.width / zoom, maxY: y + space.height / zoom }
}
