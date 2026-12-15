import type { Stroke } from '~/shared/notes/format'
import { DEFAULT_TEMPLATE, type PageTemplate } from '~/shared/notes/templates'

/** One page as the editor holds it: the id it keeps however the pages move, its strokes, and what it is ruled with. */
export interface EditorPage {
  readonly id: string
  readonly strokes: readonly Stroke[]
  readonly template: PageTemplate
}

/**
 * One change to the note: strokes drawn on a page (more than one when a long stroke was split, or copies pasted),
 * strokes the eraser took off a page, strokes replaced in place (moved, resized or recoloured: `after[i]` takes the
 * place of `before[i]`, so the order that decides what is drawn on top stays), another template for a page, a page added
 * or removed at `index` (a removed page is kept whole, so undo puts it back), or a page moved from one place to another.
 */
type Change =
  | { kind: 'add'; pageId: string; strokes: Stroke[] }
  | { kind: 'erase'; pageId: string; removed: { index: number; stroke: Stroke }[] }
  | { kind: 'replace'; pageId: string; before: { index: number; stroke: Stroke }[]; after: Stroke[] }
  | { kind: 'template'; pageId: string; before: PageTemplate; after: PageTemplate }
  | { kind: 'addPage'; page: EditorPage; index: number }
  | { kind: 'removePage'; page: EditorPage; index: number }
  | { kind: 'movePage'; pageId: string; from: number; to: number }

/** The note's pages and the changes that can be undone or redone, across every page, for this editing session only. */
export interface History {
  readonly pages: readonly EditorPage[]
  readonly undone: readonly Change[]
  readonly done: readonly Change[]
}

export const startHistory = (pages: readonly EditorPage[]): History => ({ pages, done: [], undone: [] })

export const canUndo = (history: History): boolean => history.done.length > 0
export const canRedo = (history: History): boolean => history.undone.length > 0

/**
 * Gives page `pageId` the strokes `change` makes of its own, as a new list, and keeps its template and every other page
 * as they were.
 */
function onPage(
  pages: readonly EditorPage[],
  pageId: string,
  change: (strokes: readonly Stroke[]) => Stroke[],
): EditorPage[] {
  return pages.map((page) => (page.id === pageId ? { ...page, strokes: change(page.strokes) } : page))
}

/** Rules page `pageId` with `template`, keeping its stroke list, so a save or its read text sees the ink unchanged. */
const ruledWith = (pages: readonly EditorPage[], pageId: string, template: PageTemplate): EditorPage[] =>
  pages.map((page) => (page.id === pageId ? { ...page, template } : page))

/** The strokes with each of `places` put at its index. */
function placed(strokes: readonly Stroke[], places: readonly { index: number; stroke: Stroke }[]): Stroke[] {
  const next = [...strokes]
  for (const { index, stroke } of places) next[index] = stroke
  return next
}

/** Moves the page at `from` to `to`. */
const moved = (pages: readonly EditorPage[], from: number, to: number) =>
  pages.toSpliced(from, 1).toSpliced(to, 0, pages[from] as EditorPage)

function apply(pages: readonly EditorPage[], change: Change): EditorPage[] {
  if (change.kind === 'addPage') return pages.toSpliced(change.index, 0, change.page)
  if (change.kind === 'removePage') return pages.toSpliced(change.index, 1)
  if (change.kind === 'movePage') return moved(pages, change.from, change.to)
  if (change.kind === 'template') return ruledWith(pages, change.pageId, change.after)
  if (change.kind === 'add') return onPage(pages, change.pageId, (strokes) => [...strokes, ...change.strokes])
  if (change.kind === 'replace') {
    const after = change.before.map(({ index }, i) => ({ index, stroke: change.after[i] as Stroke }))
    return onPage(pages, change.pageId, (strokes) => placed(strokes, after))
  }
  const gone = new Set(change.removed.map((removed) => removed.index))
  return onPage(pages, change.pageId, (strokes) => strokes.filter((_, index) => !gone.has(index)))
}

function revert(pages: readonly EditorPage[], change: Change): EditorPage[] {
  if (change.kind === 'addPage') return pages.toSpliced(change.index, 1)
  if (change.kind === 'removePage') return pages.toSpliced(change.index, 0, change.page)
  if (change.kind === 'movePage') return moved(pages, change.to, change.from)
  if (change.kind === 'template') return ruledWith(pages, change.pageId, change.before)
  if (change.kind === 'add') {
    return onPage(pages, change.pageId, (strokes) => strokes.slice(0, strokes.length - change.strokes.length))
  }
  if (change.kind === 'replace') return onPage(pages, change.pageId, (strokes) => placed(strokes, change.before))
  return onPage(pages, change.pageId, (strokes) => {
    const restored = [...strokes]
    for (const { index, stroke } of change.removed) restored.splice(index, 0, stroke)
    return restored
  })
}

