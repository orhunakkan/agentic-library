import { describe, expect, it } from 'vitest'
import { FIT } from '~/client/features/notes/canvas/camera'
import { clickCamera, fitSize, keyCamera, pictureSpace, pictureStyle } from '~/client/features/reader/picture-zoom'

/** A 2000 by 1500 picture fitted at 800 by 600: its actual size is 250%. */
const MAP = pictureSpace({ w: 800, h: 600 }, { w: 2000, h: 1500 })

describe('fitSize', () => {
  it('scales a large picture down to fit by its width or by its height, keeping its shape', () => {
    expect(fitSize({ w: 2000, h: 1000 }, { w: 800, h: 600 })).toEqual({ w: 800, h: 400 })
    expect(fitSize({ w: 1000, h: 2000 }, { w: 800, h: 600 })).toEqual({ w: 300, h: 600 })
  })

  it('keeps a small picture at its own size, never scaling it up', () => {
    expect(fitSize({ w: 40, h: 30 }, { w: 800, h: 600 })).toEqual({ w: 40, h: 30 })
  })

  it('fills the space for a picture with no size of its own on either side', () => {
    expect(fitSize({ w: 0, h: 0 }, { w: 800, h: 600 })).toEqual({ w: 800, h: 600 })
    expect(fitSize({ w: 300, h: 0 }, { w: 800, h: 600 })).toEqual({ w: 800, h: 600 })
  })

  it('is never smaller than a pixel, so the camera always has a frame to divide by', () => {
    expect(fitSize({ w: 2000, h: 1500 }, { w: -20, h: 0 })).toEqual({ w: 1, h: 1 })
  })
})

describe('pictureSpace', () => {
  it('counts in the fitted picture’s CSS pixels and zooms a small picture to 400%', () => {
    expect(pictureSpace({ w: 40, h: 30 }, { w: 40, h: 30 })).toEqual({
      width: 40,
      height: 30,
      maxZoom: 4,
      actualZoom: 1,
    })
    expect(MAP).toEqual({ width: 800, height: 600, maxZoom: 4, actualZoom: 2.5 })
  })

  it('zooms a large picture as far as its actual size', () => {
    expect(pictureSpace({ w: 800, h: 600 }, { w: 6000, h: 4500 })).toEqual({
      width: 800,
      height: 600,
      maxZoom: 7.5,
      actualZoom: 7.5,
    })
  })

  it('treats a picture with no size of its own as shown at its actual size', () => {
    expect(pictureSpace({ w: 800, h: 600 }, { w: 0, h: 0 }).actualZoom).toBe(1)
  })
})

describe('clickCamera', () => {
  it('zooms a fitted picture to its actual size around the point clicked', () => {
    /** The point a quarter across and halfway down is the space's (200, 300), and at 250% the frame shows 320 by 240. */
    expect(clickCamera(FIT, [0.25, 0.5], MAP)).toEqual({ zoom: 2.5, x: 200 - 80, y: 300 - 120 })
  })

  it('fits a zoomed picture again, wherever the click is', () => {
    expect(clickCamera({ zoom: 2.5, x: 120, y: 180 }, [0.9, 0.1], MAP)).toEqual(FIT)
    expect(clickCamera({ zoom: 1.25, x: 0, y: 0 }, [0.5, 0.5], MAP)).toEqual(FIT)
  })

  it('zooms a picture already at its actual size to 200%', () => {
    const small = pictureSpace({ w: 40, h: 30 }, { w: 40, h: 30 })
    expect(clickCamera(FIT, [0.5, 0.5], small)).toEqual({ zoom: 2, x: 10, y: 7.5 })
  })
})

describe('keyCamera', () => {
  it('zooms in by a step around the centre with + or =', () => {
    const zoomed = { zoom: 1.25, x: 400 - 400 / 1.25, y: 300 - 300 / 1.25 }
    expect(keyCamera('+', FIT, MAP)).toEqual(zoomed)
    expect(keyCamera('=', FIT, MAP)).toEqual(zoomed)
  })

  it('zooms out by a step with -, and fits with 0', () => {
    expect(keyCamera('-', { zoom: 2.5, x: 120, y: 180 }, MAP)?.zoom).toBe(2)
    expect(keyCamera('0', { zoom: 2.5, x: 120, y: 180 }, MAP)).toEqual(FIT)
  })

  it('still takes the zoom keys at a limit, staying there', () => {
    expect(keyCamera('-', FIT, MAP)).toEqual(FIT)
    expect(keyCamera('+', { zoom: 4, x: 0, y: 0 }, MAP)).toEqual({ zoom: 4, x: 0, y: 0 })
  })

  it('pans a tenth of the frame with the arrows while zoomed in', () => {
    /** At 200% the frame shows 400 by 300 of the space, so a tenth is 40 across and 30 down. */
    const camera = { zoom: 2, x: 100, y: 100 }
    expect(keyCamera('ArrowRight', camera, MAP)).toEqual({ zoom: 2, x: 140, y: 100 })
    expect(keyCamera('ArrowLeft', camera, MAP)).toEqual({ zoom: 2, x: 60, y: 100 })
    expect(keyCamera('ArrowDown', camera, MAP)).toEqual({ zoom: 2, x: 100, y: 130 })
    expect(keyCamera('ArrowUp', camera, MAP)).toEqual({ zoom: 2, x: 100, y: 70 })
  })

  it('leaves the arrows alone at 100% and at an edge', () => {
    expect(keyCamera('ArrowRight', FIT, MAP)).toBeNull()
    expect(keyCamera('ArrowLeft', { zoom: 2, x: 0, y: 100 }, MAP)).toBeNull()
    expect(keyCamera('ArrowRight', { zoom: 2, x: 400, y: 100 }, MAP)).toBeNull()
    expect(keyCamera('ArrowDown', { zoom: 2, x: 100, y: 300 }, MAP)).toBeNull()
  })

  it('leaves every other key alone', () => {
    for (const key of ['a', 'Enter', 'Tab', 'Escape', ' ', 'PageDown']) {
      expect(keyCamera(key, { zoom: 2, x: 100, y: 100 }, MAP), key).toBeNull()
    }
  })
})

describe('pictureStyle', () => {
  it('shows the picture at its fitted size at 100%', () => {
    expect(pictureStyle(FIT, MAP)).toEqual({ width: '800px', height: '600px', transform: 'translate(0px, 0px)' })
  })

  it('lays the picture out at its zoomed size, shifted so the camera’s view is in the frame', () => {
    expect(pictureStyle({ zoom: 3, x: 100, y: 50 }, MAP)).toEqual({
      width: '2400px',
      height: '1800px',
      transform: 'translate(-300px, -150px)',
    })
  })
})
