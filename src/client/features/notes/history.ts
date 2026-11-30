import type { Stroke } from '~/shared/notes/format'

/** One change to the page: strokes drawn (more than one when a long stroke was split), or strokes the eraser took. */
type Change = { kind: 'add'; strokes: Stroke[] } | { kind: 'erase'; removed: { index: number; stroke: Stroke }[] }

/** The page's strokes and the changes that can be undone or redone, for this editing session only. */
export interface History {
  readonly strokes: readonly Stroke[]
  readonly undone: readonly Change[]
  readonly done: readonly Change[]
}

export const startHistory = (strokes: readonly Stroke[]): History => ({ strokes, done: [], undone: [] })

export const canUndo = (history: History): boolean => history.done.length > 0
export const canRedo = (history: History): boolean => history.undone.length > 0

function apply(strokes: readonly Stroke[], change: Change): Stroke[] {
  if (change.kind === 'add') return [...strokes, ...change.strokes]
  const gone = new Set(change.removed.map((removed) => removed.index))
  return strokes.filter((_, index) => !gone.has(index))
}

function revert(strokes: readonly Stroke[], change: Change): Stroke[] {
  if (change.kind === 'add') return strokes.slice(0, strokes.length - change.strokes.length)
  const restored = [...strokes]
  for (const { index, stroke } of change.removed) restored.splice(index, 0, stroke)
  return restored
}

function record(history: History, change: Change): History {
  return { strokes: apply(history.strokes, change), done: [...history.done, change], undone: [] }
}

/** Draws strokes onto the page as one change, and forgets whatever could have been redone. */
export const addStrokes = (history: History, strokes: Stroke[]): History => record(history, { kind: 'add', strokes })

/** Takes the strokes at `indices` off the page as one change. Taking none records nothing. */
export function eraseStrokes(history: History, indices: ReadonlySet<number>): History {
  if (indices.size === 0) return history
  const removed = [...indices]
    .sort((a, b) => a - b)
    .map((index) => ({ index, stroke: history.strokes[index] as Stroke }))
  return record(history, { kind: 'erase', removed })
}

export function undo(history: History): History {
  const change = history.done.at(-1)
  if (!change) return history
  return {
    strokes: revert(history.strokes, change),
    done: history.done.slice(0, -1),
    undone: [...history.undone, change],
  }
}

export function redo(history: History): History {
  const change = history.undone.at(-1)
  if (!change) return history
  return {
    strokes: apply(history.strokes, change),
    done: [...history.done, change],
    undone: history.undone.slice(0, -1),
  }
}
