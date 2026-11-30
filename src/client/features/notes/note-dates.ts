import { relativeTime } from '~/client/lib/format'

/** What a note is called: its title, or the day it was made in the reader's locale when it has none. */
export function noteName(note: { title: string | null; createdAt: string }, locale?: string): string {
  if (note.title !== null) return note.title
  return new Date(note.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })
}

/** When a note was last edited, as its card says it. */
export const editedLine = (updatedAt: string, now: number): string =>
  `Edited ${relativeTime(new Date(updatedAt).getTime(), now)}`
