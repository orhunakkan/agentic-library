import { describe, expect, it } from 'vitest'
import { addStrokes, canRedo, canUndo, eraseStrokes, redo, startHistory, undo } from '~/client/features/notes/history'
import type { Stroke } from '~/shared/notes/format'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })
const [a, b, c, d, e] = [stroke(1), stroke(2), stroke(3), stroke(4), stroke(5)]

describe('the editing history', () => {
  it('starts from the stored strokes with nothing to undo or redo', () => {
    const history = startHistory([a, b])
    expect(history.strokes).toEqual([a, b])
    expect(canUndo(history)).toBe(false)
    expect(canRedo(history)).toBe(false)
  })

  it('undoes and redoes a stroke that was drawn', () => {
    const drawn = addStrokes(startHistory([a]), [b])
    expect(drawn.strokes).toEqual([a, b])
    const undone = undo(drawn)
    expect(undone.strokes).toEqual([a])
    expect(canRedo(undone)).toBe(true)
    expect(redo(undone).strokes).toEqual([a, b])
  })

  it('undoes the parts of one split stroke together', () => {
    const drawn = addStrokes(startHistory([]), [a, b])
    expect(undo(drawn).strokes).toEqual([])
  })

  it('undoes one eraser drag that removed 3 strokes in one step, putting each back where it was', () => {
    const erased = eraseStrokes(startHistory([a, b, c, d, e]), new Set([0, 2, 4]))
    expect(erased.strokes).toEqual([b, d])
    const undone = undo(erased)
    expect(undone.strokes).toEqual([a, b, c, d, e])
    expect(canUndo(undone)).toBe(false)
    expect(redo(undone).strokes).toEqual([b, d])
  })

  it('walks the whole history back and forward again', () => {
    let history = startHistory([a])
    history = addStrokes(history, [b])
    history = addStrokes(history, [c])
    history = eraseStrokes(history, new Set([0, 1]))
    history = addStrokes(history, [d])
    const states = [history.strokes]
    while (canUndo(history)) {
      history = undo(history)
      states.push(history.strokes)
    }
    expect(states).toEqual([[c, d], [c], [a, b, c], [a, b], [a]])
    while (canRedo(history)) history = redo(history)
    expect(history.strokes).toEqual([c, d])
  })

  it('forgets what could be redone once a new stroke is drawn', () => {
    const history = addStrokes(undo(addStrokes(startHistory([]), [a])), [b])
    expect(canRedo(history)).toBe(false)
    expect(history.strokes).toEqual([b])
  })

  it('records nothing for an eraser drag that hit no stroke, or an undo or redo with nothing to do', () => {
    const history = startHistory([a])
    expect(eraseStrokes(history, new Set())).toBe(history)
    expect(undo(history)).toBe(history)
    expect(redo(history)).toBe(history)
  })
})
