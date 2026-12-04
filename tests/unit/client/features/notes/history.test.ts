import { describe, expect, it } from 'vitest'
import {
  addPage,
  addStrokes,
  canRedo,
  canUndo,
  type EditorPage,
  eraseStrokes,
  type History,
  redo,
  redoPageId,
  startHistory,
  undo,
  undoPageId,
} from '~/client/features/notes/history'
import type { Stroke } from '~/shared/notes/format'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })
const [a, b, c, d, e] = [stroke(1), stroke(2), stroke(3), stroke(4), stroke(5)]

const P1 = 'page-1'
const P2 = 'page-2'

/** A history of one page, P1, holding `strokes`. */
const onePage = (strokes: Stroke[]) => startHistory([{ id: P1, strokes }])

/** The strokes of page `id`. */
const strokesOf = (history: History, id = P1) => history.pages.find((page) => page.id === id)?.strokes

describe('the editing history', () => {
  it('starts from the stored pages with nothing to undo or redo', () => {
    const pages: EditorPage[] = [
      { id: P1, strokes: [a, b] },
      { id: P2, strokes: [] },
    ]
    const history = startHistory(pages)
    expect(history.pages).toEqual(pages)
    expect(canUndo(history)).toBe(false)
    expect(canRedo(history)).toBe(false)
  })

  it('undoes and redoes a stroke that was drawn', () => {
    const drawn = addStrokes(onePage([a]), P1, [b])
    expect(strokesOf(drawn)).toEqual([a, b])
    const undone = undo(drawn)
    expect(strokesOf(undone)).toEqual([a])
    expect(canRedo(undone)).toBe(true)
    expect(strokesOf(redo(undone))).toEqual([a, b])
  })

  it('undoes the parts of one split stroke together', () => {
    const drawn = addStrokes(onePage([]), P1, [a, b])
    expect(strokesOf(undo(drawn))).toEqual([])
  })

  it('undoes one eraser drag that removed 3 strokes in one step, putting each back where it was', () => {
    const erased = eraseStrokes(onePage([a, b, c, d, e]), P1, new Set([0, 2, 4]))
    expect(strokesOf(erased)).toEqual([b, d])
    const undone = undo(erased)
    expect(strokesOf(undone)).toEqual([a, b, c, d, e])
    expect(canUndo(undone)).toBe(false)
    expect(strokesOf(redo(undone))).toEqual([b, d])
  })

  it('walks the whole history back and forward again', () => {
    let history = onePage([a])
    history = addStrokes(history, P1, [b])
    history = addStrokes(history, P1, [c])
    history = eraseStrokes(history, P1, new Set([0, 1]))
    history = addStrokes(history, P1, [d])
    const states = [strokesOf(history)]
    while (canUndo(history)) {
      history = undo(history)
      states.push(strokesOf(history))
    }
    expect(states).toEqual([[c, d], [c], [a, b, c], [a, b], [a]])
    while (canRedo(history)) history = redo(history)
    expect(strokesOf(history)).toEqual([c, d])
  })

  it('forgets what could be redone once a new stroke is drawn', () => {
    const history = addStrokes(undo(addStrokes(onePage([]), P1, [a])), P1, [b])
    expect(canRedo(history)).toBe(false)
    expect(strokesOf(history)).toEqual([b])
  })

  it('records nothing for an eraser drag that hit no stroke, or an undo or redo with nothing to do', () => {
    const history = onePage([a])
    expect(eraseStrokes(history, P1, new Set())).toBe(history)
    expect(eraseStrokes(history, 'gone', new Set([0]))).toBe(history)
    expect(undo(history)).toBe(history)
    expect(redo(history)).toBe(history)
  })

  it('keeps strokes on two pages apart, and undoes and redoes across them in order', () => {
    let history = startHistory([
      { id: P1, strokes: [a] },
      { id: P2, strokes: [] },
    ])
    history = addStrokes(history, P2, [b])
    history = addStrokes(history, P1, [c])
    history = eraseStrokes(history, P2, new Set([0]))
    expect([strokesOf(history, P1), strokesOf(history, P2)]).toEqual([[a, c], []])
    expect(undoPageId(history)).toBe(P2)
    history = undo(history)
    expect([strokesOf(history, P1), strokesOf(history, P2)]).toEqual([[a, c], [b]])
    expect(undoPageId(history)).toBe(P1)
    history = undo(history)
    expect([strokesOf(history, P1), strokesOf(history, P2)]).toEqual([[a], [b]])
    history = undo(history)
    expect([strokesOf(history, P1), strokesOf(history, P2)]).toEqual([[a], []])
    expect(redoPageId(history)).toBe(P2)
    history = redo(redo(history))
    expect([strokesOf(history, P1), strokesOf(history, P2)]).toEqual([[a, c], [b]])
  })

  it('makes a new stroke list for the page a change touches, and keeps the others as they were', () => {
    const history = startHistory([
      { id: P1, strokes: [a] },
      { id: P2, strokes: [b] },
    ])
    const drawn = addStrokes(history, P2, [c])
    expect(strokesOf(drawn, P1)).toBe(strokesOf(history, P1))
    expect(strokesOf(drawn, P2)).not.toBe(strokesOf(history, P2))
    expect(strokesOf(undo(drawn), P1)).toBe(strokesOf(history, P1))
  })

  it('adds an empty page at the end, which undo takes away and redo brings back', () => {
    const history = addPage(onePage([a]), P2)
    expect(history.pages).toEqual([
      { id: P1, strokes: [a] },
      { id: P2, strokes: [] },
    ])
    expect(undoPageId(history)).toBeNull()
    const undone = undo(history)
    expect(undone.pages.map((page) => page.id)).toEqual([P1])
    expect(redoPageId(undone)).toBe(P2)
    expect(redo(undone).pages.map((page) => page.id)).toEqual([P1, P2])
  })

  it('undoes ink on an added page before the page itself', () => {
    let history = addPage(onePage([]), P2)
    history = addStrokes(history, P2, [a])
    history = undo(history)
    expect(history.pages).toEqual([
      { id: P1, strokes: [] },
      { id: P2, strokes: [] },
    ])
    history = undo(history)
    expect(history.pages.map((page) => page.id)).toEqual([P1])
    expect(canUndo(history)).toBe(false)
  })

  it('answers no page to show when there is nothing to undo or redo', () => {
    expect(undoPageId(onePage([a]))).toBeNull()
    expect(redoPageId(onePage([a]))).toBeNull()
  })
})
