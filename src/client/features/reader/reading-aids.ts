import { MAX_WPM, MIN_WPM } from './reading-speed'

/** The reading ruler's clear band, in lines of the book's text. */
const RULER_LINES = 1.6

/**
 * The reading ruler's clear band, in viewport pixels, centred on `at` and kept inside the free band `view`, which it
 * fills when that is shorter than the band. Over vertical text it is measured across: `top` is then its left edge and
 * `bottom` its right.
 */
export function rulerBand(
  at: number,
  lineHeight: number,
  view: { top: number; bottom: number },
): { top: number; bottom: number } {
  const height = Math.min(RULER_LINES * lineHeight, view.bottom - view.top)
  const top = Math.min(Math.max(at - height / 2, view.top), view.bottom - height)
  return { top, bottom: top + height }
}

/** Where auto-scroll's pace is kept on this device, in words per minute. */
export const AUTO_SCROLL_KEY = 'auto-scroll-wpm'
/** Auto-scroll's pace before the reader's own is known. */
const FIRST_PACE = 220
/** How much faster or slower one press makes the pace. */
const PACE_STEP = 0.1
/** The fewest words a page is taken to hold for each of its pixels, so a page of pictures doesn't fly past. */
const MIN_WORDS_PER_PX = 1 / 20

const withinPace = (wpm: number) => Math.min(MAX_WPM, Math.max(MIN_WPM, wpm))
const toTen = (wpm: number) => Math.round(wpm / 10) * 10

/** Auto-scroll's pace: the one saved last, else the reader's learnt one to the nearest 10, else 220, within limits. */
export function autoScrollPace(saved: string | null, learnt: number | null): number {
  const kept = saved ? Number(saved) : Number.NaN
  if (Number.isFinite(kept) && kept > 0) return withinPace(kept)
  if (learnt !== null && Number.isFinite(learnt) && learnt > 0) return withinPace(toTen(learnt))
  return FIRST_PACE
}

/** A pace 10% slower or faster, rounded to 10, within the limits. */
export function stepPace(wpm: number, direction: 1 | -1): number {
  return withinPace(toTen(wpm * (1 + direction * PACE_STEP)))
}

/** How many pixels a second move `wpm` words through a page `pageWords` words and `pageHeight` px tall. */
export function scrollSpeed(wpm: number, pageWords: number, pageHeight: number): number {
  const words = Math.max(pageWords, pageHeight * MIN_WORDS_PER_PX)
  return words > 0 ? (wpm / 60) * (pageHeight / words) : 0
}
