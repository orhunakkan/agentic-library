import { type RefObject, useEffect, useRef } from 'react'
import { isPlainClick } from '~/client/components/AppLink'

/**
 * Opens a note from its marker in an imported book's text. The note is the item paginate listed for that marker at
 * the end of the same page, found within the page's own `[data-highlight-root]`, because a scrolling reader shows
 * several pages at once and each numbers its notes from 1. `onNote` gets the note's HTML, which is the server's own
 * rendering. Modified clicks are left alone.
 */
export function useNoteLinks(area: RefObject<HTMLElement | null>, onNote: (html: string) => void) {
  const latest = useRef(onNote)
  latest.current = onNote
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || !isPlainClick(event)) return
      const marker = (event.target as Element | null)?.closest?.('[data-highlight-root] button[data-note]')
      const number = marker?.getAttribute('data-note') ?? ''
      if (!marker || !/^\d+$/.test(number) || !area.current?.contains(marker)) return
      const body = marker.closest('[data-highlight-root]')?.querySelector(`[data-note-body="${number}"]`)
      if (!body) return
      event.preventDefault()
      latest.current(body.innerHTML)
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [area])
}
