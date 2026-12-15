import { useLingui } from '@lingui/react/macro'
import { Minus, Pause, Play, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import type { Direction } from './Page'
import { TYPING_OR_DIALOG } from './page-keys'
import { screenStep } from './page-turns'
import type { FreeBand } from './ReadingRuler'
import { AUTO_SCROLL_KEY, autoScrollPace, scrollSpeed, stepPace } from './reading-aids'
import { MAX_WPM, MIN_WPM } from './reading-speed'

/** The page the reader is in: its address, its box on screen, and how many words it holds. */
export interface PageInView {
  href: string
  article: HTMLElement
  words: number
}

/** How long auto-scroll waits at a page's end before it turns, and on the new page before it goes on. */
export const TURN_WAIT_MS = 1500
export const ARRIVE_WAIT_MS = 1000
/** How long a turn may take to arrive before auto-scroll looks at the page again, as when the turn was refused. */
const TURN_GIVE_UP_MS = 5000
/** The longest step between two frames, so a frame late after a stall doesn't jump the page. */
const MAX_FRAME_S = 0.1

type Status = 'off' | 'running' | 'paused'
/** Where a running auto-scroll is: moving the page, waiting to turn at its end, or waiting for the next page. */
type Phase = 'scrolling' | 'turning' | 'arriving'

/**
 * Auto-scroll: moves the window down the page at a pace in words per minute, on `requestAnimationFrame`, by the page
 * in view's words and height. In the pages layout it waits at the page's end, turns, and goes on once the next page
 * has been there a moment; in the scroll layout it goes on through the pages the column loads. It stops at the book's
 * end, on Escape while no overlay is open, and on `stop`; it pauses while `blocked` (an overlay open, or something
 * playing) and while the tab is hidden. The pace starts from the one saved on this device, else the reader's learnt
 * one, and is saved as it changes.
 */
export function useAutoScroll({
  pageInView,
  freeBand,
  turnPage,
  paged,
  path,
  atEnd,
  blocked,
  overlayOpen,
}: {
  pageInView: () => PageInView | null
  freeBand: () => FreeBand
  turnPage: (direction: Direction) => void
  /** Whether the pages layout shows, where a page's end turns the page. */
  paged: boolean
  /** The address of the page shown, which changes as a turn arrives. */
  path: string
  /** Whether the page shown is the book's last. */
  atEnd: boolean
  blocked: boolean
  overlayOpen: boolean
}) {
  const [status, setStatus] = useState<Status>('off')
  const [pace, setPace] = useState(0)
  const phase = useRef<Phase>('scrolling')
  /** Read through a ref, so the loop isn't restarted by every render of the Reader. */
  const live = useRef({ pageInView, freeBand, turnPage, paged, atEnd })
  live.current = { pageInView, freeBand, turnPage, paged, atEnd }

  const start = useCallback((learnt: number | null) => {
    phase.current = 'scrolling'
    setPace(autoScrollPace(readItem(browserStorage(), AUTO_SCROLL_KEY), learnt))
    setStatus('running')
  }, [])
  const stop = useCallback(() => setStatus('off'), [])
  const pause = useCallback(() => setStatus((current) => (current === 'running' ? 'paused' : current)), [])
  const toggle = useCallback(() => setStatus((current) => (current === 'running' ? 'paused' : 'running')), [])
  const step = useCallback((direction: 1 | -1) => {
    setPace((current) => {
      const next = stepPace(current, direction)
      writeItem(browserStorage(), AUTO_SCROLL_KEY, String(next))
      return next
    })
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: path restarts the loop as a turned page arrives
  useEffect(() => {
    if (status !== 'running') return
    const timers: number[] = []
    const later = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms))
    /** A turn that was waiting when the loop stopped is looked for again, from the page as it is now. */
    if (phase.current === 'turning') phase.current = 'scrolling'
    const goOn = () => {
      phase.current = 'scrolling'
    }
    if (phase.current === 'arriving') later(ARRIVE_WAIT_MS, goOn)

    let frame = 0
    let last: number | null = null
    let carry = 0
    let measured: { href: string; speed: number } | null = null
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick)
      if (phase.current !== 'scrolling') {
        last = null
        return
      }
      const seconds = last === null ? 0 : Math.min((now - last) / 1000, MAX_FRAME_S)
      last = now
      const { pageInView: current, freeBand: band, turnPage: turn, paged: pages, atEnd: end } = live.current
      const page = current()
      if (!page) return
      if (pages) {
        const box = page.article.getBoundingClientRect()
        const free = band()
        const move = screenStep('next', {
          pageTop: box.top,
          pageBottom: box.bottom,
          viewTop: free.top,
          viewBottom: free.bottom,
        })
        if (move.kind === 'turn') {
          if (end) return setStatus('off')
          phase.current = 'turning'
          later(TURN_WAIT_MS, () => {
            phase.current = 'arriving'
            turn('next')
            later(TURN_GIVE_UP_MS, goOn)
          })
          return
        }
      } else if (end && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
        return setStatus('off')
      }
      if (measured?.href !== page.href) {
        measured = { href: page.href, speed: scrollSpeed(pace, page.words, page.article.offsetHeight) }
      }
      carry += measured.speed * seconds
      const whole = Math.floor(carry)
      if (whole < 1) return
      carry -= whole
      window.scrollBy({ top: whole, behavior: 'instant' })
    }
    frame = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(frame)
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [status, pace, path])

  useEffect(() => {
    if (blocked) pause()
  }, [blocked, pause])

  useEffect(() => {
    if (status === 'off') return
    const onHidden = () => {
      if (document.visibilityState === 'hidden') pause()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || overlayOpen) return
      if ((event.target as Element | null)?.closest?.(TYPING_OR_DIALOG)) return
      stop()
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('keydown', onKey)
    }
  }, [status, overlayOpen, pause, stop])

  return {
    /** Whether auto-scroll is on, running or paused. */
    active: status !== 'off',
    running: status === 'running',
    pace,
    start,
    stop,
    pause,
    toggle,
    faster: () => step(1),
    slower: () => step(-1),
  }
}

