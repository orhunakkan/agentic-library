import type { TextDirection } from '~/shared/content/direction'
import type { Direction } from './Page'

/**
 * Where a key press is typing, or belongs to a dialog or an open menu, rather than to the page. A menu opened from a
 * panel beside the page is drawn outside the panel, so it is named here.
 */
export const TYPING_OR_DIALOG =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], dialog, [role="menu"]'

/** What Space presses when it has focus, so Space is left to it. */
export const PRESSABLE = 'button, a, summary, [role="button"], [role="slider"], [role="tab"]'

/** The Ask and Notes panels beside the page, where the screen keys scroll the panel and not the book. */
export const SIDE_PANEL = 'aside'

/** The parts of a `KeyboardEvent` that decide whether it moves the page. */
export type PageKey = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'>

/** Which of the reader's overlays are open. Any of them takes the keys from the page. */
export interface ReaderOverlays {
  settings: boolean
  contents: boolean
  footnote: boolean
  askSheet: boolean
  popover: boolean
  lookup: boolean
  picture: boolean
  runCode: boolean
  speedReading: boolean
}

/** How far a key, a tap or a swipe moves: a whole page, or one screen of the page and then the next page. */
export interface PageStep {
  direction: Direction
  by: 'page' | 'screen'
}

/**
 * How far a key moves the page, or `null` when the key is left to the browser: the arrows turn a whole page, the one
 * pointing the way the book's pages go turning forward, so ArrowLeft is next in a right-to-left book; and PageDown,
 * PageUp, Space and Shift+Space, which mean forward and back in any book, move a screen in the pages layout. A
 * modifier other than Shift with Space, an open overlay or a focused field keeps every key; Space is left to a focused
 * button or link, and the screen keys to the panels beside the page.
 */
export function keyStep(
  press: PageKey,
  overlays: ReaderOverlays,
  { layout, progression }: { layout: 'pages' | 'scroll'; progression: TextDirection },
): PageStep | null {
  const space = press.key === ' '
  if (press.altKey || press.ctrlKey || press.metaKey || (press.shiftKey && !space)) return null
  if (Object.values(overlays).some(Boolean)) return null
  const target = press.target as HTMLElement | null
  if (target?.closest(TYPING_OR_DIALOG)) return null
  const forward = progression === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
  const back = progression === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
  if (press.key === forward) return { direction: 'next', by: 'page' }
  if (press.key === back) return { direction: 'prev', by: 'page' }
  if (layout === 'scroll' || target?.closest(SIDE_PANEL) || (space && target?.closest(PRESSABLE))) return null
  if (press.key === 'PageDown' || (space && !press.shiftKey)) return { direction: 'next', by: 'screen' }
  if (press.key === 'PageUp' || space) return { direction: 'prev', by: 'screen' }
  return null
}
