import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { Box } from './bounds'

/**
 * Which part of the page the frame shows. At `zoom` 1 the page fits the frame. `x` and `y` are the page units at the
 * frame's top left. The frame has the page's shape, so it shows PAGE_WIDTH / zoom by PAGE_HEIGHT / zoom units.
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

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The camera with its zoom from 100% to 400%, and its view on the page. */
export function clampCamera({ zoom, x, y }: Camera): Camera {
  const clamped = within(zoom, MIN_ZOOM, MAX_ZOOM)
  return {
    zoom: clamped,
    x: within(x, 0, PAGE_WIDTH - PAGE_WIDTH / clamped),
    y: within(y, 0, PAGE_HEIGHT - PAGE_HEIGHT / clamped),
  }
}

/**
 * Zooms by `factor` around `anchor`, a point of the frame as fractions of its width and height from 0 to 1: the page
 * point under the anchor stays under it, unless the view would leave the page.
 */
export function zoomAround(camera: Camera, factor: number, [across, down]: readonly [number, number]): Camera {
  const zoom = within(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM)
  const anchorX = camera.x + (across * PAGE_WIDTH) / camera.zoom
  const anchorY = camera.y + (down * PAGE_HEIGHT) / camera.zoom
  return clampCamera({ zoom, x: anchorX - (across * PAGE_WIDTH) / zoom, y: anchorY - (down * PAGE_HEIGHT) / zoom })
}

/** Moves the view by `dx` and `dy` page units, as far as the page's edges. */
export const panBy = (camera: Camera, dx: number, dy: number): Camera =>
  clampCamera({ zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy })

/** The part of the page in view, in page units. */
export function visibleBox(camera: Camera): Box {
  const { zoom, x, y } = clampCamera(camera)
  return { minX: x, minY: y, maxX: x + PAGE_WIDTH / zoom, maxY: y + PAGE_HEIGHT / zoom }
}
