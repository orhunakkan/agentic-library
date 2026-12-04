import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { getBookNoteLinks } from '~/server/account-functions'
import type { NoteLinkView } from '~/shared/notes/contract'
import { splitNoteLinks } from './note-links'

interface Loaded {
  state: 'loading' | 'ready' | 'failed'
  links: NoteLinkView[]
}

const LOADING: Loaded = { state: 'loading', links: [] }

/**
 * The reader's handwritten notes attached to `book`, for the reader's Notes panel: loaded while `enabled` (signed in,
 * online and not embedded), again when the reader comes back to the tab, and whenever `reload` is called, as after a
 * note is made or detached in the panel. They are split by whether they are on the page at `pageHref`.
 */
export function useHandwrittenNotes(book: string, pageHref: string, enabled: boolean) {
  const [loaded, setLoaded] = useState<Loaded>(LOADING)
  /** The latest load, so an answer to an older one, as for the book before, is dropped. */
  const latest = useRef(0)

  const load = useCallback(async () => {
    const call = ++latest.current
    let next: Loaded
    try {
      const answer = await getBookNoteLinks({ data: { book } })
      next = answer.state === 'ready' ? { state: 'ready', links: answer.links } : { state: 'failed', links: [] }
    } catch {
      next = { state: 'failed', links: [] }
    }
    if (call === latest.current) setLoaded(next)
  }, [book])

  useEffect(() => {
    if (!enabled) return
    setLoaded(LOADING)
    void load()
    return reloadOnReturn(() => void load())
  }, [enabled, load])

  const split = useMemo(() => splitNoteLinks(loaded.links, pageHref), [loaded.links, pageHref])
  const reload = useCallback(() => void load(), [load])
  return { enabled, state: loaded.state, links: loaded.links, split, reload }
}

export type NoteLinksApi = ReturnType<typeof useHandwrittenNotes>
