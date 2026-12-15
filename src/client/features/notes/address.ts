/** Where a note is opened. */
export const notePath = (id: string): string => `/account/notes/${encodeURIComponent(id)}`

/**
 * Puts a new note's own address in place of `/account/notes/new` once its first save made it, without a navigation,
 * which would open the editor again and lose its undo history, and ink saved after the page was read. The router puts a
 * `replaceState` of its own on `window.history` that navigates, so this calls the browser's. The router's state for the
 * entry is kept.
 */
export function showNoteAddress(id: string): void {
  History.prototype.replaceState.call(window.history, window.history.state, '', notePath(id))
}

/** Opens a note with a full load, as after a save found it changed in another tab or on another device. */
export function openNoteAfresh(id: string): void {
  window.location.assign(notePath(id))
}
