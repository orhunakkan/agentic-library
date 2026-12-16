import { type ComponentProps, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { type Camera, FIT } from '~/client/features/notes/canvas/camera'
import { PageCanvas } from '~/client/features/notes/PageCanvas'
import type { Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE } from '~/shared/notes/limits'
import { inkShade, pageShades } from '~/shared/notes/palette'
import { mount } from '../../../../support/client/mount'

const notePage = page.getByRole('img', { name: 'Note page' })

/** A `#rrggbb` colour as the opaque pixel a canvas reads back. */
const hex = (colour: string) => [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16)).concat(255)

function pointer(type: string, x: number, y: number) {
  const rect = notePage.element().getBoundingClientRect()
  notePage.element().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 3,
      pointerType: 'pen',
      isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      pressure: 0.5,
      clientX: rect.left + x,
      clientY: rect.top + y,
    }),
  )
}

describe('PageCanvas', () => {
  it('ends a long stroke at 2,000 points as it is drawn, goes on in the same ink, and hands over both parts together', async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="light"
        mode={{ kind: 'ink', ink: { tool: 'pen', color: 'red', width: 'bold' } }}
        onStrokes={onStrokes}
        onErase={vi.fn()}
      />,
    )
    await expect.element(notePage).toBeVisible()
    pointer('pointerdown', 0, 0)
    /** Every move lands on a new spot, so none is skipped as a repeat: 2,500 points in all. */
    for (let i = 1; i < 2500; i++) pointer('pointermove', (i % 50) * 2, Math.floor(i / 50) * 2)
    expect(onStrokes).not.toHaveBeenCalled()
    pointer('pointerup', 0, 0)
    expect(onStrokes).toHaveBeenCalledTimes(1)
    const [first, second] = onStrokes.mock.calls[0]?.[0] ?? []
    expect(first?.points).toHaveLength(MAX_POINTS_PER_STROKE * 3)
    expect(second).toMatchObject({ tool: 'pen', color: 'red', width: 'bold' })
    expect(second?.points).toHaveLength(500 * 3)
  })

  it('hands each stretch of an eraser drag over in page units, and says when it ends, drawing nothing', async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    const onErase = vi.fn<(path: number[] | null) => void>()
    mount(
      <PageCanvas strokes={[]} pageColor="light" mode={{ kind: 'erase' }} onStrokes={onStrokes} onErase={onErase} />,
    )
    await expect.element(notePage).toBeVisible()
    const unitsPerPixel = 2100 / notePage.element().getBoundingClientRect().width
    pointer('pointerdown', 10, 10)
    pointer('pointermove', 20, 10)
    pointer('pointerup', 20, 10)
    const at = (pixels: number) => Math.round(pixels * unitsPerPixel)
    expect(onErase.mock.calls).toEqual([[[at(10), at(10)]], [[at(10), at(10), at(20), at(10)]], [null]])
    expect(onStrokes).not.toHaveBeenCalled()
  })

  it('stores a stroke drawn through a camera at the page units the camera shows', async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <div style={{ width: 600 }}>
        <PageCanvas
          strokes={[]}
          pageColor="light"
          mode={{ kind: 'ink', ink: { tool: 'pen', color: 'red', width: 'bold' } }}
          camera={{ zoom: 2, x: 1050, y: 0 }}
          onStrokes={onStrokes}
          onErase={vi.fn()}
        />
      </div>,
    )
    await expect.element(notePage).toBeVisible()
    const unitsPerPixel = 2100 / (notePage.element().getBoundingClientRect().width * 2)
    pointer('pointerdown', 0, 0)
    pointer('pointermove', 100, 50)
    pointer('pointerup', 100, 50)
    const points = onStrokes.mock.calls[0]?.[0]?.[0]?.points
    expect(points?.slice(0, 2)).toEqual([1050, 0])
    expect(points?.slice(3, 5)).toEqual([1050 + Math.round(100 * unitsPerPixel), Math.round(50 * unitsPerPixel)])
  })

  it('draws the part of the page the camera shows, and the stroke under way through it', async () => {
    const red: Stroke = { tool: 'pen', color: 'red', width: 'bold', points: [1100, 100, 80, 1500, 100, 80] }
    mount(
      <div style={{ width: 600 }}>
        <PageCanvas
          strokes={[red]}
          pageColor="light"
          mode={{ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'bold' } }}
          camera={{ zoom: 2, x: 1050, y: 0 }}
          onStrokes={vi.fn()}
          onErase={vi.fn()}
        />
      </div>,
    )
    await expect.element(notePage).toBeVisible()
    const [base, overlay] = Array.from(notePage.element().querySelectorAll('canvas'))
    /** At 200% from x = 1050 the frame shows 1,050 units across: page point (1325, 100) is 275/1050 of the way across. */
    const colourAt = (canvas: HTMLCanvasElement | undefined, across: number, down: number) => {
      const context = canvas?.getContext('2d')
      if (!canvas || !context) throw new Error('No canvas')
      const x = Math.round(canvas.width * across)
      const y = Math.round(canvas.height * down)
      return Array.from(context.getImageData(x, y, 1, 1).data)
    }
    await expect.poll(() => colourAt(base, 275 / 1050, 100 / 1485)).toEqual(hex(inkShade(red, 'light')))
    expect(colourAt(base, 275 / 1050, 425 / 1485)).toEqual(hex(pageShades('light').paper))
    pointer('pointerdown', 10, 300)
    pointer('pointermove', 200, 300)
    const rect = notePage.element().getBoundingClientRect()
    await expect.poll(() => colourAt(overlay, 100 / rect.width, 300 / rect.height)[3]).toBe(255)
    pointer('pointerup', 200, 300)
  })

  it("doesn't start a stroke when the page has no room", async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="dark"
        mode={{ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'fine' } }}
        room={{ strokes: 0, points: 0 }}
        onStrokes={onStrokes}
        onErase={vi.fn()}
      />,
    )
    await expect.element(notePage).toBeVisible()
    pointer('pointerdown', 10, 10)
    pointer('pointermove', 40, 10)
    pointer('pointerup', 40, 10)
    expect(onStrokes).not.toHaveBeenCalled()
  })

  it('fits the width it is given, inside any padding, and no wider than 900 pixels', async () => {
    const canvas = (
      <PageCanvas strokes={[]} pageColor="light" mode={{ kind: 'erase' }} onStrokes={vi.fn()} onErase={vi.fn()} />
    )
    mount(<div style={{ width: 500, padding: '0 40px', boxSizing: 'border-box' }}>{canvas}</div>)
    await expect.poll(() => notePage.element().getBoundingClientRect().width).toBe(420)
  })

  it('stops at 900 pixels wide on a wide screen', async () => {
    mount(
      <div style={{ width: 1400 }}>
        <PageCanvas strokes={[]} pageColor="light" mode={{ kind: 'erase' }} onStrokes={vi.fn()} onErase={vi.fn()} />
      </div>,
    )
    await expect.poll(() => notePage.element().getBoundingClientRect().width).toBe(900)
  })

  it('ends a stroke once the page has no room for more points, and draws nothing on a full page', async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="light"
        mode={{ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'fine' } }}
        room={{ strokes: 5, points: 10 }}
        onStrokes={onStrokes}
        onErase={vi.fn()}
      />,
    )
    await expect.element(notePage).toBeVisible()
    pointer('pointerdown', 0, 0)
    for (let i = 1; i < 30; i++) pointer('pointermove', i * 2, 0)
    pointer('pointerup', 60, 0)
    expect(onStrokes.mock.calls[0]?.[0]?.[0]?.points).toHaveLength(10 * 3)
  })

  it('splits a long stroke no further than the strokes the page has room for', async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="light"
        mode={{ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'fine' } }}
        room={{ strokes: 1, points: 100_000 }}
        onStrokes={onStrokes}
        onErase={vi.fn()}
      />,
    )
    await expect.element(notePage).toBeVisible()
    pointer('pointerdown', 0, 0)
    for (let i = 1; i < 2500; i++) pointer('pointermove', (i % 50) * 2, Math.floor(i / 50) * 2)
    pointer('pointerup', 0, 0)
    const parts = onStrokes.mock.calls[0]?.[0] ?? []
    expect(parts).toHaveLength(1)
    expect(parts[0]?.points).toHaveLength(MAX_POINTS_PER_STROKE * 3)
  })

  it('still erases on a full page', async () => {
    const onErase = vi.fn<(path: number[] | null) => void>()
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="light"
        mode={{ kind: 'erase' }}
        room={{ strokes: 0, points: 0 }}
        onStrokes={onStrokes}
        onErase={onErase}
      />,
    )
    await expect.element(notePage).toBeVisible()
    pointer('pointerdown', 10, 10)
    pointer('pointerup', 10, 10)
    expect(onErase).toHaveBeenCalledTimes(2)
  })
})

