import type { NotePageEntry } from '~/shared/notes/contract'
import { type NotePage, notePageOf, type Stroke } from '~/shared/notes/format'
import { DEFAULT_TEMPLATE, type PageTemplate, templateOf } from '~/shared/notes/templates'
import type { EditorPage } from './history'

/**
 * What the server holds, as far as the editor knows: its page order, and the stroke list and template it last saved for
 * each page. An empty order means the order isn't known, and a page with no entry is one the editor doesn't know.
 */
export interface SavedNote {
  readonly order: readonly string[]
  readonly strokes: ReadonlyMap<string, readonly Stroke[]>
  readonly templates: ReadonlyMap<string, PageTemplate>
}

/**
 * One request of a save: the page list, or one page. A page step keeps the history's own stroke list beside the page it
 * sends, so that once it is through the next plan sees that list as saved.
 */
export type SaveStep =
  | { kind: 'order'; pages: string[] }
  | { kind: 'page'; pageId: string; strokes: readonly Stroke[]; page: NotePage }

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

/**
 * The requests that bring the server to the editor's pages: first the page list if the order or set of pages differs,
 * then each page whose stroke list or template isn't the one saved. Stroke lists are compared by identity, as the history
 * makes a new one on every change, but two empty ones are the same.
 */
export function planSave(saved: SavedNote, pages: readonly EditorPage[]): SaveStep[] {
  const order = pages.map((page) => page.id)
  const steps: SaveStep[] = sameOrder(saved.order, order) ? [] : [{ kind: 'order', pages: order }]
  for (const { id, strokes, template } of pages) {
    /** The page list adds a page the server doesn't hold yet as an empty grid, unless the order before wasn't known. */
    const added = saved.order.length > 0 && !saved.order.includes(id)
    const before = added ? [] : saved.strokes.get(id)
    const sameInk = before === strokes || (before?.length === 0 && strokes.length === 0)
    if (sameInk && (added ? DEFAULT_TEMPLATE : saved.templates.get(id)) === template) continue
    steps.push({ kind: 'page', pageId: id, strokes, page: notePageOf(strokes, template) })
  }
  return steps
}

/**
 * What the server holds once `step` is through. A page list adds empty grid pages for the ids it didn't hold, and deletes
 * the pages it no longer lists; when the order before wasn't known, the pages it held weren't either, so they stay
 * unknown.
 */
export function afterStep(saved: SavedNote, step: SaveStep): SavedNote {
  const strokes = new Map(saved.strokes)
  const templates = new Map(saved.templates)
  if (step.kind === 'page') {
    strokes.set(step.pageId, step.strokes)
    templates.set(step.pageId, templateOf(step.page))
    return { order: saved.order, strokes, templates }
  }
  for (const id of saved.strokes.keys()) {
    if (step.pages.includes(id)) continue
    strokes.delete(id)
    templates.delete(id)
  }
  for (const id of saved.order.length > 0 ? step.pages : []) {
    if (saved.order.includes(id)) continue
    strokes.set(id, [])
    templates.set(id, DEFAULT_TEMPLATE)
  }
  return { order: step.pages, strokes, templates }
}

/** Whether two pages have the same template and the same strokes, in the same order, with the same ink and points. */
function samePage(a: NotePage, b: NotePage): boolean {
  return (
    templateOf(a) === templateOf(b) &&
    a.strokes.length === b.strokes.length &&
    a.strokes.every((stroke, i) => {
      const other = b.strokes[i] as Stroke
      return (
        stroke.tool === other.tool &&
        stroke.color === other.color &&
        stroke.width === other.width &&
        stroke.points.length === other.points.length &&
        stroke.points.every((value, j) => value === other.points[j])
      )
    })
  )
}

/**
 * Whether the stored pages hold what `step` sent: the page with its id is the same page, or the pages are in its order.
 * A save whose answer was lost went through when they do.
 */
export function storedMatches(step: SaveStep, stored: readonly NotePageEntry[]): boolean {
  if (step.kind === 'order')
    return sameOrder(
      step.pages,
      stored.map((entry) => entry.id),
    )
  const page = stored.find((entry) => entry.id === step.pageId)
  return page !== undefined && samePage(page.page, step.page)
}
