import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { inkShade } from '~/shared/notes/palette'
import { mount } from '../../../../support/client/mount'

const notePage = page.getByRole('img', { name: 'Note page' })

/** Sends one pointer event to the page at a point given as a fraction of its width and height. */
function pointerAt(type: string, pointerType: string, across: number, down: number, extra: PointerEventInit = {}) {
  const target = notePage.element()
  const rect = target.getBoundingClientRect()
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: pointerType === 'mouse' ? 1 : 7,
    pointerType,
    isPrimary: true,
    button: type === 'pointermove' ? -1 : 0,
    pressure: 0.6,
    clientX: rect.left + rect.width * across,
    clientY: rect.top + rect.height * down,
    ...extra,
  })
  target.dispatchEvent(event)
  return event
}

/** Draws a short line across the page with one pointer, from `from` to `to` (fractions of the page). */
function drawLine(pointerType: string, from: [number, number], to: [number, number]) {
  pointerAt('pointerdown', pointerType, ...from)
  for (let step = 1; step <= 5; step++) {
    const fraction = step / 5
    pointerAt(
      'pointermove',
      pointerType,
      from[0] + (to[0] - from[0]) * fraction,
      from[1] + (to[1] - from[1]) * fraction,
    )
  }
  pointerAt('pointerup', pointerType, ...to)
}

/** The colour of the base canvas at a point given as a fraction of the page. */
function pixelAt(across: number, down: number): [number, number, number] {
  const canvas = notePage.element().querySelector('canvas') as HTMLCanvasElement
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  const [red = 0, green = 0, blue = 0] = context.getImageData(
    Math.round(canvas.width * across),
    Math.round(canvas.height * down),
    1,
    1,
  ).data
  return [red, green, blue]
}

const hex = (rgb: [number, number, number]) =>
  `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/** Sends a touchstart whose one touch reports `touchType`, as iPadOS Safari does, and returns it. */
function touchStart(touchType: 'stylus' | 'direct') {
  const target = notePage.element()
  const event = new TouchEvent('touchstart', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'changedTouches', { value: [{ touchType }] })
  target.dispatchEvent(event)
  return event
}

describe('NoteEditor', () => {
  it('shows an A4 page, as tall as A4 is for its width', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    const rect = notePage.element().getBoundingClientRect()
    expect(rect.height / rect.width).toBeCloseTo(297 / 210, 2)
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
  })

  it('draws a stroke with a pen', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    const before = pixelAt(0.3, 0.2)
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.3, 0.2)).not.toEqual(before)
  })

  it('draws a stroke with a mouse', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    drawLine('mouse', [0.2, 0.5], [0.6, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it("doesn't draw with a touch, so a finger or a palm leaves no mark", async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    const before = pixelAt(0.3, 0.3)
    drawLine('touch', [0.2, 0.3], [0.4, 0.3])
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
    expect(pixelAt(0.3, 0.3)).toEqual(before)
  })

  it("doesn't draw with a mouse's right button", async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    pointerAt('pointerdown', 'mouse', 0.2, 0.2, { button: 2 })
    pointerAt('pointerup', 'mouse', 0.3, 0.2, { button: 2 })
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
  })

  it("cancels a pen's pointerdown and a stylus touch, so the Pencil doesn't scroll, and leaves a finger's touch alone", async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    expect(touchStart('stylus').defaultPrevented).toBe(true)
    expect(touchStart('direct').defaultPrevented).toBe(false)
    expect(pointerAt('pointerdown', 'pen', 0.5, 0.5).defaultPrevented).toBe(true)
    pointerAt('pointerup', 'pen', 0.5, 0.5)
    expect(pointerAt('pointerdown', 'touch', 0.5, 0.5).defaultPrevented).toBe(false)
  })

  it('turns off text selection and the long-press callout on the page', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    const style = getComputedStyle(notePage.element())
    expect(style.userSelect).toBe('none')
    expect(style.touchAction).toBe('pan-x pan-y')
  })

  it('ends a stroke when the pointer is cancelled, keeping what was drawn', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    pointerAt('pointerdown', 'pen', 0.1, 0.1)
    pointerAt('pointermove', 'pen', 0.15, 0.1)
    pointerAt('pointercancel', 'pen', 0.15, 0.1)
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it('draws each new stroke in the tool, colour and width chosen in the toolbar', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    await page.getByRole('button', { name: 'Red', exact: true }).click()
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    await expect.poll(() => hex(pixelAt(0.4, 0.4))).toBe(inkShade({ tool: 'pen', color: 'red' }, 'light'))
  })

  it('draws the highlighter under the pen, even when it is drawn after', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    await page.getByRole('button', { name: 'Blue', exact: true }).click()
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.5, 0.3], [0.5, 0.5])
    await page.getByRole('button', { name: 'Highlighter', exact: true }).click()
    drawLine('pen', [0.3, 0.4], [0.7, 0.4])
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await expect.poll(() => hex(pixelAt(0.5, 0.4))).toBe(inkShade({ tool: 'pen', color: 'blue' }, 'light'))
    expect(hex(pixelAt(0.4, 0.4))).not.toBe(hex(pixelAt(0.4, 0.6)))
  })

  it('erases a stroke the eraser crosses, and undo brings it back and redo removes it again', async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    const undoButton = page.getByRole('button', { name: 'Undo', exact: true })
    const redoButton = page.getByRole('button', { name: 'Redo', exact: true })
    await expect.element(undoButton).toBeDisabled()
    await expect.element(redoButton).toBeDisabled()
    const blank = pixelAt(0.4, 0.4)
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    drawLine('pen', [0.2, 0.7], [0.6, 0.7])
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    const inked = pixelAt(0.4, 0.4)
    expect(inked).not.toEqual(blank)

    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    await expect
      .element(page.getByRole('button', { name: 'Eraser', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')
    drawLine('mouse', [0.4, 0.3], [0.4, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(blank)
    expect(pixelAt(0.4, 0.7)).not.toEqual(blank)

    await undoButton.click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(inked)
    await expect.element(redoButton).toBeEnabled()
    await redoButton.click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(blank)
    await expect.element(redoButton).toBeDisabled()
  })

  it("doesn't let a touch erase", async () => {
    mount(<NoteEditor />)
    await expect.element(notePage).toBeVisible()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    drawLine('touch', [0.4, 0.3], [0.4, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })
})
