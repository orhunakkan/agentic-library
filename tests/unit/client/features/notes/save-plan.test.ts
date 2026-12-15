import { describe, expect, it } from 'vitest'
import { type EditorPage, replaceStrokes, startHistory } from '~/client/features/notes/history'
import { afterStep, planSave, type SavedNote, storedMatches } from '~/client/features/notes/save-plan'
import type { Stroke } from '~/shared/notes/format'
import type { PageTemplate } from '~/shared/notes/templates'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })

const [P1, P2, P3] = ['page-1', 'page-2', 'page-3']

/** A page of the editor, a grid unless `template` says otherwise. */
const pageWith = (id: string, strokes: readonly Stroke[], template: PageTemplate = 'grid'): EditorPage => ({
  id,
  strokes,
  template,
})

/** What the server holds for `pages`, as the editor last saved them. */
const savedAs = (pages: readonly EditorPage[]): SavedNote => ({
  order: pages.map((page) => page.id),
  strokes: new Map(pages.map((page) => [page.id, page.strokes])),
  templates: new Map(pages.map((page) => [page.id, page.template])),
})

const pageStep = (page: EditorPage) => ({
  kind: 'page',
  pageId: page.id,
  strokes: page.strokes,
  page: { version: 1, strokes: [...page.strokes], ...(page.template === 'grid' ? {} : { template: page.template }) },
})

describe('planSave', () => {
  const first: EditorPage = pageWith(P1, [stroke(1)])
  const second: EditorPage = pageWith(P2, [stroke(2)])

  it('sends nothing when the pages are as saved', () => {
    expect(planSave(savedAs([first, second]), [first, second])).toEqual([])
  })

  it('sends the one page that changed', () => {
    const drawn = pageWith(P2, [...second.strokes, stroke(3)])
    expect(planSave(savedAs([first, second]), [first, drawn])).toEqual([pageStep(drawn)])
  })

  it('compares stroke lists by identity, as the history makes a new one on every change', () => {
    const same = pageWith(P1, [...first.strokes])
    expect(planSave(savedAs([first]), [same])).toEqual([pageStep(same)])
  })

  it('sends one page step for a replace, as it makes a new stroke list for its page', () => {
    const pages = [first, second]
    const moved = { ...stroke(2), points: [50, 60, 50] }
    const replaced = replaceStrokes(startHistory(pages), P2, [0], [moved]).pages
    expect(planSave(savedAs(pages), replaced)).toEqual([pageStep(pageWith(P2, [moved]))])
  })

  it('sends each page that changed, in page order', () => {
    const one = pageWith(P1, [])
    const two = pageWith(P2, [stroke(4)])
    expect(planSave(savedAs([first, second]), [one, two])).toEqual([pageStep(one), pageStep(two)])
  })

  it('sends the page list for an added page, and nothing more while it is empty', () => {
    const added = pageWith(P3, [])
    expect(planSave(savedAs([first]), [first, added])).toEqual([{ kind: 'order', pages: [P1, P3] }])
  })

  it('sends the page list, then the ink on an added page', () => {
    const added = pageWith(P3, [stroke(5)])
    expect(planSave(savedAs([first]), [first, added])).toEqual([{ kind: 'order', pages: [P1, P3] }, pageStep(added)])
  })

  it('sends the page list first when the order changed together with a page', () => {
    const drawn = pageWith(P1, [stroke(6)])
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
    const unknown: SavedNote = { order: [], strokes: new Map(), templates: new Map() }
    const blank = pageWith(P2, [])
    expect(planSave(unknown, [first, blank])).toEqual([
      { kind: 'order', pages: [P1, P2] },
      pageStep(first),
      pageStep(blank),
    ])
  })

  it('sends a page whose template alone changed, with its ink', () => {
    const lined = { ...first, template: 'lined' as const }
    expect(planSave(savedAs([first, second]), [lined, second])).toEqual([
      {
        kind: 'page',
        pageId: P1,
        strokes: first.strokes,
        page: { version: 1, strokes: [stroke(1)], template: 'lined' },
      },
    ])
  })

  it('sends a page set back to grid without a template', () => {
    const lined = { ...first, template: 'lined' as const }
    const [step, ...others] = planSave(savedAs([lined]), [first])
    expect(others).toEqual([])
    expect(step).toEqual(pageStep(first))
    expect(step?.kind === 'page' && Object.keys(step.page)).toEqual(['version', 'strokes'])
  })

  it('sends an empty page whose template changed', () => {
    const blank = pageWith(P1, [], 'blank')
    expect(planSave(savedAs([pageWith(P1, [])]), [blank])).toEqual([pageStep(blank)])
  })

  it('sends the page list, then an added empty page that isn’t a grid', () => {
    const added = pageWith(P3, [], 'lined')
    expect(planSave(savedAs([first]), [first, added])).toEqual([{ kind: 'order', pages: [P1, P3] }, pageStep(added)])
  })
})

