import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  channelGap,
  customTokens,
  DEFAULT_CUSTOM,
  inlineTokens,
  LINE_CONTRAST,
  PAINT_ALPHAS,
  rememberCustomTokens,
  TEXT_CONTRAST,
  THEME_TOKENS,
  type ThemeTokens,
  VISIBLE_GAP,
} from '~/client/features/reader/custom-theme'
import { CUSTOM_TOKENS_KEY } from '~/client/features/reader/prefs'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { blend, contrast, hexRgb, luminance, type Rgb } from '~/shared/lib/contrast'
import { type CustomColors, MIN_CUSTOM_CONTRAST, parseCustomColors } from '~/shared/sync/sync'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const css = readFileSync('src/client/styles/app.css', 'utf8')

/** The `--r-<token>` triple a theme's block in app.css gives. */
function cssToken(theme: string, token: string): string {
  const at = css.indexOf(`\n:root[data-reader-theme="${theme}"] {`)
  const block = css.slice(at, css.indexOf('}', at))
  const match = new RegExp(`--r-${token}:\\s*(\\d+ \\d+ \\d+);`).exec(block)
  if (!match?.[1]) throw new Error(`no --r-${token} in ${theme}`)
  return match[1]
}

const rgb = (triple: string) => triple.split(' ').map(Number) as Rgb
const hex = (color: Rgb) => `#${color.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/** The opacity the first rule in app.css matching `selector` paints `--r-<token>` at. */
function paintAlpha(selector: string, token: string): number {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no ${selector} rule`)
  const match = new RegExp(`rgb\\(var\\(--r-${token}\\) / ([\\d.]+)\\)`).exec(css.slice(at, css.indexOf('}', at)))
  if (!match) throw new Error(`no --r-${token} in ${selector}`)
  return Number(match[1])
}

/**
 * Every rule the built-in themes are held to, by reader-themes.test.ts and colors.test.ts, and the accent tints under
 * text, as broken rules named for what fails; none for a theme that keeps them all.
 */
function brokenRules(tokens: ThemeTokens): string[] {
  const color = (token: (typeof THEME_TOKENS)[number]) => rgb(tokens[token])
  const paper = color('paper')
  const ink = color('ink')
  const broken: string[] = []
  const atLeast = (name: string, ratio: number) => {
    if (ratio < TEXT_CONTRAST) broken.push(`${name} at ${ratio.toFixed(2)}:1`)
  }
  const apart = (name: string, first: Rgb, second: Rgb) => {
    if (channelGap(first, second) <= VISIBLE_GAP) broken.push(`${name} only ${channelGap(first, second)} apart`)
  }

  for (const ground of ['page', 'paper'] as const)
    for (const text of ['ink', 'muted', 'emph', 'accent-default', 'accent-warm'] as const)
      atLeast(`--r-${text} on --r-${ground}`, contrast(color(text), color(ground)))
  for (const accent of ['accent-default', 'accent-warm'] as const)
    atLeast(`the paper on --r-${accent}`, contrast(paper, color(accent)))

  const highlights = HIGHLIGHT_COLORS.map((name) => blend(color(`hl-${name}`), paper, PAINT_ALPHAS.highlight))
  for (const [i, ground] of highlights.entries()) {
    atLeast(`the ink on ${HIGHLIGHT_COLORS[i]}`, contrast(ink, ground))
    apart(`${HIGHLIGHT_COLORS[i]} and the paper`, ground, paper)
    for (const [j, other] of highlights.slice(i + 1).entries())
      apart(`${HIGHLIGHT_COLORS[i]} and ${HIGHLIGHT_COLORS[i + 1 + j]}`, ground, other)
  }

  const lines = HIGHLIGHT_COLORS.map((name) => color(`hl-${name}-line`))
  for (const [i, line] of lines.entries()) {
    const ratio = contrast(line, paper)
    if (ratio < LINE_CONTRAST) broken.push(`the ${HIGHLIGHT_COLORS[i]} line at ${ratio.toFixed(2)}:1`)
    for (const [j, other] of lines.slice(i + 1).entries())
      apart(`the ${HIGHLIGHT_COLORS[i]} and ${HIGHLIGHT_COLORS[i + 1 + j]} lines`, line, other)
  }

  const sentence = blend(color('speaking'), paper, PAINT_ALPHAS.sentence)
  const word = blend(color('speaking'), sentence, PAINT_ALPHAS.word)
  atLeast('the ink on the sentence read aloud', contrast(ink, sentence))
  atLeast('the ink on the word read aloud', contrast(ink, word))
  apart('the sentence read aloud and the paper', sentence, paper)
  apart('the word read aloud and its sentence', word, sentence)

  for (const token of ['accent-default', 'accent-warm', 'gloss'] as const) {
    const tint = blend(color(token), paper, PAINT_ALPHAS.accentTint)
    atLeast(`the ink on a tint of --r-${token}`, contrast(ink, tint))
    if (token !== 'gloss') atLeast(`--r-${token} on its own tint`, contrast(color(token), tint))
  }
  return broken
}

