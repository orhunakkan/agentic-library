import type { Stroke } from '~/shared/notes/format'

/** One page as the editor holds it: the id it keeps however the pages move, and its strokes. */
export interface EditorPage {
  readonly id: string
  readonly strokes: readonly Stroke[]
}

/**
 * One change to the note: strokes drawn on a page (more than one when a long stroke was split), strokes the eraser took
 * off a page, or a page added at `index`.
 */
type Change =
  | { kind: 'add'; pageId: string; strokes: Stroke[] }
  | { kind: 'erase'; pageId: string; removed: { index: number; stroke: Stroke }[] }
  | { kind: 'addPage'; page: EditorPage; index: number }

/** The note's pages and the changes that can be undone or redone, across every page, for this editing session only. */
export interface History {
  readonly pages: readonly EditorPage[]
  readonly undone: readonly Change[]
  readonly done: readonly Change[]
}

export const startHistory = (pages: readonly EditorPage[]): History => ({ pages, done: [], undone: [] })

export const canUndo = (history: History): boolean => history.done.length > 0
export const canRedo = (history: History): boolean => history.undone.length > 0

/** Gives page `pageId` the strokes `change` makes of its own, as a new list, and keeps every other page as it was. */
function onPage(
  pages: readonly EditorPage[],
  pageId: string,
  change: (strokes: readonly Stroke[]) => Stroke[],
): EditorPage[] {
  return pages.map((page) => (page.id === pageId ? { id: page.id, strokes: change(page.strokes) } : page))
}

function apply(pages: readonly EditorPage[], change: Change): EditorPage[] {
  if (change.kind === 'addPage') return pages.toSpliced(change.index, 0, change.page)
  if (change.kind === 'add') return onPage(pages, change.pageId, (strokes) => [...strokes, ...change.strokes])
  const gone = new Set(change.removed.map((removed) => removed.index))
  return onPage(pages, change.pageId, (strokes) => strokes.filter((_, index) => !gone.has(index)))
}

function revert(pages: readonly EditorPage[], change: Change): EditorPage[] {
  if (change.kind === 'addPage') return pages.toSpliced(change.index, 1)
  if (change.kind === 'add') {
    return onPage(pages, change.pageId, (strokes) => strokes.slice(0, strokes.length - change.strokes.length))
  }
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

/** Adds an empty page with id `id` after the last one. */
export const addPage = (history: History, id: string): History =>
  record(history, { kind: 'addPage', page: { id, strokes: [] }, index: history.pages.length })

/** The page a change leaves something to see on once it is made, or null when it takes its page away. */
const shownAfterApply = (change: Change): string | null => (change.kind === 'addPage' ? change.page.id : change.pageId)

/** The page a change leaves something to see on once it is undone, or null when undoing takes its page away. */
const shownAfterRevert = (change: Change): string | null => (change.kind === 'addPage' ? null : change.pageId)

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
