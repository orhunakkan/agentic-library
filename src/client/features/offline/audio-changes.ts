/**
 * A change to the downloaded audiobooks here: one saved, one about to be removed (`removing`, so what plays from its
 * files can stop first), or one whose removal is done (`removed`).
 */
export interface AudioCopiesChange {
  kind: 'saved' | 'removing' | 'removed'
  id: string
}

const listeners = new Set<(change: AudioCopiesChange) => void>()

/** Calls `listener` on each change to the downloaded audiobooks in this tab, until the function it answers is called. */
export function onAudioCopiesChanged(listener: (change: AudioCopiesChange) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tells every listener of `change`. */
export function announceAudioChange(change: AudioCopiesChange): void {
  for (const listener of listeners) listener(change)
}
