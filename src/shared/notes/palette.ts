/**
 * The colours a note is drawn in. A stroke stores a palette id, not a colour, and each id has one shade for a light
 * page and one for a dark page, so the same note reads well on either.
 */

export const PEN_COLORS = ['ink', 'red', 'blue', 'green'] as const
export type PenColor = (typeof PEN_COLORS)[number]

export const HIGHLIGHTER_COLORS = ['yellow', 'green', 'pink'] as const
export type HighlighterColor = (typeof HIGHLIGHTER_COLORS)[number]

/** The page colour a note is drawn on. */
export const PAGE_COLORS = ['light', 'dark'] as const
export type PageColor = (typeof PAGE_COLORS)[number]

/** The reader's choice of page colour: Auto follows the site theme. */
export const PAGE_COLOR_CHOICES = ['auto', 'light', 'dark'] as const
export type PageColorChoice = (typeof PAGE_COLOR_CHOICES)[number]

type Shades = Record<PageColor, string>

const PEN_SHADES: Record<PenColor, Shades> = {
  ink: { light: '#1d1d1f', dark: '#f2f2f2' },
  red: { light: '#c62828', dark: '#ff8a80' },
  blue: { light: '#1556c0', dark: '#82b1ff' },
  green: { light: '#1b7a34', dark: '#69db7c' },
}

const HIGHLIGHTER_SHADES: Record<HighlighterColor, Shades> = {
  yellow: { light: '#ffd60a', dark: '#c9a800' },
  green: { light: '#5ee36d', dark: '#2f9e44' },
  pink: { light: '#ff7ac6', dark: '#c2257a' },
}

/** How opaque a highlighter stroke is drawn, so the grid and the pen show through it. */
export const HIGHLIGHTER_OPACITY: Record<PageColor, number> = { light: 0.38, dark: 0.45 }

const PAGE_SHADES: Record<PageColor, { paper: string; grid: string }> = {
  light: { paper: '#ffffff', grid: '#dde3ea' },
  dark: { paper: '#1e2024', grid: '#373b42' },
}

/** The paper and grid-line colours of a page. */
export const pageShades = (page: PageColor): { paper: string; grid: string } => PAGE_SHADES[page]

/** Which tool a stroke was drawn with, and its palette id: the two that decide its shade. */
export type Ink = { tool: 'pen'; color: PenColor } | { tool: 'highlighter'; color: HighlighterColor }

/** The shade `ink` is drawn in on a `page` page. */
export const inkShade = (ink: Ink, page: PageColor): string =>
  ink.tool === 'pen' ? PEN_SHADES[ink.color][page] : HIGHLIGHTER_SHADES[ink.color][page]

/** The page colour a choice comes to: Auto is dark when the site theme is. */
export function resolvePageColor(choice: PageColorChoice, siteIsDark: boolean): PageColor {
  if (choice !== 'auto') return choice
  return siteIsDark ? 'dark' : 'light'
}
