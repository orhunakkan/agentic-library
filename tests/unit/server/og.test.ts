import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { describe, expect, it } from 'vitest'
import { cardOptions } from '~/server/card-image'
import { renderOgSvg } from '~/server/og'
import { brandMarkSvg } from '~/shared/pwa/app-icon'
import { metaFor } from '../../fixtures/books'

describe('renderOgSvg', () => {
  it('is a 1200×630 card with eyebrow, title and subtitle', () => {
    const svg = renderOgSvg({ eyebrow: 'Folio', title: 'Library', subtitle: '21 books to read and listen to' })
    expect(svg).toMatch(/^<svg[^>]+width="1200" height="630"/)
    expect(svg).toContain('>FOLIO<')
    expect(svg).toContain('>Library<')
    expect(svg).toContain('21 books to read and listen to')
  })

  it('embeds the book cover when given one', () => {
    const svg = renderOgSvg({ eyebrow: 'Book', title: 'Walden', subtitle: 'Thoreau', book: metaFor('walden') })
    expect(svg).toContain('<svg x="852"')
  })

  it('embeds a book’s own cover image in place of the generated one, clipped to its frame', () => {
    const image = { type: 'image/jpeg' as const, base64: 'AAAA', width: 400, height: 600 }
    const svg = renderOgSvg({ eyebrow: 'Book', title: 'Walden', subtitle: '', book: { ...metaFor('walden'), image } })
    expect(svg).toContain('href="data:image/jpeg;base64,AAAA"')
    expect(svg).toContain('preserveAspectRatio="xMidYMid slice" clip-path="url(#cover-clip)"')
    expect(svg).not.toContain('<svg x="852"')
  })

  it('is drawn by resvg: the cover area shows the embedded JPEG, not the generated cover', () => {
    const jpeg = readFileSync(new URL('../../fixtures/images/cover.jpg', import.meta.url)).toString('base64')
    const card = { eyebrow: 'Book', title: 'Walden', subtitle: '' }
    const pixel = (svg: string) => {
      const rendered = new Resvg(svg).render()
      const at = (227 * rendered.width + 998) * 4
      return [...rendered.pixels.subarray(at, at + 3)]
    }
    const image = { type: 'image/jpeg' as const, base64: jpeg, width: 400, height: 600 }
    const drawn = pixel(renderOgSvg({ ...card, book: { ...metaFor('walden'), image } }))
    const generated = pixel(renderOgSvg({ ...card, book: metaFor('walden') }))
    expect(Math.abs((drawn[0] ?? 0) - 49)).toBeLessThan(16)
    expect(Math.abs((drawn[1] ?? 0) - 103)).toBeLessThan(16)
    expect(Math.abs((drawn[2] ?? 0) - 129)).toBeLessThan(16)
    expect(drawn).not.toEqual(generated)
  })

  it('uses the Midnight palette, with an amber eyebrow on warm cards', () => {
    const svg = renderOgSvg({ eyebrow: 'Series', title: 'Walden', subtitle: '' })
    expect(svg).toContain('stop-color="#0B0D17"')
    expect(svg).toContain('stop-color="#1F2550"')
    expect(svg).toContain('<text x="80" y="160" fill="#B8F35C"')
    expect(svg).toContain(brandMarkSvg({ x: 80, y: 539, size: 22 }))
    expect(svg).not.toContain('<circle')
    expect(renderOgSvg({ eyebrow: 'Series', title: 'Walden', subtitle: '', warm: true })).toContain(
      '<text x="80" y="160" fill="#FCD34D"',
    )
  })

  it('escapes text', () => {
    expect(renderOgSvg({ eyebrow: 'a', title: 'Tom & <Jerry>', subtitle: '' })).toContain('Tom &amp; &lt;Jerry&gt;')
  })

  it('draws every line of text with the shipped font alone, as in the Docker image', () => {
    const svg = renderOgSvg({ eyebrow: 'Series', title: 'Walden', subtitle: 'Henry David Thoreau' })
    const rendered = new Resvg(svg, cardOptions(1200, { loadSystemFonts: false })).render()
    /** Read once: each read of `pixels` copies the whole image. */
    const { pixels, width } = rendered
    /** How many near-white or bright-green pixels sit in a band of the card, where only text is drawn. */
    const bright = (top: number, bottom: number) => {
      let count = 0
      for (let y = top; y < bottom; y++) {
        for (let x = 80; x < 700; x++) {
          if ((pixels[(y * width + x) * 4 + 1] ?? 0) > 150) count++
        }
      }
      return count
    }
    expect(bright(135, 165)).toBeGreaterThan(100)
    expect(bright(190, 265)).toBeGreaterThan(100)
    expect(bright(295, 330)).toBeGreaterThan(100)
    expect(bright(535, 565)).toBeGreaterThan(50)
  })
})
