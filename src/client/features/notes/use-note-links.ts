import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { getBookNoteLinks } from '~/server/account-functions'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { PageColorChoice } from '~/shared/notes/palette'
import { splitNoteLinks } from './note-links'

interface Loaded {
  /** The book the notes are attached to. */
  book: string
  state: 'loading' | 'ready' | 'failed'
  links: NoteLinkView[]
  pageColor: PageColorChoice
}

const NO_LINKS: NoteLinkView[] = []

/** A book's notes before they have loaded. */
const loading = (book: string): Loaded => ({ book, state: 'loading', links: NO_LINKS, pageColor: 'auto' })

/**
 * The reader's handwritten notes attached to `book`, for the reader's Notes panel and the notes shown in its text:
 * loaded while `enabled` (signed in, online and not embedded), again when the reader comes back to the tab, and
 * whenever `reload` is called, as after a note is made or detached in the panel. Once loaded they stay through a
 * reload, one that fails and a lost connection, so no note in the text vanishes and moves the lines; `failed` is for a
 * first load alone. They are split by whether they are on the page at `pageHref`.
 */
export function useHandwrittenNotes(book: string, pageHref: string, enabled: boolean) {
  const [state, setState] = useState<Loaded>(() => loading(book))
  const loaded = useMemo(() => (state.book === book ? state : loading(book)), [state, book])
  /** The latest load, so an answer to an older one, as for the book before, is dropped. */
  const latest = useRef(0)

  /** Loads the notes, and is done once they show, or the load has failed or been overtaken by another. */
  const load = useCallback(async () => {
    const call = ++latest.current
    let answer: Awaited<ReturnType<typeof getBookNoteLinks>> | null = null
    try {
      answer = await getBookNoteLinks({ data: { book } })
    } catch {}
    if (call !== latest.current) return
    setState((current) => {
      if (answer?.state === 'ready') return { book, ...answer }
      const before = current.book === book ? current : loading(book)
      return before.state === 'ready' ? before : { ...before, state: 'failed' }
    })
  }, [book])

  useEffect(() => {
    if (!enabled) return
    void load()
    return reloadOnReturn(() => void load())
  }, [enabled, load])

  const split = useMemo(() => splitNoteLinks(loaded.links, pageHref), [loaded.links, pageHref])
  return { enabled, state: loaded.state, links: loaded.links, pageColor: loaded.pageColor, split, reload: load }
}

export type NoteLinksApi = ReturnType<typeof useHandwrittenNotes>