function record(history: History, change: Change): History {
  return { pages: apply(history.pages, change), done: [...history.done, change], undone: [] }
}

/** Draws strokes onto a page as one change, and forgets whatever could have been redone. */
export const addStrokes = (history: History, pageId: string, strokes: Stroke[]): History =>
  record(history, { kind: 'add', pageId, strokes })

/** Takes the strokes at `indices` off a page as one change. Taking none records nothing. */
export function eraseStrokes(history: History, pageId: string, indices: ReadonlySet<number>): History {
  const page = history.pages.find((candidate) => candidate.id === pageId)
  if (!page || indices.size === 0) return history
  const removed = [...indices].sort((a, b) => a - b).map((index) => ({ index, stroke: page.strokes[index] as Stroke }))
  return record(history, { kind: 'erase', pageId, removed })
}

/**
 * Puts `next[i]` in the place of the stroke at `indices[i]` on a page, as one change: a move, resize or recolour of
 * selected strokes. It records nothing when every stroke would stay the same object, or the page isn't there.
 */
export function replaceStrokes(
  history: History,
  pageId: string,
  indices: readonly number[],
  next: readonly Stroke[],
): History {
  const page = history.pages.find((candidate) => candidate.id === pageId)
  if (!page || indices.every((index, i) => page.strokes[index] === next[i])) return history
  const before = indices.map((index) => ({ index, stroke: page.strokes[index] as Stroke }))
  return record(history, { kind: 'replace', pageId, before, after: [...next] })
}

/** Rules page `pageId` with `template` as one change. It records nothing when it is already, or the page isn't there. */
export function setTemplate(history: History, pageId: string, template: PageTemplate): History {
  const page = history.pages.find((candidate) => candidate.id === pageId)
  if (!page || page.template === template) return history
  return record(history, { kind: 'template', pageId, before: page.template, after: template })
}

/** Adds an empty page with id `id` after the last one, ruled as that one is. */
export function addPage(history: History, id: string): History {
  const template = history.pages.at(-1)?.template ?? DEFAULT_TEMPLATE
  return record(history, { kind: 'addPage', page: { id, strokes: [], template }, index: history.pages.length })
}

/** Takes page `pageId` out of the note, keeping it whole so undo puts it back. A note's only page stays. */
export function removePage(history: History, pageId: string): History {
  const index = history.pages.findIndex((page) => page.id === pageId)
  if (index < 0 || history.pages.length === 1) return history
  return record(history, { kind: 'removePage', page: history.pages[index] as EditorPage, index })
}

/** Moves page `pageId` up (-1) or down (1) by one. The first page can't move up, nor the last down. */
export function movePage(history: History, pageId: string, by: -1 | 1): History {
  const from = history.pages.findIndex((page) => page.id === pageId)
  const to = from + by
  if (from < 0 || to < 0 || to >= history.pages.length) return history
  return record(history, { kind: 'movePage', pageId, from, to })
}

/** The page a change leaves something to see on once it is made, or null when it takes its page away. */
function shownAfterApply(change: Change): string | null {
  if (change.kind === 'removePage') return null
  return change.kind === 'addPage' ? change.page.id : change.pageId
}

/** The page a change leaves something to see on once it is undone, or null when undoing takes its page away. */
function shownAfterRevert(change: Change): string | null {
  if (change.kind === 'addPage') return null
  return change.kind === 'removePage' ? change.page.id : change.pageId
}

/** The page Undo would change and leave in place, to show it; null when there is none. */
export function undoPageId(history: History): string | null {
  const change = history.done.at(-1)
  return change ? shownAfterRevert(change) : null
}

/** The page Redo would change, to show it; null when there is none. */
export function redoPageId(history: History): string | null {
  const change = history.undone.at(-1)
  return change ? shownAfterApply(change) : null
}

export function undo(history: History): History {
  const change = history.done.at(-1)
  if (!change) return history
  return {
    pages: revert(history.pages, change),
    done: history.done.slice(0, -1),
    undone: [...history.undone, change],
  }
}

export function redo(history: History): History {
  const change = history.undone.at(-1)
  if (!change) return history
  return {
    pages: apply(history.pages, change),
    done: [...history.done, change],
    undone: history.undone.slice(0, -1),
  }
}