/** A page 700 pixels wide and 990 tall, whose camera follows what it asks for, as the editor's does. */
function Zoomable({
  onCamera,
  onStrokes,
}: {
  onCamera: (camera: Camera) => void
  onStrokes: (ended: Stroke[]) => void
}) {
  const [camera, setCamera] = useState(FIT)
  return (
    <div style={{ width: 700 }}>
      <PageCanvas
        strokes={[]}
        pageColor="light"
        mode={{ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'fine' } }}
        camera={camera}
        onCamera={(next) => {
          setCamera(next)
          onCamera(next)
        }}
        onStrokes={onStrokes}
        onErase={vi.fn()}
      />
    </div>
  )
}

describe('pinching a page with two fingers', () => {
  async function mountZoomable() {
    const onCamera = vi.fn<(camera: Camera) => void>()
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(<Zoomable onCamera={onCamera} onStrokes={onStrokes} />)
    await expect.element(notePage).toBeVisible()
    await expect.poll(() => notePage.element().getBoundingClientRect().width).toBe(700)
    return { onCamera, onStrokes }
  }

  /** A finger, or the Pencil, on the page at (x, y) pixels from its top left. */
  function touchAt(identifier: number, x: number, y: number, touchType: 'direct' | 'stylus' = 'direct') {
    const target = notePage.element()
    const rect = target.getBoundingClientRect()
    const touch = new Touch({ identifier, target, clientX: rect.left + x, clientY: rect.top + y })
    /** Chromium keeps no `touchType`, which iPadOS Safari gives every touch. */
    Object.defineProperty(touch, 'touchType', { value: touchType })
    return touch
  }

  /** Sends a touch event with `touches` on the page, and returns it. */
  function sendTouches(type: string, touches: Touch[], { cancelable = true, changed = touches } = {}) {
    const event = new TouchEvent(type, {
      bubbles: true,
      cancelable,
      touches,
      targetTouches: touches,
      changedTouches: changed,
    })
    notePage.element().dispatchEvent(event)
    return event
  }

  /** Two fingers 100 pixels apart about the page's middle, moved 200 apart: 200% around the middle. */
  function pinchOpen() {
    const first = touchAt(1, 300, 495)
    sendTouches('touchstart', [first])
    sendTouches('touchstart', [first, touchAt(2, 400, 495)], { changed: [touchAt(2, 400, 495)] })
    return sendTouches('touchmove', [touchAt(1, 250, 495), touchAt(2, 450, 495)])
  }

  const transforms = () =>
    Array.from(notePage.element().querySelectorAll('canvas')).map((canvas) => canvas.style.transform)

  it('zooms as two fingers move apart, around their midpoint, and pans as they move together', async () => {
    const { onCamera } = await mountZoomable()
    pinchOpen()
    expect(onCamera).not.toHaveBeenCalled()
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 495), touchAt(2, 450, 495)] })
    expect(onCamera.mock.calls).toEqual([[{ zoom: 2, x: 525, y: 742.5 }]])

    /** At 200% on a 700-pixel page, a pixel is 1.5 page units: 70 pixels left moves the view 105 units right. */
    sendTouches('touchstart', [touchAt(3, 300, 400), touchAt(4, 400, 400)])
    sendTouches('touchmove', [touchAt(3, 230, 400), touchAt(4, 330, 400)])
    sendTouches('touchend', [touchAt(4, 330, 400)], { changed: [touchAt(3, 230, 400)] })
    const panned = onCamera.mock.calls[1]?.[0]
    expect(panned?.zoom).toBe(2)
    expect(panned?.x).toBeCloseTo(630, 6)
    expect(panned?.y).toBeCloseTo(742.5, 6)
  })

  it("cancels two fingers' touchmove, and leaves one finger's to the browser so it scrolls", async () => {
    await mountZoomable()
    const one = touchAt(1, 300, 495)
    expect(sendTouches('touchstart', [one]).defaultPrevented).toBe(false)
    expect(sendTouches('touchmove', [touchAt(1, 300, 400)]).defaultPrevented).toBe(false)
    expect(pinchOpen().defaultPrevented).toBe(true)
  })

  it('shows the pinch with a transform on both canvases while it moves, and none once the page is drawn again', async () => {
    await mountZoomable()
    expect(transforms()).toEqual(['', ''])
    pinchOpen()
    expect(transforms()).toEqual(['translate(-350px, -495px) scale(2)', 'translate(-350px, -495px) scale(2)'])
    /** Scaled from the top left, the page's middle half fills the frame: the canvas is twice the frame, moved up and left. */
    const frame = notePage.element().getBoundingClientRect()
    const [base, overlay] = Array.from(notePage.element().querySelectorAll('canvas'))
    const rect = base?.getBoundingClientRect()
    expect([(rect?.left ?? 0) - frame.left, (rect?.top ?? 0) - frame.top, rect?.width]).toEqual([-350, -495, 1400])
    /** Without the app's CSS the overlay sits in the flow under the page, so only its origin is checked. */
    expect(overlay && getComputedStyle(overlay).transformOrigin).toBe('0px 0px')
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 495), touchAt(2, 450, 495)] })
    await expect.poll(transforms).toEqual(['', ''])
  })

  it('does nothing with two fingers while the pen draws, as a resting palm is a touch', async () => {
    const { onCamera, onStrokes } = await mountZoomable()
    pointer('pointerdown', 100, 100)
    expect(pinchOpen().defaultPrevented).toBe(false)
    expect(transforms()).toEqual(['', ''])
    pointer('pointermove', 150, 100)
    pointer('pointerup', 150, 100)
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 495), touchAt(2, 450, 495)] })
    expect(onCamera).not.toHaveBeenCalled()
    expect(onStrokes).toHaveBeenCalledTimes(1)
  })

  it('never pinches with touches that came down while the pen drew, even after it lifts between letters', async () => {
    const { onCamera } = await mountZoomable()
    pointer('pointerdown', 100, 100)
    const palm = [touchAt(1, 300, 700), touchAt(2, 400, 700)]
    expect(sendTouches('touchstart', palm).defaultPrevented).toBe(false)
    pointer('pointerup', 120, 100)
    const drifted = sendTouches('touchmove', [touchAt(1, 250, 700), touchAt(2, 450, 700)])
    expect(drifted.defaultPrevented).toBe(false)
    expect(transforms()).toEqual(['', ''])
    pointer('pointerdown', 200, 100)
    pointer('pointerup', 220, 100)
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 700), touchAt(2, 450, 700)] })
    expect(onCamera).not.toHaveBeenCalled()
  })

  it("doesn't pinch with a palm that was resting when the pen went down, and a new finger beside it", async () => {
    const { onCamera } = await mountZoomable()
    const palm = touchAt(1, 300, 700)
    sendTouches('touchstart', [palm])
    pointer('pointerdown', 100, 100)
    pointer('pointerup', 120, 100)
    const second = touchAt(2, 400, 700)
    expect(sendTouches('touchstart', [palm, second], { changed: [second] }).defaultPrevented).toBe(false)
    sendTouches('touchmove', [touchAt(1, 250, 700), touchAt(2, 450, 700)])
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 700), touchAt(2, 450, 700)] })
    expect(onCamera).not.toHaveBeenCalled()
    /** Once every touch has lifted, two fingers pinch again. */
    pinchOpen()
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 495), touchAt(2, 450, 495)] })
    expect(onCamera.mock.calls).toEqual([[{ zoom: 2, x: 525, y: 742.5 }]])
  })

  it('ends a pinch where it is when the pen goes down, and draws through the new camera', async () => {
    const { onCamera, onStrokes } = await mountZoomable()
    pinchOpen()
    pointer('pointerdown', 0, 0)
    expect(onCamera.mock.calls).toEqual([[{ zoom: 2, x: 525, y: 742.5 }]])
    expect(sendTouches('touchmove', [touchAt(1, 100, 495), touchAt(2, 600, 495)]).defaultPrevented).toBe(false)
    pointer('pointermove', 70, 0)
    pointer('pointerup', 70, 0)
    expect(onCamera).toHaveBeenCalledTimes(1)
    expect(onStrokes.mock.calls[0]?.[0]?.[0]?.points).toEqual([525, 743, 50, 630, 743, 50])
  })

  it("doesn't count the Pencil's touches as fingers", async () => {
    const { onCamera } = await mountZoomable()
    const finger = touchAt(1, 300, 495)
    sendTouches('touchstart', [finger, touchAt(2, 400, 495, 'stylus')])
    sendTouches('touchmove', [touchAt(1, 250, 495), touchAt(2, 450, 495, 'stylus')])
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 495), touchAt(2, 450, 495, 'stylus')] })
    expect(onCamera).not.toHaveBeenCalled()
  })

  it('leaves a second finger to the browser once it has started scrolling', async () => {
    const { onCamera } = await mountZoomable()
    sendTouches('touchstart', [touchAt(1, 300, 495)])
    sendTouches('touchmove', [touchAt(1, 300, 450)], { cancelable: false })
    const landed = sendTouches('touchstart', [touchAt(1, 300, 450), touchAt(2, 400, 450)], {
      changed: [touchAt(2, 400, 450)],
    })
    expect(landed.defaultPrevented).toBe(false)
    const moved = sendTouches('touchmove', [touchAt(1, 250, 450), touchAt(2, 450, 450)], { cancelable: false })
    expect(moved.defaultPrevented).toBe(false)
    expect(transforms()).toEqual(['', ''])
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 450), touchAt(2, 450, 450)] })
    expect(onCamera).not.toHaveBeenCalled()
  })

  it("leaves Safari's gesture events to the touches while fingers are on the page, still cancelling them", async () => {
    const { onCamera } = await mountZoomable()
    /** Safari sends a pinch on a touch screen as touches and as gesture events: the touches decide. */
    const gesture = (type: string, scale: number) => {
      const rect = notePage.element().getBoundingClientRect()
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { scale, clientX: rect.left + 350, clientY: rect.top + 495 })
      notePage.element().dispatchEvent(event)
      return event
    }
    sendTouches('touchstart', [touchAt(1, 300, 495)])
    sendTouches('touchmove', [touchAt(1, 300, 450)], { cancelable: false })
    sendTouches('touchstart', [touchAt(1, 300, 450), touchAt(2, 400, 450)], { changed: [touchAt(2, 400, 450)] })
    sendTouches('touchmove', [touchAt(1, 250, 450), touchAt(2, 450, 450)], { cancelable: false })
    gesture('gesturestart', 1)
    expect(gesture('gesturechange', 2).defaultPrevented).toBe(true)
    gesture('gestureend', 2)
    sendTouches('touchend', [], { changed: [touchAt(1, 250, 450), touchAt(2, 450, 450)] })
    expect(onCamera).not.toHaveBeenCalled()
    /** With no finger on the page, as on a Mac's trackpad, the gesture zooms. */
    gesture('gesturestart', 1)
    gesture('gesturechange', 2)
    expect(onCamera.mock.calls).toEqual([[{ zoom: 2, x: 525, y: 742.5 }]])
  })

  it('ignores a third finger, and ends the pinch only when one of its two fingers lifts', async () => {
    const { onCamera } = await mountZoomable()
    pinchOpen()
    const third = touchAt(5, 600, 900)
    sendTouches('touchstart', [touchAt(1, 250, 495), touchAt(2, 450, 495), third], { changed: [third] })
    sendTouches('touchmove', [touchAt(1, 250, 495), touchAt(2, 450, 495), touchAt(5, 10, 10)])
    sendTouches('touchend', [touchAt(1, 250, 495), touchAt(2, 450, 495)], { changed: [touchAt(5, 10, 10)] })
    expect(onCamera).not.toHaveBeenCalled()
    sendTouches('touchend', [touchAt(1, 250, 495)], { changed: [touchAt(2, 450, 495)] })
    expect(onCamera.mock.calls).toEqual([[{ zoom: 2, x: 525, y: 742.5 }]])
  })
})