/** Pairs a reader might choose: dark on light, light on dark, saturated, and some only just over the minimum. */
const PAIRS: CustomColors[] = [
  DEFAULT_CUSTOM,
  { paper: '#ffffff', ink: '#000000' },
  { paper: '#000000', ink: '#ffffff' },
  { paper: '#fdf6e3', ink: '#073642' },
  { paper: '#002b36', ink: '#eee8d5' },
  { paper: '#f5f0dc', ink: '#3b2f1e' },
  { paper: '#1e1e1e', ink: '#d4d4d4' },
  { paper: '#000000', ink: '#ffff00' },
  { paper: '#000080', ink: '#ffffff' },
  { paper: '#ffff00', ink: '#000000' },
  { paper: '#ffe4e1', ink: '#8b0000' },
  { paper: '#e0ffe0', ink: '#004000' },
  { paper: '#003300', ink: '#66ff66' },
  { paper: '#00ffff', ink: '#000080' },
  { paper: '#ffd700', ink: '#4a3200' },
  { paper: '#2b2b2b', ink: '#cfcf8f' },
  { paper: '#ffffff', ink: '#545454' },
  { paper: '#535353', ink: '#ffffff' },
  { paper: '#000000', ink: '#9e9e9e' },
  { paper: '#ffffff', ink: '#a80000' },
  { paper: '#31bd57', ink: '#000000' },
]

