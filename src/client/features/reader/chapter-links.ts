import { useRouter } from '@tanstack/react-router'
import { type RefObject, useEffect } from 'react'
import { isPlainClick } from '~/client/components/AppLink'

/**
 * Opens a link in an imported book's text to another of its chapters inside the app, as the Contents links do,
 * instead of loading the whole page again. Modified clicks stay the browser's.
 */
export function useChapterLinks(area: RefObject<HTMLElement | null>) {
  const router = useRouter()
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || !isPlainClick(event)) return
      const link = (event.target as Element | null)?.closest?.('[data-highlight-root] a[data-chapter][href]')
      const href = link?.getAttribute('href')
      if (!(link instanceof HTMLAnchorElement) || !href || !area.current?.contains(link)) return
      event.preventDefault()
      void router.navigate({ href })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [area, router])
}