describe('selecting with the Select tool', () => {
  const SELECT = { kind: 'select' } as const
  const near: Stroke = { tool: 'pen', color: 'red', width: 'bold', points: [300, 300, 50, 500, 300, 50] }
  const far: Stroke = { tool: 'pen', color: 'blue', width: 'bold', points: [1500, 2500, 50, 1700, 2500, 50] }

  /** Page units as pixels across the frame, from its top left at 100%. */
  const pixels = (units: number) => (units * notePage.element().getBoundingClientRect().width) / 2100

  /** Sends one pointer event at page units (x, y) at 100%, to the page or to `target` over it. */
  function at(type: string, x: number, y: number, pointerType = 'pen', target: Element = notePage.element()) {
    const rect = notePage.element().getBoundingClientRect()
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: pointerType === 'touch' ? 9 : 3,
        pointerType,
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        pressure: 0.5,
        clientX: rect.left + pixels(x),
        clientY: rect.top + pixels(y),
      }),
    )
  }

  /** Draws a loop through the page points [x, y, …] and lifts at its last. */
  function loop(path: number[], pointerType = 'pen') {
    at('pointerdown', path[0] as number, path[1] as number, pointerType)
    for (let i = 2; i < path.length; i += 2) at('pointermove', path[i] as number, path[i + 1] as number, pointerType)
    at('pointerup', path.at(-2) as number, path.at(-1) as number, pointerType)
  }

  const AROUND_NEAR = [200, 200, 600, 200, 600, 400, 200, 400, 210, 210]

  async function mountSelecting(selected: Stroke[] = []) {
    const onSelect = vi.fn<(indices: Set<number>) => void>()
    const onMove = vi.fn<(dx: number, dy: number) => void>()
    const onResize = vi.fn<(factor: number) => void>()
    mount(
      <div style={{ width: 700 }}>
        <PageCanvas
          strokes={[far, near]}
          pageColor="light"
          mode={SELECT}
          selected={selected}
          onSelect={onSelect}
          onMove={onMove}
          onResize={onResize}
          onStrokes={vi.fn()}
          onErase={vi.fn()}
          overlay={() => <div data-selection-resize data-testid="handle" />}
        />
      </div>,
    )
    await expect.element(notePage).toBeVisible()
    return { onSelect, onMove, onResize }
  }

  /** The alpha of a canvas's pixel at page units (x, y) at 100%. */
  function alphaAt(canvas: HTMLCanvasElement | undefined, x: number, y: number) {
    const context = canvas?.getContext('2d')
    if (!canvas || !context) throw new Error('No canvas')
    return context.getImageData(Math.round((x * canvas.width) / 2100), Math.round((y * canvas.height) / 2970), 1, 1)
      .data[3]
  }

  /** The colour of a canvas's pixel at page units (x, y) at 100%. */
  function colourAt(canvas: HTMLCanvasElement | undefined, x: number, y: number) {
    const context = canvas?.getContext('2d')
    if (!canvas || !context) throw new Error('No canvas')
    const across = Math.round((x * canvas.width) / 2100)
    const down = Math.round((y * canvas.height) / 2970)
    return Array.from(context.getImageData(across, down, 1, 1).data)
  }

  it('selects the strokes a pen draws a loop round, by their place on the page', async () => {
    const { onSelect, onMove } = await mountSelecting()
    loop(AROUND_NEAR)
    expect(onSelect).toHaveBeenCalledWith(new Set([1]))
    expect(onMove).not.toHaveBeenCalled()
  })

  it('selects with a mouse as well', async () => {
    const { onSelect } = await mountSelecting()
    loop(AROUND_NEAR, 'mouse')
    expect(onSelect).toHaveBeenCalledWith(new Set([1]))
  })

  it('draws the lasso on the overlay while it goes on, and clears it after', async () => {
    await mountSelecting()
    const overlay = notePage.element().querySelectorAll('canvas')[1]
    at('pointerdown', 200, 200)
    at('pointermove', 1000, 200)
    await expect.poll(() => alphaAt(overlay, 600, 200)).toBeGreaterThan(0)
    at('pointerup', 1000, 200)
    await expect.poll(() => alphaAt(overlay, 600, 200)).toBe(0)
  })

  it('makes no lasso with a touch, which is left to scroll', async () => {
    const { onSelect } = await mountSelecting()
    loop(AROUND_NEAR, 'touch')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clears the selection with a tap that does not move', async () => {
    const { onSelect } = await mountSelecting([near])
    at('pointerdown', 1000, 1000)
    at('pointerup', 1000, 1000)
    expect(onSelect).toHaveBeenCalledWith(new Set())
  })

  it('moves the selection with a drag inside its box, in page units, and selects nothing new', async () => {
    const { onSelect, onMove } = await mountSelecting([near])
    at('pointerdown', 400, 300)
    at('pointermove', 450, 350)
    at('pointermove', 500, 420)
    at('pointerup', 500, 420)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onMove).toHaveBeenCalledTimes(1)
    const [dx, dy] = onMove.mock.calls[0] ?? []
    expect(dx).toBeCloseTo(100, -1)
    expect(dy).toBeCloseTo(120, -1)
  })

  it('keeps a move inside the page', async () => {
    const { onMove } = await mountSelecting([near])
    at('pointerdown', 400, 300)
    at('pointermove', 0, 0)
    at('pointerup', 0, 0)
    /** The bold stroke's ink reaches 12 units round its points, from (288, 288). */
    expect(onMove).toHaveBeenCalledWith(-288, -288)
  })

  it('does nothing with a tap inside the box', async () => {
    const { onSelect, onMove } = await mountSelecting([near])
    at('pointerdown', 400, 300)
    at('pointerup', 400, 300)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('hides the selected strokes on the page while they move, and draws them moved on the overlay', async () => {
    await mountSelecting([near])
    const [base, overlay] = Array.from(notePage.element().querySelectorAll('canvas'))
    await expect.poll(() => alphaAt(base, 400, 300)).toBe(255)
    at('pointerdown', 400, 300)
    at('pointermove', 400, 900)
    await expect.poll(() => alphaAt(overlay, 400, 900)).toBe(255)
    const red = hex(inkShade(near, 'light'))
    await expect.poll(() => colourAt(base, 400, 300)).not.toEqual(red)
    expect(colourAt(base, 1600, 2500)).toEqual(hex(inkShade(far, 'light')))
    at('pointerup', 400, 900)
  })

  it("resizes the selection with a drag from its handle, about the box's top left, keeping its shape", async () => {
    const { onSelect, onMove, onResize } = await mountSelecting([near])
    const handle = page.getByTestId('handle').element()
    /** The box runs from (288, 288) to (512, 312): its corner moved by half its size scales it by 1.5. */
    at('pointerdown', 512, 312, 'pen', handle)
    at('pointermove', 568, 318, 'pen', handle)
    at('pointermove', 624, 324, 'pen', handle)
    at('pointerup', 624, 324, 'pen', handle)
    expect(onResize).toHaveBeenCalledTimes(1)
    expect(onResize.mock.calls[0]?.[0]).toBeCloseTo(1.5, 1)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('makes a resize from the handle no larger than 5 times', async () => {
    const { onResize } = await mountSelecting([near])
    const handle = page.getByTestId('handle').element()
    at('pointerdown', 512, 312, 'pen', handle)
    at('pointermove', 2100, 2970, 'pen', handle)
    at('pointerup', 2100, 2970, 'pen', handle)
    /** The page would let the box grow about 8 times before its right edge reached 2,100. */
    expect(onResize).toHaveBeenCalledWith(5)
  })

  it('draws moving ink with the highlighter under the pen, as the page does', async () => {
    const yellow: Stroke = { tool: 'highlighter', color: 'yellow', width: 'bold', points: [300, 300, 50, 500, 300, 50] }
    mount(
      <div style={{ width: 700 }}>
        <PageCanvas
          strokes={[near, yellow]}
          pageColor="light"
          mode={SELECT}
          selected={[near, yellow]}
          onStrokes={vi.fn()}
          onErase={vi.fn()}
        />
      </div>,
    )
    await expect.element(notePage).toBeVisible()
    const overlay = notePage.element().querySelectorAll('canvas')[1]
    at('pointerdown', 400, 300)
    at('pointermove', 400, 900)
    await expect.poll(() => colourAt(overlay, 400, 900)).toEqual(hex(inkShade(near, 'light')))
    at('pointerup', 400, 900)
  })

  it('shows the selection resized on the overlay while the handle moves', async () => {
    await mountSelecting([near])
    const overlay = notePage.element().querySelectorAll('canvas')[1]
    const handle = page.getByTestId('handle').element()
    /** At 1.5× about (288, 288), the stroke's right end goes from 500 to 606, and its line from y 300 to 306. */
    expect(colourAt(overlay, 580, 306)[3]).toBe(0)
    at('pointerdown', 512, 312, 'pen', handle)
    at('pointermove', 624, 324, 'pen', handle)
    await expect.poll(() => colourAt(overlay, 580, 306)).toEqual(hex(inkShade(near, 'light')))
    at('pointerup', 624, 324, 'pen', handle)
    await expect.poll(() => colourAt(overlay, 580, 306)[3]).toBe(0)
  })
})

describe('PageCanvas cropped in a book’s text', () => {
  const PEN = { kind: 'ink' as const, ink: { tool: 'pen' as const, color: 'red' as const, width: 'bold' as const } }

  /** Sends a pointer of `pointerType` to the page at CSS pixels. */
  function send(type: string, pointerType: string, x: number, y: number, extra: PointerEventInit = {}) {
    const rect = notePage.element().getBoundingClientRect()
    notePage.element().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: pointerType === 'pen' ? 3 : 8,
        pointerType,
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        pressure: 1,
        clientX: rect.left + x,
        clientY: rect.top + y,
        ...extra,
      }),
    )
  }

  async function mountCropped(props: Partial<ComponentProps<typeof PageCanvas>> = {}) {
    const calls = {
      onStrokes: vi.fn<(ended: Stroke[]) => void>(),
      onErase: vi.fn<(path: number[] | null) => void>(),
      onPen: vi.fn(),
    }
    mount(
      <div style={{ width: 525 }}>
        <PageCanvas strokes={[]} pageColor="light" mode={PEN} shownHeight={700} {...calls} {...props} />
      </div>,
    )
    await expect.element(notePage).toBeVisible()
    return calls
  }

  it('is as tall as the part of the page shown, at the page’s own scale, and takes no point below it', async () => {
    const { onStrokes } = await mountCropped()
    const box = notePage.element().getBoundingClientRect()
    expect([box.width, box.height]).toEqual([525, 175])
    const [base] = Array.from(notePage.element().querySelectorAll('canvas'))
    expect((base?.height ?? 0) / (base?.width ?? 1)).toBeCloseTo(1 / 3, 2)
    send('pointerdown', 'pen', 100, 100)
    send('pointermove', 'pen', 100, 400)
    send('pointerup', 'pen', 100, 400)
    expect(onStrokes.mock.calls[0]?.[0]?.[0]?.points).toEqual([400, 400, 100, 400, 700, 100])
  })

  it('leaves a finger to scroll', async () => {
    const scrolling = await mountCropped()
    expect(getComputedStyle(notePage.element()).touchAction).toBe('pan-x pan-y')
    send('pointerdown', 'touch', 100, 50)
    send('pointerup', 'touch', 200, 50)
    expect(scrolling.onStrokes).not.toHaveBeenCalled()
  })

  it('draws with the first finger down where fingers draw', async () => {
    const drawing = await mountCropped({ fingers: true })
    expect(getComputedStyle(notePage.element()).touchAction).toBe('none')
    send('pointerdown', 'touch', 100, 50)
    send('pointerdown', 'touch', 300, 50, { pointerId: 9, isPrimary: false })
    send('pointermove', 'touch', 200, 50)
    send('pointerup', 'touch', 200, 50)
    expect(drawing.onStrokes.mock.calls.map(([ended]) => ended.map((stroke) => stroke.points))).toEqual([
      [[400, 200, 50, 800, 200, 50]],
    ])
    expect(drawing.onPen).not.toHaveBeenCalled()
  })

  it('lets the pen take over from a palm that landed first, whose mark it drops', async () => {
    const { onStrokes, onPen } = await mountCropped({ fingers: true })
    send('pointerdown', 'touch', 300, 150)
    send('pointermove', 'touch', 310, 150)
    send('pointerdown', 'pen', 100, 50)
    expect(onPen).toHaveBeenCalledTimes(1)
    send('pointermove', 'touch', 320, 150)
    send('pointermove', 'pen', 200, 50)
    send('pointerup', 'touch', 320, 150)
    send('pointerup', 'pen', 200, 50)
    expect(onStrokes.mock.calls.map(([ended]) => ended.map((stroke) => stroke.points))).toEqual([
      [[400, 200, 100, 800, 200, 100]],
    ])
  })

  it('drops what a palm was erasing as the pen takes over', async () => {
    const onEraseDropped = vi.fn()
    const { onErase } = await mountCropped({ fingers: true, mode: { kind: 'erase' }, onEraseDropped })
    send('pointerdown', 'touch', 300, 150)
    expect(onEraseDropped).not.toHaveBeenCalled()
    send('pointerdown', 'pen', 100, 50)
    expect(onEraseDropped).toHaveBeenCalledTimes(1)
    expect(onErase.mock.calls).toEqual([[[1200, 600]], [[400, 200]]])
  })
})
