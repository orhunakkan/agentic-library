import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PageCanvas } from '~/client/features/notes/PageCanvas'
import type { Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE } from '~/shared/notes/limits'
import { mount } from '../../../../support/client/mount'

const notePage = page.getByRole('img', { name: 'Note page' })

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
        ink={{ tool: 'pen', color: 'red', width: 'bold' }}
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
    mount(<PageCanvas strokes={[]} pageColor="light" ink={null} onStrokes={onStrokes} onErase={onErase} />)
    await expect.element(notePage).toBeVisible()
    const unitsPerPixel = 2100 / notePage.element().getBoundingClientRect().width
    pointer('pointerdown', 10, 10)
    pointer('pointermove', 20, 10)
    pointer('pointerup', 20, 10)
    const at = (pixels: number) => Math.round(pixels * unitsPerPixel)
    expect(onErase.mock.calls).toEqual([[[at(10), at(10)]], [[at(10), at(10), at(20), at(10)]], [null]])
    expect(onStrokes).not.toHaveBeenCalled()
  })

  it("doesn't start a stroke when the page has no room", async () => {
    const onStrokes = vi.fn<(ended: Stroke[]) => void>()
    mount(
      <PageCanvas
        strokes={[]}
        pageColor="dark"
        ink={{ tool: 'pen', color: 'ink', width: 'fine' }}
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
    const canvas = <PageCanvas strokes={[]} pageColor="light" ink={null} onStrokes={vi.fn()} onErase={vi.fn()} />
    mount(<div style={{ width: 500, padding: '0 40px', boxSizing: 'border-box' }}>{canvas}</div>)
    await expect.poll(() => notePage.element().getBoundingClientRect().width).toBe(420)
  })

  it('stops at 900 pixels wide on a wide screen', async () => {
    mount(
      <div style={{ width: 1400 }}>
        <PageCanvas strokes={[]} pageColor="light" ink={null} onStrokes={vi.fn()} onErase={vi.fn()} />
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
        ink={{ tool: 'pen', color: 'ink', width: 'fine' }}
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
        ink={{ tool: 'pen', color: 'ink', width: 'fine' }}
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
        ink={null}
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
