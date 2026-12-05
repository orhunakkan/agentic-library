import type { Direction } from './Page'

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
