import { Resvg } from '@resvg/resvg-js'
import { describe, expect, it } from 'vitest'
import { cardOptions } from '~/server/card-image'
import { type CardCover, renderYearCardSvg } from '~/server/reading-stats/year-card'
import { brandMarkSvg } from '~/shared/pwa/app-icon'
import type { YearReview } from '~/shared/reading-stats/year-review'
import { metaFor } from '../../../fixtures/books'

const review = (fields: Partial<YearReview> = {}): YearReview => ({
  year: 2025,
  complete: true,
  readingSeconds: 400_000,
  listeningSeconds: 111_200,
  daysRead: 142,
  longestRun: 23,
  busiestMonth: { month: 3, seconds: 60_000 },
  finished: Array.from({ length: 12 }, (_, i) => ({
    book: `book-${i}`,
    title: `Book ${i}`,
    author: 'Ada',
    href: `/library/s/book-${i}`,
    finishedAt: `2025-0${(i % 9) + 1}-01T12:00:00.000Z`,
    reread: false,
  })),
  highlights: 318,
  mostHighlighted: { book: 'walden', title: 'Walden', href: '/library/s/walden', count: 40 },
  ...fields,
})

const image = (n: number): CardCover => ({
  image: { type: 'image/png', base64: `IMG${n}` },
})
const generated = (title: string): CardCover => ({ generated: { ...metaFor('walden'), title } })

const fontFamilies = (svg: string) => [...new Set([...svg.matchAll(/font-family="([^"]*)"/g)].map((m) => m[1]))]

describe('renderYearCardSvg', () => {
  it('is a 1080×1350 portrait card that resvg draws at that size', () => {
    const svg = renderYearCardSvg(review(), [image(1)], { titles: true })
    expect(svg).toMatch(/^<svg[^>]+width="1080" height="1350"/)
    const rendered = new Resvg(svg, cardOptions(1080, { loadSystemFonts: false })).render()
    expect([rendered.width, rendered.height]).toEqual([1080, 1350])
  })

  it('shows the year, the time and the year’s numbers, all in Literata', () => {
    const svg = renderYearCardSvg(review(), [], { titles: true })
    expect(svg).toContain('>FOLIO · 2025<')
    expect(svg).toContain('font-weight="600">142 hours<')
    expect(svg).toContain('>reading and listening<')
    for (const line of ['142 days with reading', '23 days in a row', '12 books finished', '318 highlights']) {
      expect(svg).toContain(`>${line}<`)
    }
    expect(fontFamilies(svg)).toEqual(['Literata'])
  })

  it('marks the wordmark with the app icon’s Folded F', () => {
    const svg = renderYearCardSvg(review(), [], { titles: true })
    expect(svg).toContain(`${brandMarkSvg({ x: 90, y: 1237, size: 26 })}<text x="124" y="1262"`)
    expect(svg).not.toContain('<circle')
  })

  it('leaves out a number that is nought', () => {
    const svg = renderYearCardSvg(review({ highlights: 0, mostHighlighted: null, finished: [] }), [], { titles: true })
    expect(svg).not.toContain('highlights<')
    expect(svg).not.toContain('books finished<')
    expect(svg).not.toContain('Most highlighted')
  })

  it('says so far after the year while it runs', () => {
    expect(renderYearCardSvg(review({ complete: false }), [], { titles: true })).toContain('>FOLIO · 2025 SO FAR<')
  })

  it('draws at most six covers, embedded or generated in Literata', () => {
    const covers = [image(1), generated('Walden'), image(3), image(4), image(5), image(6), image(7), image(8)]
    const svg = renderYearCardSvg(review(), covers, { titles: true })
    expect(svg.match(/href="data:image\/png;base64,IMG\d"/g)).toEqual([
      'href="data:image/png;base64,IMG1"',
      'href="data:image/png;base64,IMG3"',
      'href="data:image/png;base64,IMG4"',
      'href="data:image/png;base64,IMG5"',
      'href="data:image/png;base64,IMG6"',
    ])
    expect(svg).toContain('>Walden<')
    expect(fontFamilies(svg)).toEqual(['Literata'])
  })

  it('names the most-highlighted book last, escaped and cut to one line', () => {
    const svg = renderYearCardSvg(
      review({
        mostHighlighted: {
          book: 'tom',
          title: 'Tom & <Jerry> and the Very Long Afternoon of the Unending Chase Through Town',
          href: null,
          count: 9,
        },
      }),
      [generated('Tom & <Jerry>')],
      { titles: true },
    )
    expect(svg).toContain('Most highlighted: <tspan font-style="italic" fill="#ffffff">Tom &amp; &lt;Jerry&gt; ')
    expect(svg).toContain('…</tspan>')
    expect(svg).not.toContain('<Jerry>')
    expect(svg).not.toContain('Unending Chase Through Town')
  })

  it('without titles, draws no cover and names no book', () => {
    const covers = [image(1), generated('Walden')]
    const svg = renderYearCardSvg(review(), covers, { titles: false })
    expect(svg).not.toContain('<image')
    expect(svg).not.toContain('Walden')
    expect(svg).not.toContain('Most highlighted')
    expect(svg).toContain('>12 books finished<')
  })
})
