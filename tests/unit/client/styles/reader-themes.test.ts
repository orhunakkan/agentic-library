import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, type Rgb } from '../../../support/shared/contrast'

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

const READER_THEMES = ['light', 'sepia', 'dark'] as const
const READER_TEXT = ['r-ink', 'r-muted', 'r-emph', 'r-accent-default', 'r-accent-warm'] as const
const ACCENTS = ['r-accent-default', 'r-accent-warm'] as const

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
