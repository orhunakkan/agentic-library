import { useEffect, useRef, useState } from 'react'
import { getNewNote, getNoteEditor } from '~/server/account-functions'
import type { EditorNote, NoteLinkRequest } from '~/shared/notes/contract'
import type { PageColorChoice } from '~/shared/notes/palette'

/** A note to open in the reader: a stored one by its id, or a new one to attach to `link`. */
export type NoteToOpen = { kind: 'note'; id: string } | { kind: 'new'; link: NoteLinkRequest }

type Loaded =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; note: EditorNote | null; pageColor: PageColorChoice }

/**
 * A note open in the reader, in its panel or in the book's text. A stored note is loaded as its page loads it, and a
 * new one opens blank, in the account's page colour. It loads once, and again only when `reload` asks, as after a save
 * found it changed elsewhere; another note is opened by a component of its own.
 */
export function useOpenNote(opened: NoteToOpen) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  /** The note's id: a stored note's, or a new note's once it is made. */
  const [noteId, setNoteId] = useState(opened.kind === 'note' ? opened.id : null)
  /** When a new note was made, as it is named by that day. */
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  /** Counts loads, each of which the editor opens afresh. */
  const [attempt, setAttempt] = useState(0)
  const noteIdRef = useRef(noteId)
  noteIdRef.current = noteId

  // biome-ignore lint/correctness/useExhaustiveDependencies: a note loads once, and again only when a reload asks (`attempt`)
  useEffect(() => {
    let current = true
    const id = noteIdRef.current
    const load: Promise<Loaded> =
      id !== null
        ? getNoteEditor({ data: { id } }).then((state) => ({ state: 'ready', ...state }))
        : getNewNote({ data: { book: opened.kind === 'new' ? opened.link.book : null } }).then((state) => ({
            state: 'ready',
            note: null,
            pageColor: state.pageColor,
          }))
    load.then(
      (next) => current && setLoaded(next),
      () => current && setLoaded({ state: 'failed' }),
    )
    return () => {
      current = false
    }
  }, [attempt])

  return {
    loaded,
    noteId,
    createdAt,
    attempt,
    /** A new note was stored, as `id`. */
    created: (id: string) => {
      setNoteId(id)
      setCreatedAt(new Date().toISOString())
    },
    reload: (id: string) => {
      setNoteId(id)
      noteIdRef.current = id
      setLoaded({ state: 'loading' })
      setAttempt((count) => count + 1)
    },
  }
}
