import { describe, expect, it } from 'vitest'
import { type EditorPage, replaceStrokes, startHistory } from '~/client/features/notes/history'
import { afterStep, planSave, type SavedNote, storedMatches } from '~/client/features/notes/save-plan'
import type { Stroke } from '~/shared/notes/format'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })

const [P1, P2, P3] = ['page-1', 'page-2', 'page-3']

/** What the server holds for `pages`, as the editor last saved them. */
const savedAs = (pages: readonly EditorPage[]): SavedNote => ({
  order: pages.map((page) => page.id),
  strokes: new Map(pages.map((page) => [page.id, page.strokes])),
})

const pageStep = (page: EditorPage) => ({
  kind: 'page',
  pageId: page.id,
  strokes: page.strokes,
  page: { version: 1, strokes: [...page.strokes] },
})

describe('planSave', () => {
  const first: EditorPage = { id: P1, strokes: [stroke(1)] }
  const second: EditorPage = { id: P2, strokes: [stroke(2)] }

  it('sends nothing when the pages are as saved', () => {
    expect(planSave(savedAs([first, second]), [first, second])).toEqual([])
  })

  it('sends the one page that changed', () => {
    const drawn = { id: P2, strokes: [...second.strokes, stroke(3)] }
    expect(planSave(savedAs([first, second]), [first, drawn])).toEqual([pageStep(drawn)])
  })

  it('compares stroke lists by identity, as the history makes a new one on every change', () => {
    const same = { id: P1, strokes: [...first.strokes] }
    expect(planSave(savedAs([first]), [same])).toEqual([pageStep(same)])
  })

  it('sends one page step for a replace, as it makes a new stroke list for its page', () => {
    const pages = [first, second]
    const moved = { ...stroke(2), points: [50, 60, 50] }
    const replaced = replaceStrokes(startHistory(pages), P2, [0], [moved]).pages
    expect(planSave(savedAs(pages), replaced)).toEqual([pageStep({ id: P2, strokes: [moved] })])
  })

  it('sends each page that changed, in page order', () => {
    const one = { id: P1, strokes: [] }
    const two = { id: P2, strokes: [stroke(4)] }
    expect(planSave(savedAs([first, second]), [one, two])).toEqual([pageStep(one), pageStep(two)])
  })

  it('sends the page list for an added page, and nothing more while it is empty', () => {
    const added = { id: P3, strokes: [] }
    expect(planSave(savedAs([first]), [first, added])).toEqual([{ kind: 'order', pages: [P1, P3] }])
  })

  it('sends the page list, then the ink on an added page', () => {
    const added = { id: P3, strokes: [stroke(5)] }
    expect(planSave(savedAs([first]), [first, added])).toEqual([{ kind: 'order', pages: [P1, P3] }, pageStep(added)])
  })

  it('sends the page list first when the order changed together with a page', () => {
    const drawn = { id: P1, strokes: [stroke(6)] }
    expect(planSave(savedAs([first, second]), [second, drawn])).toEqual([
      { kind: 'order', pages: [P2, P1] },
      pageStep(drawn),
    ])
  })

  it('sends only the page list for a deleted page', () => {
    expect(planSave(savedAs([first, second]), [second])).toEqual([{ kind: 'order', pages: [P2] }])
  })

  it('sends only the page list for a moved page', () => {
    expect(planSave(savedAs([first, second]), [second, first])).toEqual([{ kind: 'order', pages: [P2, P1] }])
  })

  it('sends every page when what the server holds is not known, an empty one too', () => {
    const unknown: SavedNote = { order: [], strokes: new Map() }
    const blank = { id: P2, strokes: [] }
    expect(planSave(unknown, [first, blank])).toEqual([
      { kind: 'order', pages: [P1, P2] },
      pageStep(first),
      pageStep(blank),
    ])
  })
})

describe('afterStep', () => {
  const first: EditorPage = { id: P1, strokes: [stroke(1)] }

  it('holds the strokes a page step sent', () => {
    const drawn = { id: P1, strokes: [stroke(2)] }
    const step = pageStep(drawn) as Parameters<typeof afterStep>[1]
    expect(afterStep(savedAs([first]), step).strokes.get(P1)).toBe(drawn.strokes)
  })

  it('holds the new order, with an added page empty and a deleted one gone', () => {
    const saved = afterStep(savedAs([first, { id: P2, strokes: [stroke(2)] }]), { kind: 'order', pages: [P3, P1] })
    expect(saved.order).toEqual([P3, P1])
    expect([...saved.strokes.entries()]).toEqual([
      [P1, first.strokes],
      [P3, []],
    ])
    expect(planSave(saved, [{ id: P3, strokes: [] }, first])).toEqual([])
  })

  it('leaves a page it knows nothing of unknown, when it knew no order before', () => {
    const saved = afterStep({ order: [], strokes: new Map() }, { kind: 'order', pages: [P1] })
    expect(saved).toEqual({ order: [P1], strokes: new Map() })
  })
})

describe('storedMatches', () => {
  const page = { version: 1 as const, strokes: [stroke(1), stroke(2)] }
  const stored = [
    { id: P1, page },
    { id: P2, page: { version: 1 as const, strokes: [] } },
  ]

  it('finds a page step stored when the page with its id holds the same strokes', () => {
    const step = { kind: 'page' as const, pageId: P1, strokes: page.strokes, page }
    expect(storedMatches(step, structuredClone(stored))).toBe(true)
  })

  it('finds a page step not stored when the page differs in any stroke, or is gone', () => {
    const differs = (strokes: Stroke[]) =>
      storedMatches({ kind: 'page', pageId: P1, strokes, page: { version: 1, strokes } }, stored)
    expect(differs([stroke(1)])).toBe(false)
    expect(differs([stroke(1), stroke(3)])).toBe(false)
    const points = [2, 10, 50]
    expect(differs([stroke(1), { tool: 'pen', color: 'red', width: 'fine', points }])).toBe(false)
    expect(differs([stroke(1), { tool: 'pen', color: 'ink', width: 'bold', points }])).toBe(false)
    expect(differs([stroke(1), { tool: 'highlighter', color: 'yellow', width: 'fine', points }])).toBe(false)
    expect(differs([stroke(1), { tool: 'pen', color: 'ink', width: 'fine', points: [2, 10, 50, 3, 3, 3] }])).toBe(false)
    expect(storedMatches({ kind: 'page', pageId: P3, strokes: [], page: { version: 1, strokes: [] } }, stored)).toBe(
      false,
    )
  })

  it('finds an order step stored when the stored pages are in its order', () => {
    expect(storedMatches({ kind: 'order', pages: [P1, P2] }, stored)).toBe(true)
    expect(storedMatches({ kind: 'order', pages: [P2, P1] }, stored)).toBe(false)
    expect(storedMatches({ kind: 'order', pages: [P1] }, stored)).toBe(false)
  })
})
