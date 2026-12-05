import { useEffect, useState } from 'react'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import type { ReaderView } from '~/shared/content/reader-view'
import { addSample, createPageTimer, nextPageHref, parseSpeed, SPEED_KEY, wordsPerMinute } from './reading-speed'

/**
 * The reader's words per minute, learnt on this device from the pages they turn forward through, signed in or out and
 * in either reading mode. Null until mounted, as the server can't know it. Nothing is learnt while `playing`.
 */
export function useReadingSpeed(view: ReaderView, playing: boolean): number | null {
  const [speed, setSpeed] = useState<number | null>(null)
  const [timer] = useState(() => createPageTimer({ now: () => Date.now() }))

  useEffect(() => {
    const follow = () => timer.setVisible(document.visibilityState === 'visible')
    follow()
    document.addEventListener('visibilitychange', follow)
    setSpeed(wordsPerMinute(parseSpeed(readItem(browserStorage(), SPEED_KEY))))
    return () => document.removeEventListener('visibilitychange', follow)
  }, [timer])

  useEffect(() => timer.setPaused(playing), [timer, playing])

  const { canonicalPath, words, nav } = view
  useEffect(() => {
    const sample = timer.show({ href: canonicalPath, words: words.page, nextHref: nextPageHref(nav.next) })
    if (!sample) return
    const storage = browserStorage()
    const samples = parseSpeed(readItem(storage, SPEED_KEY))
    const added = addSample(samples, sample)
    if (added === samples) return
    writeItem(storage, SPEED_KEY, JSON.stringify(added))
    setSpeed(wordsPerMinute(added))
  }, [timer, canonicalPath, words.page, nav.next])

  return speed
}
