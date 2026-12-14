import { describe, expect, it } from 'vitest'
import {
  type CameraSpace,
  clampCamera,
  FIT,
  MAX_ZOOM,
  MIN_ZOOM,
  NOTE_PAGE,
  panBy,
  visibleBox,
  ZOOM_STEP,
  zoomAround,
} from '~/client/features/notes/canvas/camera'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'

/** The page point shown at a point of the frame given as fractions from 0 to 1. */
const pagePointAt = (
  camera: { zoom: number; x: number; y: number },
  [across, down]: [number, number],
): [number, number] => [camera.x + (across * PAGE_WIDTH) / camera.zoom, camera.y + (down * PAGE_HEIGHT) / camera.zoom]

describe('the camera', () => {
  it('fits the whole page at first, and zooms from 100% to 400% in steps of a quarter', () => {
    expect(FIT).toEqual({ zoom: 1, x: 0, y: 0 })
    expect([MIN_ZOOM, MAX_ZOOM, ZOOM_STEP]).toEqual([1, 4, 1.25])
  })
})

describe('clampCamera', () => {
  it('keeps the zoom between 100% and 400%', () => {
    expect(clampCamera({ zoom: 0.5, x: 0, y: 0 })).toEqual(FIT)
    expect(clampCamera({ zoom: 9, x: 0, y: 0 }).zoom).toBe(MAX_ZOOM)
  })

  it('keeps the view on the page at every edge', () => {
    const zoom = 2
    expect(clampCamera({ zoom, x: -10, y: -10 })).toEqual({ zoom, x: 0, y: 0 })
    expect(clampCamera({ zoom, x: 5000, y: 5000 })).toEqual({ zoom, x: PAGE_WIDTH / 2, y: PAGE_HEIGHT / 2 })
    expect(clampCamera({ zoom, x: 300, y: 400 })).toEqual({ zoom, x: 300, y: 400 })
  })

  it('brings a moved view back to the top left when it fits the page', () => {
    expect(clampCamera({ zoom: 1, x: 300, y: 400 })).toEqual(FIT)
  })
})

describe('zoomAround', () => {
  it('keeps the page point under the anchor where it was', () => {
    const before = { zoom: 1.5, x: 200, y: 300 }
    const anchor: [number, number] = [0.3, 0.6]
    const after = zoomAround(before, 2, anchor)
    expect(after.zoom).toBe(3)
    const [x, y] = pagePointAt(after, anchor)
    const [wasX, wasY] = pagePointAt(before, anchor)
    expect(x).toBeCloseTo(wasX, 9)
    expect(y).toBeCloseTo(wasY, 9)
  })

  it('zooms into the centre of the page around the middle of the frame', () => {
    expect(zoomAround(FIT, 2, [0.5, 0.5])).toEqual({ zoom: 2, x: PAGE_WIDTH / 4, y: PAGE_HEIGHT / 4 })
  })

  it('stops at 400%, still holding the anchor, and comes back to the whole page at 100%', () => {
    const near = { zoom: 3.5, x: 600, y: 800 }
    const anchor: [number, number] = [0.25, 0.75]
    const after = zoomAround(near, 2, anchor)
    expect(after.zoom).toBe(MAX_ZOOM)
    expect(pagePointAt(after, anchor)[0]).toBeCloseTo(pagePointAt(near, anchor)[0], 9)
    expect(zoomAround(near, 0.01, anchor)).toEqual(FIT)
  })

  it('keeps the view on the page when the anchor is near an edge', () => {
    const after = zoomAround({ zoom: 2, x: 0, y: 0 }, 0.75, [0, 0])
    expect(after).toEqual({ zoom: 1.5, x: 0, y: 0 })
    const atCorner = zoomAround({ zoom: 4, x: PAGE_WIDTH * 0.75, y: PAGE_HEIGHT * 0.75 }, 0.5, [0.5, 0.5])
    expect(atCorner.x).toBe(PAGE_WIDTH / 2)
    expect(atCorner.y).toBe(PAGE_HEIGHT / 2)
  })
})

describe('panBy', () => {
  it('moves the view by page units', () => {
    expect(panBy({ zoom: 2, x: 100, y: 100 }, 50, -30)).toEqual({ zoom: 2, x: 150, y: 70 })
  })

  it('stops at the edges of the page', () => {
    expect(panBy({ zoom: 2, x: 100, y: 100 }, -500, 9000)).toEqual({ zoom: 2, x: 0, y: PAGE_HEIGHT / 2 })
    expect(panBy(FIT, 40, 40)).toEqual(FIT)
  })
})

describe('visibleBox', () => {
  it('is the whole page at 100%', () => {
    expect(visibleBox(FIT)).toEqual({ minX: 0, minY: 0, maxX: PAGE_WIDTH, maxY: PAGE_HEIGHT })
  })

  it('is the part of the page in view when zoomed in', () => {
    expect(visibleBox({ zoom: 4, x: 1000, y: 2000 })).toEqual({
      minX: 1000,
      minY: 2000,
      maxX: 1000 + PAGE_WIDTH / 4,
      maxY: 2000 + PAGE_HEIGHT / 4,
    })
  })
})

describe('a camera over another space', () => {
  /** A picture 400 by 300 units that zooms to 600%. */
  const SPACE: CameraSpace = { width: 400, height: 300, maxZoom: 6 }
  const pointAt = (
    camera: { zoom: number; x: number; y: number },
    [across, down]: [number, number],
  ): [number, number] => [
    camera.x + (across * SPACE.width) / camera.zoom,
    camera.y + (down * SPACE.height) / camera.zoom,
  ]

  it('is the note page unless another is given', () => {
    expect(NOTE_PAGE).toEqual({ width: PAGE_WIDTH, height: PAGE_HEIGHT, maxZoom: MAX_ZOOM })
  })

  it('clamps at each edge of the space and at its own deepest zoom', () => {
    expect(clampCamera({ zoom: 2, x: -10, y: -10 }, SPACE)).toEqual({ zoom: 2, x: 0, y: 0 })
    expect(clampCamera({ zoom: 2, x: 5000, y: 5000 }, SPACE)).toEqual({ zoom: 2, x: 200, y: 150 })
    expect(clampCamera({ zoom: 9, x: 1000, y: 1000 }, SPACE)).toEqual({ zoom: 6, x: 400 - 400 / 6, y: 250 })
    expect(clampCamera({ zoom: 5, x: 0, y: 0 }, SPACE).zoom).toBe(5)
  })

  it('zooms around an anchor past the note page’s 400%, keeping the point under it', () => {
    const before = { zoom: 1.5, x: 20, y: 30 }
    const anchor: [number, number] = [0.3, 0.6]
    const after = zoomAround(before, 3, anchor, SPACE)
    expect(after.zoom).toBe(4.5)
    expect(pointAt(after, anchor)[0]).toBeCloseTo(pointAt(before, anchor)[0], 9)
    expect(pointAt(after, anchor)[1]).toBeCloseTo(pointAt(before, anchor)[1], 9)
    expect(zoomAround(before, 10, anchor, SPACE).zoom).toBe(6)
  })

  it('pans as far as the space’s edges', () => {
    expect(panBy({ zoom: 2, x: 100, y: 100 }, 500, -500, SPACE)).toEqual({ zoom: 2, x: 200, y: 0 })
  })

  it('shows the part of the space in view', () => {
    expect(visibleBox({ zoom: 4, x: 100, y: 50 }, SPACE)).toEqual({ minX: 100, minY: 50, maxX: 200, maxY: 125 })
  })
})
