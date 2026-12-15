import { removeItem, writeItem } from '~/client/lib/storage-keys'
import { blend, contrast, hexRgb, luminance, type Rgb } from '~/shared/lib/contrast'
import type { CustomColors } from '~/shared/sync/sync'
import { CUSTOM_TOKENS_KEY } from './prefs'

/** The reader's colour tokens, each set as `--r-<token>`, in the order app.css's theme blocks list them. */
export const THEME_TOKENS = [
  'page',
  'paper',
  'ink',
  'muted',
  'line',
  'emph',
  'gloss',
  'accent-default',
  'accent-warm',
  'hl-yellow',
  'hl-green',
  'hl-blue',
  'hl-pink',
  'hl-yellow-line',
  'hl-green-line',
  'hl-blue-line',
  'hl-pink-line',
  'speaking',
] as const

/** Each `--r-<token>` as an `R G B` triple. */
export type ThemeTokens = Record<(typeof THEME_TOKENS)[number], string>

/** The light theme's paper and ink. */
export const DEFAULT_CUSTOM: CustomColors = { paper: '#ffffff', ink: '#2a3450' }

/** The least contrast every text colour keeps on whatever is under it: WCAG AA for body text. */
export const TEXT_CONTRAST = 4.5

/** The least contrast a highlight drawn as a line keeps on the paper: WCAG 1.4.11's, for what isn't text. */
export const LINE_CONTRAST = 3

/** The least gap, in any one channel, that keeps a mark visibly apart from the paper or from another mark. */
export const VISIBLE_GAP = 20

/**
 * The opacities app.css paints colours at under text: a highlight, the sentence read aloud and its word over that,
 * and the strongest accent tint (a search hit, a hovered chip, and the custom theme's flash). custom-theme.test.ts
 * keeps them in step with app.css and the components.
 */
export const PAINT_ALPHAS = { highlight: 0.45, sentence: 0.35, word: 0.3, accentTint: 0.2 } as const

type Mark = 'hl-yellow' | 'hl-green' | 'hl-blue' | 'hl-pink' | 'speaking'
const HIGHLIGHT_MARKS = ['hl-yellow', 'hl-green', 'hl-blue', 'hl-pink'] as const

/** The light and dark themes' highlight and read-aloud colours in app.css, which custom-theme.test.ts keeps in step. */
const LIGHT_PALETTE: Record<Mark, Rgb> = {
  'hl-yellow': [250, 204, 21],
  'hl-green': [74, 222, 128],
  'hl-blue': [96, 165, 250],
  'hl-pink': [244, 114, 182],
  speaking: [139, 92, 246],
}
const DARK_PALETTE: Record<Mark, Rgb> = {
  'hl-yellow': [176, 136, 18],
  'hl-green': [44, 150, 88],
  'hl-blue': [56, 104, 204],
  'hl-pink': [184, 56, 128],
  speaking: [112, 150, 40],
}

type Line = `${(typeof HIGHLIGHT_MARKS)[number]}-line`

/** The light and dark themes' colours for a highlight drawn as a line, kept in step as the palettes are. */
const LIGHT_LINES: Record<Line, Rgb> = {
  'hl-yellow-line': [176, 124, 0],
  'hl-green-line': [22, 140, 70],
  'hl-blue-line': [37, 99, 235],
  'hl-pink-line': [206, 40, 124],
}
const DARK_LINES: Record<Line, Rgb> = {
  'hl-yellow-line': [234, 179, 8],
  'hl-green-line': [74, 200, 120],
  'hl-blue-line': [110, 168, 255],
  'hl-pink-line': [244, 114, 182],
}

/** The paper luminance at or above which the light theme's palette comes first, and below which the dark theme's does. */
const LIGHT_PAPER = 0.4

/** How finely a colour is moved toward another: in hundredths. */
const STEPS = 100

/** `from` moved `share` (0 to 1) of the way toward `toward`, in whole channels. */
const mix = (from: Rgb, toward: Rgb, share: number): Rgb => blend(toward, from, share).map(Math.round) as Rgb

const triple = (color: Rgb) => color.join(' ')

/** The widest gap between two colours in any one channel. */
export const channelGap = (first: Rgb, second: Rgb) =>
  Math.max(...first.map((channel, i) => Math.abs(channel - (second[i] as number))))

const readable = (text: Rgb, ...grounds: Rgb[]) => grounds.every((ground) => contrast(text, ground) >= TEXT_CONTRAST)

/**
 * The accent: the step from the paper toward the ink nearest the paper that still reads on the paper and the page,
 * and on its own tint, with the ink readable on that tint too. The ink itself would do for text, but a tint of the
 * ink under the ink costs the text its contrast.
 */
function accentFor(paper: Rgb, page: Rgb, ink: Rgb): Rgb {
  for (let step = 1; step <= STEPS; step++) {
    const accent = mix(paper, ink, step / STEPS)
    const tint = blend(accent, paper, PAINT_ALPHAS.accentTint)
    if (readable(accent, paper, page, tint) && readable(ink, tint)) return accent
  }
  return ink
}

