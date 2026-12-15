import { describe, expect, it } from 'vitest'
import {
  addPage,
  addStrokes,
  canRedo,
  canUndo,
  type EditorPage,
  eraseStrokes,
  type History,
  movePage,
  redo,
  redoPageId,
  removePage,
  replaceStrokes,
  setTemplate,
  startHistory,
  undo,
  undoPageId,
} from '~/client/features/notes/history'
import type { Stroke } from '~/shared/notes/format'
import type { PageTemplate } from '~/shared/notes/templates'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })
const [a, b, c, d, e] = [stroke(1), stroke(2), stroke(3), stroke(4), stroke(5)]

const P1 = 'page-1'
const P2 = 'page-2'
const P3 = 'page-3'

/** A page of the editor, a grid unless `template` says otherwise. */
const pageWith = (id: string, strokes: Stroke[], template: PageTemplate = 'grid'): EditorPage => ({
  id,
  strokes,
  template,
})

/** The ids of the pages, in order. */
const order = (history: History) => history.pages.map((page) => page.id)

/** A history of three pages, P1 to P3, holding a, b and c. */
const threePages = () => startHistory([pageWith(P1, [a]), pageWith(P2, [b]), pageWith(P3, [c])])

/** A history of one page, P1, holding `strokes`. */
const onePage = (strokes: Stroke[]) => startHistory([pageWith(P1, strokes)])

/** The strokes of page `id`. */
const strokesOf = (history: History, id = P1) => history.pages.find((page) => page.id === id)?.strokes

describe('the editing history', () => {
  it('starts from the stored pages with nothing to undo or redo', () => {
    const pages: EditorPage[] = [pageWith(P1, [a, b]), pageWith(P2, [])]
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
    let history = startHistory([pageWith(P1, [a]), pageWith(P2, [])])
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
    const history = startHistory([pageWith(P1, [a]), pageWith(P2, [b])])
    const drawn = addStrokes(history, P2, [c])
    expect(strokesOf(drawn, P1)).toBe(strokesOf(history, P1))
    expect(strokesOf(drawn, P2)).not.toBe(strokesOf(history, P2))
    expect(strokesOf(undo(drawn), P1)).toBe(strokesOf(history, P1))
  })

  it('adds an empty page at the end, which undo takes away and redo brings back', () => {
    const history = addPage(onePage([a]), P2)
    expect(history.pages).toEqual([pageWith(P1, [a]), pageWith(P2, [])])
    expect(undoPageId(history)).toBeNull()
    const undone = undo(history)
    expect(order(undone)).toEqual([P1])
    expect(redoPageId(undone)).toBe(P2)
    expect(order(redo(undone))).toEqual([P1, P2])
  })

  it('undoes ink on an added page before the page itself', () => {
    let history = addPage(onePage([]), P2)
    history = addStrokes(history, P2, [a])
    history = undo(history)
    expect(history.pages).toEqual([pageWith(P1, []), pageWith(P2, [])])
    history = undo(history)
    expect(order(history)).toEqual([P1])
    expect(canUndo(history)).toBe(false)
  })

  it('answers no page to show when there is nothing to undo or redo', () => {
    expect(undoPageId(onePage([a]))).toBeNull()
    expect(redoPageId(onePage([a]))).toBeNull()
  })

  it('removes a page, and undo puts it back where it was with its strokes', () => {
    const removed = removePage(threePages(), P2)
    expect(order(removed)).toEqual([P1, P3])
    expect(undoPageId(removed)).toBe(P2)
    const undone = undo(removed)
    expect(undone.pages).toEqual(threePages().pages)
    expect(redoPageId(undone)).toBeNull()
    expect(order(redo(undone))).toEqual([P1, P3])
  })

  it('puts back a removed page with ink drawn on it before, and undoes that ink after', () => {
    let history = addStrokes(threePages(), P3, [d])
    history = removePage(history, P3)
    history = undo(history)
    expect(strokesOf(history, P3)).toEqual([c, d])
    history = undo(history)
    expect(strokesOf(history, P3)).toEqual([c])
  })

  it("doesn't remove a note's only page, or a page it doesn't have", () => {
    const single = onePage([a])
    expect(removePage(single, P1)).toBe(single)
    const history = threePages()
    expect(removePage(history, 'gone')).toBe(history)
  })

  it('moves a page up or down by one, and undo moves it back', () => {
    const down = movePage(threePages(), P1, 1)
    expect(order(down)).toEqual([P2, P1, P3])
    expect(undoPageId(down)).toBe(P1)
    expect(order(undo(down))).toEqual([P1, P2, P3])
    expect(redoPageId(undo(down))).toBe(P1)
    expect(order(redo(undo(down)))).toEqual([P2, P1, P3])
    const up = movePage(threePages(), P3, -1)
    expect(order(up)).toEqual([P1, P3, P2])
    expect(strokesOf(up, P3)).toEqual([c])
  })

  it("doesn't move the first page up, the last page down, or a page it doesn't have", () => {
    const history = threePages()
    expect(movePage(history, P1, -1)).toBe(history)
    expect(movePage(history, P3, 1)).toBe(history)
    expect(movePage(history, 'gone', 1)).toBe(history)
  })

  it('walks back through moves, removals and ink across pages', () => {
    let history = threePages()
    history = movePage(history, P3, -1)
    history = removePage(history, P1)
    history = addStrokes(history, P2, [e])
    history = movePage(history, P2, -1)
    expect(order(history)).toEqual([P2, P3])
    while (canUndo(history)) history = undo(history)
    expect(history.pages).toEqual(threePages().pages)
    while (canRedo(history)) history = redo(history)
    expect(order(history)).toEqual([P2, P3])
    expect(strokesOf(history, P2)).toEqual([b, e])
  })
})

