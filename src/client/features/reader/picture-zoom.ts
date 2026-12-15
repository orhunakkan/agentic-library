import {
  type Camera,
  type CameraSpace,
  clampCamera,
  FIT,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  ZOOM_STEP,
  zoomAround,
} from '~/client/features/notes/canvas/camera'

/** A width and height in pixels. */
export interface Size {
  w: number
  h: number
}

/**
 * A picture's space: the camera's units are the fitted picture's CSS pixels. `actualZoom` is the zoom at which it
 * shows at its file's own pixels, 1 for a picture that already fits.
 */
export interface PictureSpace extends CameraSpace {
  actualZoom: number
}

/** The zoom a click goes to on a picture whose actual size is no bigger than its fitted size. */
const SMALL_PICTURE_ZOOM = 2

/**
 * The size a picture of `natural` pixels is shown at to fit `available` CSS pixels: scaled down to fit, never up, as
 * `max-w-full object-contain` shows it. A natural size of 0 on either side (an SVG with no size of its own) counts as
 * `available`. It is at least a pixel each way, so the camera always has a frame to divide by.
 */
export function fitSize(natural: Size, available: Size): Size {
  const room = { w: Math.max(1, available.w), h: Math.max(1, available.h) }
  const own = natural.w > 0 && natural.h > 0 ? natural : room
  const scale = Math.min(1, room.w / own.w, room.h / own.h)
  return { w: Math.max(1, own.w * scale), h: Math.max(1, own.h * scale) }
}

/**
 * The space for a picture shown `fit` CSS pixels wide and tall, whose file is `natural` pixels. It zooms to 400%, or
 * to its actual size when that is more.
 */
export function pictureSpace(fit: Size, natural: Size): PictureSpace {
  const actualZoom = natural.w > 0 ? Math.max(1, natural.w / fit.w) : 1
  return { width: fit.w, height: fit.h, maxZoom: Math.max(MAX_ZOOM, actualZoom), actualZoom }
}

/**
 * Where a click or tap at `anchor`, a point of the frame as fractions from 0 to 1, goes: fit when zoomed in, otherwise
 * the picture's actual size around the point, or 200% when that's no bigger.
 */
export function clickCamera(camera: Camera, anchor: readonly [number, number], space: PictureSpace): Camera {
  if (camera.zoom > MIN_ZOOM) return FIT
  const zoom = space.actualZoom > MIN_ZOOM ? space.actualZoom : SMALL_PICTURE_ZOOM
  return zoomAround(camera, zoom / camera.zoom, anchor, space)
}

/** The part of the frame an arrow key pans. */
const ARROW_STEP = 0.1

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/**
 * The camera a key moves to, or null for a key the viewer leaves alone. `+` and `=` zoom in a step around the centre,
 * `-` zooms out, and `0` fits; they act even at a limit. The arrows pan a tenth of the frame while zoomed in, and are
 * left alone at 100% or at an edge.
 */
export function keyCamera(key: string, camera: Camera, space: CameraSpace): Camera | null {
  if (key === '+' || key === '=') return zoomAround(camera, ZOOM_STEP, [0.5, 0.5], space)
  if (key === '-') return zoomAround(camera, 1 / ZOOM_STEP, [0.5, 0.5], space)
  if (key === '0') return FIT
  const arrow = ARROWS[key]
  if (!arrow || camera.zoom <= MIN_ZOOM) return null
  const [across, down] = arrow
  const step = (extent: number) => (extent / camera.zoom) * ARROW_STEP
  const next = panBy(camera, across * step(space.width), down * step(space.height), space)
  const from = clampCamera(camera, space)
  return next.x === from.x && next.y === from.y ? null : next
}

/**
 * The image's style: its size at this zoom, and the shift that puts the camera's view in the frame. The browser lays
 * the picture out at its zoomed size, so it stays sharp, where a CSS `scale` would blur an SVG and stretch the small
 * decoded image.
 */
export function pictureStyle(camera: Camera, space: CameraSpace): { width: string; height: string; transform: string } {
  const { zoom, x, y } = camera
  return {
    width: `${space.width * zoom}px`,
    height: `${space.height * zoom}px`,
    transform: `translate(${-x * zoom}px, ${-y * zoom}px)`,
  }
}