describe('afterStep', () => {
  const first: EditorPage = pageWith(P1, [stroke(1)])

  it('holds the strokes a page step sent', () => {
    const drawn = pageWith(P1, [stroke(2)])
    const step = pageStep(drawn) as Parameters<typeof afterStep>[1]
    expect(afterStep(savedAs([first]), step).strokes.get(P1)).toBe(drawn.strokes)
  })

  it('holds the new order, with an added page empty and a deleted one gone', () => {
    const saved = afterStep(savedAs([first, pageWith(P2, [stroke(2)])]), { kind: 'order', pages: [P3, P1] })
    expect(saved.order).toEqual([P3, P1])
    expect([...saved.strokes.entries()]).toEqual([
      [P1, first.strokes],
      [P3, []],
    ])
    expect(planSave(saved, [pageWith(P3, []), first])).toEqual([])
  })

  it('holds the template a page step sent, so it isn’t sent again', () => {
    const lined = pageWith(P1, first.strokes, 'lined')
    const [step] = planSave(savedAs([first]), [lined])
    if (!step) throw new Error('No step was planned')
    const saved = afterStep(savedAs([first]), step)
    expect(saved.templates.get(P1)).toBe('lined')
    expect(planSave(saved, [lined])).toEqual([])
    expect(planSave(saved, [first])).toEqual([pageStep(first)])
  })

  it('takes a page that was deleted and brought back as an empty grid, so its template is sent again', () => {
    const lined = pageWith(P2, [], 'lined')
    const gone = afterStep(savedAs([first, lined]), { kind: 'order', pages: [P1] })
    expect(gone.templates.has(P2)).toBe(false)
    expect(planSave(gone, [first, lined])).toEqual([{ kind: 'order', pages: [P1, P2] }, pageStep(lined)])
    const back = afterStep(gone, { kind: 'order', pages: [P1, P2] })
    expect(planSave(back, [first, lined])).toEqual([pageStep(lined)])
  })

  it('leaves a page it knows nothing of unknown, when it knew no order before', () => {
    const saved = afterStep({ order: [], strokes: new Map(), templates: new Map() }, { kind: 'order', pages: [P1] })
    expect(saved).toEqual({ order: [P1], strokes: new Map(), templates: new Map() })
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

  it('finds a page step not stored when the page has another template', () => {
    const lined = { ...page, template: 'lined' as const }
    const step = { kind: 'page' as const, pageId: P1, strokes: page.strokes, page: lined }
    expect(storedMatches(step, stored)).toBe(false)
    expect(storedMatches(step, [{ id: P1, page: lined }])).toBe(true)
    expect(storedMatches({ ...step, page }, [{ id: P1, page: lined }])).toBe(false)
  })

  it('finds an order step stored when the stored pages are in its order', () => {
    expect(storedMatches({ kind: 'order', pages: [P1, P2] }, stored)).toBe(true)
    expect(storedMatches({ kind: 'order', pages: [P2, P1] }, stored)).toBe(false)
    expect(storedMatches({ kind: 'order', pages: [P1] }, stored)).toBe(false)
  })
})