describe('replacing strokes', () => {
  const moved = (s: Stroke): Stroke => ({ ...s, points: [s.points[0] as number, 99, 50] })

  it('puts each new stroke in the place of the one it replaces, keeping the order of the page', () => {
    const history = replaceStrokes(onePage([a, b, c, d]), P1, [3, 1], [moved(d), moved(b)])
    expect(strokesOf(history)).toEqual([a, moved(b), c, moved(d)])
    expect(canUndo(history)).toBe(true)
  })

  it('undoes a replace by putting the strokes back, and redoes it', () => {
    const before = onePage([a, b, c])
    const replaced = replaceStrokes(before, P1, [0, 2], [moved(a), moved(c)])
    const undone = undo(replaced)
    expect(strokesOf(undone)).toEqual([a, b, c])
    expect(strokesOf(undone)?.[0]).toBe(a)
    expect(strokesOf(redo(undone))).toEqual([moved(a), b, moved(c)])
  })

  it('walks back through a replace mixed with strokes drawn and erased on the same page', () => {
    const [ma, mc] = [moved(a), moved(c)]
    let history = onePage([a, b])
    history = addStrokes(history, P1, [c])
    history = replaceStrokes(history, P1, [0, 2], [ma, mc])
    history = eraseStrokes(history, P1, new Set([1]))
    history = addStrokes(history, P1, [d])
    expect(strokesOf(history)).toEqual([ma, mc, d])
    history = undo(undo(history))
    expect(strokesOf(history)).toEqual([ma, b, mc])
    history = undo(history)
    expect(strokesOf(history)).toEqual([a, b, c])
    history = undo(history)
    expect(strokesOf(history)).toEqual([a, b])
    while (canRedo(history)) history = redo(history)
    expect(strokesOf(history)).toEqual([ma, mc, d])
  })

  it('shows the page a replace was made on for undo and redo', () => {
    const history = replaceStrokes(threePages(), P2, [0], [moved(b)])
    expect(undoPageId(history)).toBe(P2)
    expect(redoPageId(undo(history))).toBe(P2)
  })

  it('records nothing when no stroke changes, or the page is not there', () => {
    const history = onePage([a, b])
    expect(replaceStrokes(history, P1, [0, 1], [a, b])).toBe(history)
    expect(replaceStrokes(history, P1, [], [])).toBe(history)
    expect(replaceStrokes(history, 'gone', [0], [moved(a)])).toBe(history)
  })

  it('makes a new stroke list for the page, so a save sees it changed', () => {
    const history = onePage([a])
    const replaced = replaceStrokes(history, P1, [0], [moved(a)])
    expect(strokesOf(replaced)).not.toBe(strokesOf(history))
  })
})

describe('choosing a page’s template', () => {
  /** The template of each page, in order. */
  const templates = (history: History) => history.pages.map((page) => page.template)

  it('sets one page’s template, which undo takes back and redo sets again', () => {
    const lined = setTemplate(threePages(), P2, 'lined')
    expect(templates(lined)).toEqual(['grid', 'lined', 'grid'])
    expect(templates(undo(lined))).toEqual(['grid', 'grid', 'grid'])
    expect(templates(redo(undo(lined)))).toEqual(['grid', 'lined', 'grid'])
  })

  it('goes back through each template chosen, one at a time', () => {
    const blank = setTemplate(setTemplate(threePages(), P1, 'cornell'), P1, 'blank')
    expect(templates(undo(blank))).toEqual(['cornell', 'grid', 'grid'])
    expect(templates(undo(undo(blank)))).toEqual(['grid', 'grid', 'grid'])
  })

  it('records nothing for the template the page has, or a page it doesn’t have', () => {
    const history = threePages()
    expect(setTemplate(history, P1, 'grid')).toBe(history)
    expect(setTemplate(history, 'page-9', 'lined')).toBe(history)
  })

  it('shows its page for undo and redo', () => {
    const lined = setTemplate(threePages(), P3, 'lined')
    expect(undoPageId(lined)).toBe(P3)
    expect(redoPageId(undo(lined))).toBe(P3)
  })

  it('leaves the page’s stroke list as it was, so its read text stays current', () => {
    const history = threePages()
    expect(strokesOf(setTemplate(history, P2, 'dotted'), P2)).toBe(strokesOf(history, P2))
  })

  it('keeps the page’s template through every change to its strokes', () => {
    const lined = startHistory([pageWith(P1, [a, b], 'lined')])
    const drawn = addStrokes(lined, P1, [c])
    const erased = eraseStrokes(drawn, P1, new Set([0]))
    const replaced = replaceStrokes(erased, P1, [0], [d])
    for (const history of [drawn, erased, replaced, undo(replaced), undo(undo(undo(replaced)))]) {
      expect(templates(history)).toEqual(['lined'])
    }
  })

  it('gives an added page the last page’s template', () => {
    const history = startHistory([pageWith(P1, [a], 'lined'), pageWith(P2, [], 'dotted')])
    expect(addPage(history, P3).pages.at(-1)).toEqual(pageWith(P3, [], 'dotted'))
  })

  it('brings a removed page back with its template', () => {
    const lined = setTemplate(threePages(), P2, 'lined')
    expect(templates(undo(removePage(lined, P2)))).toEqual(['grid', 'lined', 'grid'])
  })
})
