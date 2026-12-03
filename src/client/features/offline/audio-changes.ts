/** A change to the downloaded audiobooks here: one saved, or one about to be removed. */
export type AudioCopiesChange = { saved: string; removed?: undefined } | { removed: string; saved?: undefined }

const listeners = new Set<(change: AudioCopiesChange) => void>()

/** Calls `listener` on each change to the downloaded audiobooks in this tab, until the function it answers is called. */
export function onAudioCopiesChanged(listener: (change: AudioCopiesChange) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tells every listener of `change`: the player stops playing a removed copy's files before they go. */
export function announceAudioChange(change: AudioCopiesChange): void {
  for (const listener of listeners) listener(change)
}