describe('customTokens', () => {
  it('starts from the light theme’s paper and ink', () => {
    expect(DEFAULT_CUSTOM).toEqual({ paper: '#ffffff', ink: '#2a3450' })
    expect(rgb(cssToken('light', 'paper'))).toEqual(hexRgb(DEFAULT_CUSTOM.paper))
    expect(rgb(cssToken('light', 'ink'))).toEqual(hexRgb(DEFAULT_CUSTOM.ink))
  })

  it('is tested on pairs the settings accept only', () => {
    for (const pair of PAIRS) expect(parseCustomColors(pair), JSON.stringify(pair)).toEqual(pair)
  })

  it('paints with the opacities app.css gives highlights, the read-aloud marks, glosses and the custom flash', () => {
    for (const color of HIGHLIGHT_COLORS)
      expect(paintAlpha(`::highlight(hl-${color})`, `hl-${color}`)).toBe(PAINT_ALPHAS.highlight)
    expect(paintAlpha('::highlight(ra-sentence)', 'speaking')).toBe(PAINT_ALPHAS.sentence)
    expect(paintAlpha('::highlight(ra-word)', 'speaking')).toBe(PAINT_ALPHAS.word)
    expect(paintAlpha('.gloss[aria-expanded="true"]', 'gloss')).toBeLessThanOrEqual(PAINT_ALPHAS.accentTint)
    expect(paintAlpha(':root[data-reader-theme="custom"] ::highlight(hl-flash)', 'accent')).toBe(
      PAINT_ALPHAS.accentTint,
    )
  })

  it('tints with the accent no more strongly than the theme is checked at, anywhere in the app', () => {
    const sources = readdirSync('src/client', { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => readFileSync(join('src/client', name), 'utf8'))
    const tints = sources.flatMap((source) =>
      [...source.matchAll(/\bbg-r-(?:accent|gloss)\/(\d+)\b/g)].map((match) => Number(match[1]) / 100),
    )
    expect(tints.length).toBeGreaterThan(0)
    for (const tint of tints) expect(tint).toBeLessThanOrEqual(PAINT_ALPHAS.accentTint)
  })

  for (const pair of PAIRS) {
    const tokens = customTokens(pair)

    it(`gives every token as an R G B triple for ${pair.ink} on ${pair.paper}`, () => {
      expect(Object.keys(tokens)).toEqual([...THEME_TOKENS])
      for (const token of THEME_TOKENS) {
        expect(tokens[token], token).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/)
        for (const channel of rgb(tokens[token])) expect(channel, token).toBeLessThanOrEqual(255)
      }
    })

    it(`keeps every text readable, and every mark readable and in sight, for ${pair.ink} on ${pair.paper}`, () => {
      expect(brokenRules(tokens)).toEqual([])
    })
  }

  it('keeps every rule on two thousand random pairs at or over the minimum', () => {
    let seed = 174
    const channel = () => {
      seed = (seed * 16807) % 2147483647
      return Math.floor((seed / 2147483647) * 256)
    }
    const failures: string[] = []
    for (let tried = 0; tried < 2000; ) {
      const paper: Rgb = [channel(), channel(), channel()]
      const ink: Rgb = [channel(), channel(), channel()]
      if (contrast(paper, ink) < MIN_CUSTOM_CONTRAST) continue
      tried++
      const broken = brokenRules(customTokens({ paper: hex(paper), ink: hex(ink) }))
      if (broken.length) failures.push(`${hex(ink)} on ${hex(paper)}: ${broken.join(', ')}`)
    }
    expect(failures).toEqual([])
  })

  it('uses the chosen paper and ink as they are, and the ink for emphasis', () => {
    const tokens = customTokens({ paper: '#fdf6e3', ink: '#073642' })
    expect(tokens.paper).toBe('253 246 227')
    expect(tokens.ink).toBe('7 54 66')
    expect(tokens.emph).toBe(tokens.ink)
  })

  it('draws glosses and both accents in one colour between the paper and the ink', () => {
    const tokens = customTokens({ paper: '#ffffff', ink: '#000000' })
    expect(tokens['accent-warm']).toBe(tokens['accent-default'])
    expect(tokens.gloss).toBe(tokens['accent-default'])
    const accent = rgb(tokens['accent-default'])
    expect(new Set(accent).size).toBe(1)
    expect(accent[0]).toBeGreaterThan(0)
    expect(accent[0]).toBeLessThan(255)
  })

  it('mixes the page 5% and the lines 18% from the paper toward the ink', () => {
    const tokens = customTokens({ paper: '#ffffff', ink: '#000000' })
    expect(tokens.page).toBe('242 242 242')
    expect(tokens.line).toBe('209 209 209')
  })

  it('mixes muted text 30% from the ink toward the paper, when that stays readable', () => {
    expect(customTokens({ paper: '#ffffff', ink: '#000000' }).muted).toBe('77 77 77')
  })

  it('falls back to the ink for muted text on a pair near the minimum', () => {
    const tokens = customTokens({ paper: '#ffffff', ink: '#545454' })
    expect(tokens.muted).toBe(tokens.ink)
  })

  it('falls back to the paper for the page when the tint would leave the ink under 4.5:1', () => {
    /** No pair the settings accept is that close, so this is the derivation's own guard, on a pair it never gets. */
    const tokens = customTokens({ paper: '#ffffff', ink: '#767676' })
    expect(tokens.page).toBe(tokens.paper)
  })

  it('keeps the light theme’s highlights and read-aloud colour on a light paper, and the dark theme’s on a dark one', () => {
    const marks = [
      ...HIGHLIGHT_COLORS.flatMap((color) => [`hl-${color}`, `hl-${color}-line`] as const),
      'speaking',
    ] as const
    const light = customTokens({ paper: '#fdf6e3', ink: '#073642' })
    const dark = customTokens({ paper: '#002b36', ink: '#eee8d5' })
    for (const token of marks) {
      expect(light[token], token).toBe(cssToken('light', token))
      expect(dark[token], token).toBe(cssToken('dark', token))
    }
  })

  it('switches palettes at a paper luminance of 0.4', () => {
    const grey = (level: number) => `#${level.toString(16).padStart(2, '0').repeat(3)}`
    /** The greys either side of 0.4: #aaaaaa is at 0.402 and #a9a9a9 at 0.397. */
    expect(luminance(hexRgb(grey(0xaa)))).toBeGreaterThanOrEqual(0.4)
    expect(luminance(hexRgb(grey(0xa9)))).toBeLessThan(0.4)
    expect(customTokens({ paper: grey(0xaa), ink: '#000000' })['hl-yellow']).toBe(cssToken('light', 'hl-yellow'))
    expect(customTokens({ paper: grey(0xa9), ink: '#000000' })['hl-yellow']).toBe(cssToken('dark', 'hl-yellow'))
  })

  it('moves a line toward the ink only as far as it takes to stand out on the paper', () => {
    /** A mid grey, which the light theme's yellow line is too close to: 3:1 is the least a line needs. */
    const tokens = customTokens({ paper: '#aaaaaa', ink: '#000000' })
    const line = rgb(tokens['hl-yellow-line'])
    expect(tokens['hl-yellow-line']).not.toBe(cssToken('light', 'hl-yellow-line'))
    expect(contrast(line, hexRgb('#aaaaaa'))).toBeGreaterThanOrEqual(3)
    expect(contrast(line, hexRgb('#aaaaaa'))).toBeLessThan(3.2)
  })

  it('borrows another colour for a highlight that would vanish into a paper of its own colour', () => {
    const tokens = customTokens({ paper: '#31bd57', ink: '#000000' })
    expect(tokens['hl-green']).not.toBe(cssToken('dark', 'hl-green'))
    expect(tokens['hl-green']).not.toBe(cssToken('light', 'hl-green'))
    expect(brokenRules(tokens)).toEqual([])
  })
})

describe('inlineTokens', () => {
  it('derives the custom theme’s tokens, from the light theme’s pair when none was chosen', () => {
    const custom = { paper: '#fdf6e3', ink: '#073642' }
    expect(inlineTokens({ theme: 'custom', custom })).toEqual(customTokens(custom))
    expect(inlineTokens({ theme: 'custom', custom: null })).toEqual(customTokens(DEFAULT_CUSTOM))
  })

  it('is none for any other theme, whose app.css block applies', () => {
    expect(inlineTokens({ theme: 'sepia', custom: { paper: '#fdf6e3', ink: '#073642' } })).toBeNull()
  })
})

describe('rememberCustomTokens', () => {
  it('stores the tokens for the boot script, and takes them away when there are none', () => {
    const storage = memoryStorage()
    const tokens = customTokens(DEFAULT_CUSTOM)
    rememberCustomTokens(storage, tokens)
    expect(JSON.parse(storage.getItem(CUSTOM_TOKENS_KEY) ?? 'null')).toEqual(tokens)
    rememberCustomTokens(storage, null)
    expect(storage.getItem(CUSTOM_TOKENS_KEY)).toBeNull()
  })
})
