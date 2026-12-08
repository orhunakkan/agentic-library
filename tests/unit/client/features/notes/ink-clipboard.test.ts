import { describe, expect, it, vi } from 'vitest'
import { copiedInk, copyInk, pastedInk, subscribeToInk } from '~/client/features/notes/ink-clipboard'
import type { Stroke } from '~/shared/notes/format'

const pen: Stroke = { tool: 'pen', color: 'red', width: 'fine', points: [10, 20, 50, 30, 40, 60] }
const highlighter: Stroke = { tool: 'highlighter', color: 'pink', width: 'bold', points: [100, 200, 50] }

describe('the in-tab ink clipboard', () => {
  it('holds nothing until ink is copied', async () => {
    /** The clipboard lasts as long as its module, so a fresh one is loaded: the tests run in any order. */
    vi.resetModules()
    const clipboard = await import('~/client/features/notes/ink-clipboard')
    expect(clipboard.copiedInk()).toEqual([])
    expect(clipboard.pastedInk()).toEqual([])
  })

  it('pastes what was copied, in order, as new strokes each time', () => {
    copyInk([pen, highlighter])
    const first = pastedInk()
    const second = pastedInk()
    expect(first).toEqual([pen, highlighter])
    expect(first[0]).not.toBe(pen)
    expect(first[0]).not.toBe(second[0])
    expect(first[0]?.points).not.toBe(second[0]?.points)
  })

  it('keeps what was copied as it was, whatever happens to a paste', () => {
    copyInk([pen])
    const pasted = pastedInk()
    pasted[0]?.points.push(1, 2, 3)
    expect(pastedInk()).toEqual([pen])
  })

  it('tells its listeners when ink is copied, until they stop listening', () => {
    const listener = vi.fn()
    const stop = subscribeToInk(listener)
    copyInk([highlighter])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(copiedInk()).toEqual([highlighter])
    stop()
    copyInk([pen])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('answers the same list until the next copy, as a store a component reads must', () => {
    copyInk([pen])
    expect(copiedInk()).toBe(copiedInk())
  })
})