/**
 * Each highlight and the read-aloud colour on this paper. Each starts from its own colour in the palette for the
 * paper's lightness, then the other palette's, then any colour in either and plain white and black, and takes the
 * first that, faded toward the paper by as little as it needs, keeps the ink readable on it and stays visibly apart
 * from the paper and from the highlights already chosen. The sentence read aloud and its word must also stay apart.
 */
function marks(paper: Rgb, ink: Rgb): Record<Mark, string> {
  const [first, second] =
    luminance(paper) >= LIGHT_PAPER ? [LIGHT_PALETTE, DARK_PALETTE] : [DARK_PALETTE, LIGHT_PALETTE]
  const anyColor: Rgb[] = [...Object.values(first), ...Object.values(second), [255, 255, 255], [0, 0, 0]]
  const highlightGrounds: Rgb[] = []

  /** Where `color` is painted as `mark`, if the ink reads on it and it shows; null otherwise. */
  const groundFor = (mark: Mark, color: Rgb): Rgb | null => {
    if (mark === 'speaking') {
      const sentence = blend(color, paper, PAINT_ALPHAS.sentence)
      const word = blend(color, sentence, PAINT_ALPHAS.word)
      const shows = channelGap(sentence, paper) > VISIBLE_GAP && channelGap(word, sentence) > VISIBLE_GAP
      return shows && readable(ink, sentence, word) ? sentence : null
    }
    const ground = blend(color, paper, PAINT_ALPHAS.highlight)
    const shows = [paper, ...highlightGrounds].every((other) => channelGap(ground, other) > VISIBLE_GAP)
    return shows && readable(ink, ground) ? ground : null
  }

  const pick = (mark: Mark): Rgb => {
    for (const base of [first[mark], second[mark], ...anyColor])
      for (let step = 0; step < STEPS; step++) {
        const color = mix(base, paper, step / STEPS)
        const ground = groundFor(mark, color)
        if (!ground) continue
        if (mark !== 'speaking') highlightGrounds.push(ground)
        return color
      }
    return paper
  }

  /** In order, so yellow keeps its own colour first and each later highlight stays apart from those before it. */
  const highlights = Object.fromEntries(HIGHLIGHT_MARKS.map((mark) => [mark, triple(pick(mark))])) as Record<
    (typeof HIGHLIGHT_MARKS)[number],
    string
  >
  return { ...highlights, speaking: triple(pick('speaking')) }
}

/**
 * Each highlight's colour as a line, under or through the text: its own in the palette for the paper's lightness, moved
 * toward the ink only as far as it takes to stand out on the paper, which the ink itself always does.
 */
function lines(paper: Rgb, ink: Rgb): Record<Line, string> {
  const palette = luminance(paper) >= LIGHT_PAPER ? LIGHT_LINES : DARK_LINES
  const lineFor = (base: Rgb): Rgb => {
    for (let step = 0; step < STEPS; step++) {
      const line = mix(base, ink, step / STEPS)
      if (contrast(line, paper) >= LINE_CONTRAST) return line
    }
    return ink
  }
  return Object.fromEntries(Object.entries(palette).map(([name, base]) => [name, triple(lineFor(base))])) as Record<
    Line,
    string
  >
}

/**
 * Every reader token from a paper and ink at least MIN_CUSTOM_CONTRAST apart. The page and lines are the paper tinted
 * toward the ink, muted text the ink faded toward the paper, and each falls back to the plain colour where the tint
 * would cost readability. Emphasis is the ink; glosses and both accents are `accentFor`'s colour. Highlights and the
 * read-aloud colour are as `marks` picks them, and highlights drawn as a line as `lines` does.
 */
export function customTokens(colors: CustomColors): ThemeTokens {
  const paper = hexRgb(colors.paper)
  const ink = hexRgb(colors.ink)
  const tintedPage = mix(paper, ink, 0.05)
  const page = readable(ink, tintedPage) ? tintedPage : paper
  const fadedInk = mix(ink, paper, 0.3)
  const muted = readable(fadedInk, paper, page) ? fadedInk : ink
  const accent = triple(accentFor(paper, page, ink))
  const { speaking, ...highlights } = marks(paper, ink)
  return {
    page: triple(page),
    paper: triple(paper),
    ink: triple(ink),
    muted: triple(muted),
    line: triple(mix(paper, ink, 0.18)),
    emph: triple(ink),
    gloss: accent,
    'accent-default': accent,
    'accent-warm': accent,
    ...highlights,
    ...lines(paper, ink),
    speaking,
  }
}

/** The tokens a custom theme sets inline, or null for any other theme, whose app.css block applies as it is. */
export function inlineTokens(prefs: { theme: string; custom: CustomColors | null }): ThemeTokens | null {
  return prefs.theme === 'custom' ? customTokens(prefs.custom ?? DEFAULT_CUSTOM) : null
}

/**
 * Keeps a custom theme's tokens for the boot script to copy onto the page before the next load draws, or takes them
 * away for any other theme. The reader's settings and a sync that brings new ones both call it.
 */
export function rememberCustomTokens(storage: Storage | null, tokens: ThemeTokens | null): void {
  if (tokens) writeItem(storage, CUSTOM_TOKENS_KEY, JSON.stringify(tokens))
  else removeItem(storage, CUSTOM_TOKENS_KEY)
}
