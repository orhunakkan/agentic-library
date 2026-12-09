import { Resvg } from '@resvg/resvg-js'
import { describe, expect, it } from 'vitest'
import { cardOptions } from '~/server/card-image'
import { QUOTE_COLORS, renderQuoteSvg } from '~/server/quote-card/svg'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { brandMarkSvg } from '~/shared/pwa/app-icon'

const CARD = {
  text: 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  color: 'yellow',
} as const

describe('renderQuoteSvg', () => {
  it('draws a 1080×1350 card on paper, with the passage, title and author in Literata and the wordmark', () => {
    const svg = renderQuoteSvg(CARD)
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1350"/)
    expect(svg).toContain('fill="#FBF8F1"')
    expect(svg).toContain('>acknowledged, that a<')
    expect(svg).toMatch(/<text [^>]*font-weight="600"[^>]*>Pride and Prejudice<\/text>/)
    expect(svg).toMatch(/<text [^>]*font-style="italic"[^>]*>Jane Austen<\/text>/)
    expect(svg).toMatch(/>Folio<\/text>/)
    expect(svg).not.toMatch(/font-family="(?!Literata")/)
  })

  it.each(HIGHLIGHT_COLORS)('draws the bar down the left edge in the reader’s %s', (color) => {
    const svg = renderQuoteSvg({ ...CARD, color })
    expect(svg).toContain(`<rect width="12" height="1350" fill="${QUOTE_COLORS[color]}"/>`)
  })

  it('marks the wordmark with the app icon’s Folded F, whatever the colour', () => {
    for (const color of HIGHLIGHT_COLORS) {
      const svg = renderQuoteSvg({ ...CARD, color })
      expect(svg).toContain(`${brandMarkSvg({ x: 110, y: 1237, size: 26 })}<text x="144" y="1262.0"`)
      expect(svg).not.toContain('<circle')
    }
  })

  it('gives each colour its own swatch', () => {
    expect(new Set(Object.values(QUOTE_COLORS)).size).toBe(HIGHLIGHT_COLORS.length)
  })

  it('escapes the passage, the title and the author', () => {
    const svg = renderQuoteSvg({
      text: 'Fish & chips <b>"now"</b>',
      title: 'Tom & <Jerry>',
      author: 'A "quoted" name',
      color: 'blue',
    })
    expect(svg).toContain('Fish &amp; chips &lt;b&gt;&quot;now&quot;&lt;/b&gt;')
    expect(svg).toContain('Tom &amp; &lt;Jerry&gt;')
    expect(svg).toContain('A &quot;quoted&quot; name')
    expect(svg).not.toContain('<b>')
  })

  it('leaves out characters XML can’t hold, so the card still draws', () => {
    const svg = renderQuoteSvg({
      text: 'A bell\u0007 rang\uFFFF twice\uD800.',
      title: 'Odd\u0001 title',
      author: 'Ada',
      color: 'green',
    })
    expect(svg).toContain('>A bell rang twice.<')
    expect(svg).toContain('>Odd title<')
    expect(() => new Resvg(svg, cardOptions(270, { loadSystemFonts: false })).render()).not.toThrow()
  })

  it('cuts a long title and author to one line each', () => {
    const svg = renderQuoteSvg({
      ...CARD,
      title: 'The Life and Opinions of Tristram Shandy, Gentleman, in Nine Volumes Printed at York',
      author: 'Laurence Sterne, with an introduction, notes and a long list of further reading',
    })
    expect(svg).toMatch(/>The Life and Opinions[^<]*…<\/text>/)
    expect(svg).toMatch(/>Laurence Sterne,[^<]*…<\/text>/)
  })

  it('leaves out an author it doesn’t know', () => {
    const svg = renderQuoteSvg({ ...CARD, author: '' })
    expect(svg).not.toMatch(/font-style="italic"/)
  })

  it('carries only the passage: no note and no link', () => {
    const highlight = { ...CARD, note: 'My own private thought' }
    const svg = renderQuoteSvg(highlight)
    expect(svg).not.toContain('private thought')
    expect(svg.replace(' xmlns="http://www.w3.org/2000/svg"', '')).not.toMatch(/https?:|href=|www\./)
  })

  const MOBY =
    'Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me.'

  it.each([
    ['prose', MOBY],
    [
      'a short passage in capitals',
      'CALL ME ISHMAEL. SOME YEARS AGO NEVER MIND HOW LONG PRECISELY HAVING LITTLE MONEY.',
    ],
    ['a long passage in capitals', MOBY.toUpperCase().repeat(3).slice(0, 600)],
  ])('draws %s inside the card’s margins', (_case, text) => {
    const svg = renderQuoteSvg({ ...CARD, text })
    /** Read once: each read of `pixels` copies the whole image. */
    const { pixels, width, height } = new Resvg(svg, cardOptions(1080, { loadSystemFonts: false })).render()
    const inkIn = (fromX: number, toX: number) => {
      let ink = 0
      for (let y = 0; y < height; y++) {
        for (let x = fromX; x < toX; x++) if ((pixels[(y * width + x) * 4] ?? 255) < 120) ink++
      }
      return ink
    }
    expect(inkIn(110, 970)).toBeGreaterThan(20_000)
    expect(inkIn(1000, 1080)).toBe(0)
  })
})