export type AutoScroller = ReturnType<typeof useAutoScroll>

const BAR_BUTTON =
  'grid size-11 shrink-0 place-items-center rounded-full text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent disabled:opacity-35 eink:size-12 forced-colors:border forced-colors:border-[ButtonText]'

/**
 * Auto-scroll's controls, above the page bar while it is on: Pause or Play, Slower, the pace, Faster and Stop, each
 * 44px across. The pace is said politely as it changes.
 */
export function AutoScrollBar({ scroller }: { scroller: AutoScroller }) {
  const { t } = useLingui()
  if (!scroller.active) return null
  const { pace } = scroller
  return (
    <div
      data-chrome
      className="pointer-events-none fixed right-0 left-0 z-40 flex justify-center px-3 min-[900px]:rail-shown:left-[288px] min-[900px]:ask-open:right-[380px]"
      style={{ bottom: 'calc(var(--player-h) + 72px)' }}
    >
      <fieldset
        aria-label={t`Auto-scroll`}
        data-testid="reader-auto-scroll"
        className="pointer-events-auto m-0 flex min-w-0 items-center gap-0.5 rounded-full border border-r-line bg-r-paper/95 p-1 font-sans text-r-ink shadow-[0_12px_30px_-12px_rgba(9,13,27,.45)] backdrop-blur eink:bg-r-paper eink:shadow-none"
      >
        <button
          type="button"
          data-testid="reader-auto-scroll-toggle"
          aria-label={t({ message: 'Pause', comment: 'Pauses auto-scroll; pressed while it is paused' })}
          aria-pressed={!scroller.running}
          onClick={scroller.toggle}
          className={BAR_BUTTON}
        >
          {scroller.running ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}
        </button>
        <button
          type="button"
          data-testid="reader-auto-scroll-slower"
          aria-label={t({ message: 'Slower', comment: 'Makes auto-scroll move more slowly' })}
          onClick={scroller.slower}
          disabled={pace <= MIN_WPM}
          className={BAR_BUTTON}
        >
          <Minus className="size-5" aria-hidden />
        </button>
        <span
          data-testid="reader-auto-scroll-pace"
          aria-live="polite"
          className="min-w-[7.5rem] px-1 text-center text-[13px] tabular-nums"
        >
          {t`${pace} words a minute`}
        </span>
        <button
          type="button"
          data-testid="reader-auto-scroll-faster"
          aria-label={t({ message: 'Faster', comment: 'Makes auto-scroll move more quickly' })}
          onClick={scroller.faster}
          disabled={pace >= MAX_WPM}
          className={BAR_BUTTON}
        >
          <Plus className="size-5" aria-hidden />
        </button>
        <button
          type="button"
          data-testid="reader-auto-scroll-stop"
          aria-label={t`Stop auto-scroll`}
          onClick={scroller.stop}
          className={BAR_BUTTON}
        >
          <X className="size-5" aria-hidden />
        </button>
      </fieldset>
    </div>
  )
}
