import { WORDS_PER_MINUTE } from '~/shared/articles/read-time'
import type { NavTarget } from '~/shared/content/navigation'
import { isObject } from '~/shared/lib/json-shape'

/**
 * The reader's own reading speed, learnt on this device from the pages they read and kept only here: it is never sent
 * to the server. A page counts when the reader turns forward to the next page, it holds at least MIN_PAGE_WORDS, and
 * the time it was visible gives a speed between MIN_WPM and MAX_WPM. A page during which anything played or moved the
 * page (read aloud, an audiobook, auto-scroll, speed reading) counts not at all.
 */
export const SPEED_KEY = 'reading-speed'
export const MAX_SAMPLES = 50
export const MIN_SAMPLES = 5
export const MIN_PAGE_WORDS = 100
export const MIN_WPM = 80
export const MAX_WPM = 1000

/** A page read: its words, and the seconds it was visible with nothing playing. */
export interface SpeedSample {
  words: number
  seconds: number
}

const isPositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

export function parseSpeed(raw: string | null): SpeedSample[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? '')
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((item: unknown) =>
    isObject(item) && isPositive(item.words) && isPositive(item.seconds)
      ? [{ words: item.words, seconds: item.seconds }]
      : [],
  )
}

/** The samples with this one added as the newest, or the same list when the page doesn't count. */
export function addSample(samples: SpeedSample[], sample: SpeedSample): SpeedSample[] {
  if (sample.words < MIN_PAGE_WORDS || sample.seconds <= 0) return samples
  const speed = sample.words / (sample.seconds / 60)
  if (speed < MIN_WPM || speed > MAX_WPM) return samples
  return [...samples, sample].slice(-MAX_SAMPLES)
}

export function wordsPerMinute(samples: readonly SpeedSample[]): number {
  if (samples.length < MIN_SAMPLES) return WORDS_PER_MINUTE
  const words = samples.reduce((sum, s) => sum + s.words, 0)
  const seconds = samples.reduce((sum, s) => sum + s.seconds, 0)
  return words / (seconds / 60)
}

/** Where a forward turn from this page leads: the next page, or the next chapter's first. */
export function nextPageHref(next: NavTarget): string | null {
  return next.kind === 'page' || next.kind === 'chapter' ? next.href : null
}

export interface ShownPage {
  href: string
  words: number
  nextHref: string | null
}

export interface PageTimer {
  /** Shows a page; gives the page shown before, with its time, when this one is the page after it. */
  show: (page: ShownPage) => SpeedSample | null
  setVisible: (visible: boolean) => void
  setPaused: (paused: boolean) => void
}

export function createPageTimer({ now }: { now: () => number }): PageTimer {
  let current: ShownPage | null = null
  let visible = true
  let paused = false
  /**
   * Whether something played or moved the page while the current page showed: its words were then not all the
   * reader's own, so it teaches nothing.
   */
  let tainted = false
  let shownMs = 0
  let runningSince: number | null = null

  const stop = () => {
    if (runningSince !== null) shownMs += now() - runningSince
    runningSince = null
  }
  const start = () => {
    if (current && visible && !paused) runningSince = now()
  }

  return {
    show: (page) => {
      if (current?.href === page.href) {
        current = page
        return null
      }
      stop()
      const sample =
        current && !tainted && page.href === current.nextHref ? { words: current.words, seconds: shownMs / 1000 } : null
      current = page
      tainted = paused
      shownMs = 0
      start()
      return sample
    },
    setVisible: (next) => {
      stop()
      visible = next
      start()
    },
    setPaused: (next) => {
      stop()
      paused = next
      if (next) tainted = true
      start()
    },
  }
}
