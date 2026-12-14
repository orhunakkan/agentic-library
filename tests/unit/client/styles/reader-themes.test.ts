import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { blend, contrast, type Rgb } from '~/shared/lib/contrast'
import { READER_THEMES } from '~/shared/sync/sync'

const css = readFileSync('src/client/styles/app.css', 'utf8')

/** The declarations of the first rule in app.css that starts with `selector {` on a line of its own. */
function block(selector: string): string {
  const at = css.indexOf(`\n${selector} {`)
  if (at < 0) throw new Error(`no ${selector} rule in app.css`)
  return css.slice(at, css.indexOf('}', at))
}

function token(declarations: string, name: string): Rgb {
  const match = new RegExp(`--${name}:\\s*(\\d+) (\\d+) (\\d+);`).exec(declarations)
  if (!match) throw new Error(`no --${name}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

const READER_TEXT = ['r-ink', 'r-muted', 'r-emph', 'r-accent-default', 'r-accent-warm'] as const
const ACCENTS = ['r-accent-default', 'r-accent-warm'] as const
/** The high-contrast themes, held to WCAG's enhanced contrast (AAA) rather than the 4.5:1 of the others. */
const CONTRAST_THEMES = READER_THEMES.filter((theme) => theme.startsWith('contrast-'))

/** The opacity a highlight colour is painted at, from its `::highlight(hl-…)` rule. */
function highlightAlpha(color: string): number {
  const match = new RegExp(
    `::highlight\\(hl-${color}\\)\\s*\\{[^}]*rgb\\(var\\(--r-hl-${color}\\) / ([\\d.]+)\\)`,
  ).exec(css)
  if (!match) throw new Error(`no ::highlight(hl-${color}) rule`)
  return Number(match[1])
}

describe('the reader themes', () => {
  for (const theme of READER_THEMES) {
    const declarations = block(`:root[data-reader-theme="${theme}"]`)

    it(`keep every text colour at 4.5:1 or better on the page and the paper in the ${theme} theme`, () => {
      for (const ground of ['r-page', 'r-paper'] as const)
        for (const text of READER_TEXT)
          expect(
            contrast(token(declarations, text), token(declarations, ground)),
            `${theme} --${text} on --${ground}`,
          ).toBeGreaterThanOrEqual(4.5)
    })

    it(`keep the paper at 4.5:1 or better on both accents, as the chosen settings tile shows it, in the ${theme} theme`, () => {
      for (const accent of ACCENTS)
        expect(
          contrast(token(declarations, 'r-paper'), token(declarations, accent)),
          `${theme} --r-paper on --${accent}`,
        ).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('the high-contrast reader themes', () => {
  it('are black on white and white on black', () => {
    expect(CONTRAST_THEMES).toEqual(['contrast-light', 'contrast-dark'])
  })

  for (const theme of CONTRAST_THEMES) {
    const declarations = block(`:root[data-reader-theme="${theme}"]`)

    it(`keep every text colour at 7:1 or better on the page and the paper in the ${theme} theme`, () => {
      for (const ground of ['r-page', 'r-paper'] as const)
        for (const text of READER_TEXT)
          expect(
            contrast(token(declarations, text), token(declarations, ground)),
            `${theme} --${text} on --${ground}`,
          ).toBeGreaterThanOrEqual(7)
    })

    it(`keep lines at 3:1 or better on the page and the paper in the ${theme} theme`, () => {
      for (const ground of ['r-page', 'r-paper'] as const)
        expect(
          contrast(token(declarations, 'r-line'), token(declarations, ground)),
          `${theme} --r-line on --${ground}`,
        ).toBeGreaterThanOrEqual(3)
    })

    it(`keep the paper at 7:1 or better on both accents in the ${theme} theme`, () => {
      for (const accent of ACCENTS)
        expect(
          contrast(token(declarations, 'r-paper'), token(declarations, accent)),
          `${theme} --r-paper on --${accent}`,
        ).toBeGreaterThanOrEqual(7)
    })

    it(`keep the ink at 7:1 or better on every highlight colour in the ${theme} theme`, () => {
      const paper = token(declarations, 'r-paper')
      for (const color of HIGHLIGHT_COLORS) {
        const ground = blend(token(declarations, `r-hl-${color}`), paper, highlightAlpha(color))
        expect(contrast(token(declarations, 'r-ink'), ground), `${theme} --r-ink on ${color}`).toBeGreaterThanOrEqual(7)
      }
    })
  }
})

describe('the e-ink display', () => {
  const declarations = block(':root[data-reader-eink="on"]')
  const names = (rule: string) => [...rule.matchAll(/--(r-[\w-]+):/g)].map((match) => match[1] ?? '')

  it('sets every token the light theme sets, so no theme’s colour shows through', () => {
    expect(names(declarations).sort()).toEqual(names(block(':root[data-reader-theme="light"]')).sort())
  })

  it('comes after every theme block, so it wins over each of them', () => {
    const at = css.indexOf('\n:root[data-reader-eink="on"] {')
    for (const theme of READER_THEMES)
      expect(css.lastIndexOf(`:root[data-reader-theme="${theme}"] {`), theme).toBeLessThan(at)
  })

  it('is pure black on white: white paper, page and highlights, and every other token black', () => {
    const white: Rgb = [255, 255, 255]
    for (const name of ['r-page', 'r-paper', 'r-hl-yellow', 'r-hl-green', 'r-hl-blue', 'r-hl-pink'])
      expect(token(declarations, name), name).toEqual(white)
    for (const name of names(declarations).filter((name) => !/^r-(page|paper|hl-)/.test(name)))
      expect(token(declarations, name), name).toEqual([0, 0, 0])
    for (const text of READER_TEXT) expect(contrast(token(declarations, text), white), text).toBe(21)
  })
})

describe('the site themes', () => {
  for (const [theme, selector] of [
    ['light', ':root'],
    ['dark', '.dark'],
  ] as const) {
    it(`keep body, muted, subtle and accent text at 4.5:1 or better on every background in the ${theme} theme`, () => {
      const declarations = block(selector)
      for (const ground of ['c-page', 'c-surface', 'c-inset'] as const)
        for (const text of ['c-body', 'c-muted', 'c-subtle', 'c-accent'] as const)
          expect(
            contrast(token(declarations, text), token(declarations, ground)),
            `${theme} --${text} on --${ground}`,
          ).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('leave --c-faint out of text, as it is too faint to read', () => {
    const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(tsx?|css)$/.test(name))
      .map((name) => join('src', name))
    const users = sources.filter((file) => /\btext-faint\b/.test(readFileSync(file, 'utf8')))
    expect(users).toEqual([])
  })
})
