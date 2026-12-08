import type { Stroke } from '~/shared/notes/format'

/**
 * Ink copied in the editor, kept while the tab is open, across notes. Not the system clipboard: no other app reads
 * Folio's strokes, and some browsers ask for permission to read it.
 */
let copied: readonly Stroke[] = []
const listeners = new Set<() => void>()

/** A stroke as an object of its own, so a paste never shares a stroke, or its points, with another. */
const fresh = (stroke: Stroke): Stroke => ({ ...stroke, points: [...stroke.points] })

/** Keeps `strokes` to paste, in place of whatever was copied before, and tells the listeners. */
export function copyInk(strokes: readonly Stroke[]): void {
  copied = strokes.map(fresh)
  for (const listener of listeners) listener()
}

/** The ink copied, or none: the same list until the next copy, so a component can read it as a store. */
export const copiedInk = (): readonly Stroke[] => copied

/** The ink copied, as new strokes to add to a page. */
export const pastedInk = (): Stroke[] => copied.map(fresh)

/** Calls `listener` after each copy, until the function it answers is called. */
export function subscribeToInk(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
