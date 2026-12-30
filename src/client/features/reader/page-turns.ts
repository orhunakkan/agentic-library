import type { TextDirection } from '~/shared/content/direction'
import type { Direction, Turn } from './Page'

/** The page's top and bottom and the part of the window the bars leave free, all in viewport pixels. */
export interface ScreenBand {
  pageTop: number
  pageBottom: number
  viewTop: number
  viewBottom: number
}

/** Scroll the window by `by` pixels, down when positive, or turn to the next or previous page. */
export type ScreenMove = { kind: 'scroll'; by: number } | { kind: 'turn' }

/** How close the page's end must come to the window's edge, in pixels, before a step turns instead of scrolling. */
const END_SLACK = 8
/** The share of a screen kept in view after a step, so the last lines read are still there. */
const KEEP = 0.1

/**
 * One screen forward or back through a page taller than the window: scroll by the free height less a tenth, never
 * past the page's end, and turn once that end is in view.
 */
export function screenStep(direction: Direction, band: ScreenBand): ScreenMove {
  const screen = (band.viewBottom - band.viewTop) * (1 - KEEP)
  if (direction === 'next') {
    const below = band.pageBottom - band.viewBottom
    return below > END_SLACK ? { kind: 'scroll', by: Math.min(screen, below) } : { kind: 'turn' }
  }
  const above = band.viewTop - band.pageTop
  return above > END_SLACK ? { kind: 'scroll', by: -Math.min(screen, above) } : { kind: 'turn' }
}

/** The share of the screen's width, from either edge, where a tap steps back or forward. */
const TAP_EDGE = 0.3

/**
 * Which way a tap at `x` across a screen `width` wide steps: back on the left edge and forward on the right, the other
 * way round in a right-to-left book; none in the middle.
 */
export function tapZone(x: number, width: number, progression: TextDirection): Direction | null {
  const [left, right]: [Direction, Direction] = progression === 'rtl' ? ['next', 'prev'] : ['prev', 'next']
  if (x < TAP_EDGE * width) return left
  if (x > (1 - TAP_EDGE) * width) return right
  return null
}

/** Which way a swipe `dx` pixels across turns: forward against the way the book's lines run, as a page is pushed. */
export function swipeDirection(dx: number, progression: TextDirection): Direction {
  const swipedLeft = dx < 0
  if (progression === 'rtl') return swipedLeft ? 'prev' : 'next'
  return swipedLeft ? 'next' : 'prev'
}

/**
 * The page's turn animation: the next page comes in from the side the book's lines end, the right in a left-to-right
 * book and the left in a right-to-left one, and the old page leaves the other way. A jump fades either way.
 */
export function turnVariants(progression: TextDirection) {
  const side = progression === 'rtl' ? -1 : 1
  const signFor = (turn: Exclude<Turn, 'fade'>) => side * (turn === 'forward' ? 1 : -1)
  return {
    enter: (turn: Turn) => {
      if (turn === 'fade') return { opacity: 0, y: 14 }
      return { opacity: 0, x: signFor(turn) * 28 }
    },
    center: {
      opacity: 1,
      x: 0,
      y: 0,
      rotateY: 0,
      scale: 1,
      transition: { duration: 0.34, ease: [0.2, 0.72, 0.28, 1] as const },
    },
    exit: (turn: Turn) => {
      if (turn === 'fade') return { opacity: 0, transition: { duration: 0.14 } }
      const sign = signFor(turn)
      return {
        opacity: 0.22,
        rotateY: sign * -6,
        x: sign * -14,
        scale: 0.98,
        transition: { duration: 0.2, ease: 'easeIn' as const },
      }
    },
  }
}
