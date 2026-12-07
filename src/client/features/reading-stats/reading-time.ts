import { useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import { shellFor } from '~/client/components/nav-state'
import { deviceZone, syncOutbox } from '~/client/features/sync/outbox'
import { isEmbedded } from '~/client/lib/embed'
import { readerParams } from '~/shared/content/position'
import { TICK_MS } from '~/shared/reading-stats/contract'
import { createTracker, newSessionId } from './tracker'

const tracker = createTracker({
  now: () => Date.now(),
  newId: () => newSessionId(),
  zone: () => deviceZone() ?? 'UTC',
  add: (item) => syncOutbox.add(item),
})

let counting = false
let reading = false
let listening = false
let timer: ReturnType<typeof setInterval> | null = null

function keepTicking() {
  const want = counting && (reading || listening)
  if (want && timer === null) timer = setInterval(() => tracker.tick(), TICK_MS)
  if (!want && timer !== null) {
    clearInterval(timer)
    timer = null
  }
}

export const readingTime = {
  /** Whether something is playing, and the slug of the book it is from, if any. */
  setListening: (playing: boolean, book: string | null) => {
    tracker.setListening(playing, book)
    listening = playing
    keepTicking()
  },
  /** A page of `book` read through, for the words per minute of the session it was read in. */
  addWords: (book: string, words: number, seconds: number) => tracker.addWords(book, words, seconds),
  tick: () => tracker.tick(),
}

export async function flushReadingTime(): Promise<boolean> {
  tracker.tick()
  const before = syncOutbox.timeSize()
  if (before === 0) return false
  await syncOutbox.flush()
  return syncOutbox.timeSize() < before
}

const ACTIVITY = ['scroll', 'wheel', 'keydown', 'pointerdown', 'touchstart'] as const

export function useReadingTime(username: string | null): void {
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  useEffect(() => {
    const on = username !== null && !isEmbedded()
    tracker.setAccount(on ? username : null)
    counting = on
    keepTicking()
  }, [username])

  useEffect(() => {
    reading = shellFor(pathname) === 'reader'
    tracker.setReading(reading)
    tracker.setBook(readerParams(pathname)?.book ?? null)
    tracker.activity()
    keepTicking()
  }, [pathname])

  useEffect(() => {
    tracker.setVisible(document.visibilityState === 'visible')
    const onActivity = () => tracker.activity()
    const onVisibility = () => {
      const visible = document.visibilityState === 'visible'
      tracker.setVisible(visible)
      if (!visible) void syncOutbox.flush({ keepalive: true })
    }
    const onPageHide = () => {
      tracker.tick()
      void syncOutbox.flush({ keepalive: true })
    }
    for (const event of ACTIVITY) document.addEventListener(event, onActivity, { passive: true, capture: true })
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      for (const event of ACTIVITY) document.removeEventListener(event, onActivity, { capture: true })
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])
}
