import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PAGE_MAX, PAGE_MIN, paginate } from '~/shared/import/paginate'
import { type Block, escapeHtml } from '~/shared/import/render'
import { assertProperty, blockArb } from '../../../support/shared/arbitraries'

function stripTagsToTokens(html: string): string[] {
  const plain = html.replace(/<[^>]+>/g, ' ').trim()
  return plain ? plain.split(/\s+/) : []
}

function splitPageBlocks(pages: readonly string[], source: readonly Block[]): Block[][] {
  let cursor = 0
  return pages.map((page) => {
    const group: Block[] = []
    let assembled = ''
    while (cursor < source.length && assembled.length < page.length) {
      const nextBlock = source[cursor] as Block
      group.push(nextBlock)
      assembled += nextBlock.html
      cursor++
    }
    expect(assembled).toBe(page)
    return group
  })
}

const smallBreakableBlockArb: fc.Arbitrary<Block> = fc
  .record({
    prefix: fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'), minLength: 2, maxLength: 5 }),
    words: fc.integer({ min: 1, max: 100 }),
  })
  .map(({ prefix, words }) => ({
    html: `<p>${escapeHtml(Array.from({ length: words }, (_, i) => `${prefix}${i}`).join(' '))}</p>`,
    words,
    heading: false,
  }))

describe('paginate properties', () => {
  it('is deterministic and never emits empty pages for non-empty block sequences', async () => {
    await assertProperty(
      fc.property(fc.array(blockArb, { minLength: 1, maxLength: 25 }), (blocks) => {
        const first = paginate(blocks)
        const second = paginate(blocks)
        expect(first).toEqual(second)
        expect(first.length).toBeGreaterThan(0)
        for (const page of first) expect(page.length).toBeGreaterThan(0)
      }),
    )
  })

  it('preserves every block and every word token in exact reading order without dropping text', async () => {
    await assertProperty(
      fc.property(fc.array(blockArb, { minLength: 1, maxLength: 25 }), (blocks) => {
        const pages = paginate(blocks)
        expect(pages.join('')).toBe(blocks.map((block) => block.html).join(''))
        const expectedTokens = blocks.flatMap((block) => stripTagsToTokens(block.html))
        const actualTokens = pages.flatMap(stripTagsToTokens)
        expect(actualTokens).toEqual(expectedTokens)
      }),
    )
  })

  it('keeps chapters at or below PAGE_MAX on a single page and enforces the multi-block hard cap', async () => {
    await assertProperty(
      fc.property(fc.array(blockArb, { minLength: 1, maxLength: 25 }), (blocks) => {
        const totalWords = blocks.reduce((sum, block) => sum + block.words, 0)
        const pages = paginate(blocks)
        const grouped = splitPageBlocks(pages, blocks)
        expect(grouped.flat()).toHaveLength(blocks.length)
        if (totalWords <= PAGE_MAX) {
          expect(pages).toHaveLength(1)
        }
        for (const group of grouped) {
          if (group.length > 1) {
            const pageWordCount = group.reduce((sum, block) => sum + block.words, 0)
            expect(pageWordCount).toBeLessThanOrEqual(PAGE_MAX * 3)
          }
        }
      }),
    )
  })

  it('splits long sequences of breakable blocks into bounded pages around PAGE_MIN..PAGE_MAX', async () => {
    await assertProperty(
      fc.property(fc.array(smallBreakableBlockArb, { minLength: 12, maxLength: 40 }), (blocks) => {
        const totalWords = blocks.reduce((sum, block) => sum + block.words, 0)
        const pages = paginate(blocks)
        const grouped = splitPageBlocks(pages, blocks)
        if (totalWords >= PAGE_MIN * 2) {
          expect(pages.length).toBeGreaterThanOrEqual(2)
        }
        /**
         * With blocks of at most 100 words, any page over PAGE_MAX + 150 can be split into two pages around
         * 400 words whose combined quadratic penalty is strictly smaller than keeping the single oversized page.
         */
        for (const group of grouped) {
          const pageWordCount = group.reduce((sum, block) => sum + block.words, 0)
          expect(pageWordCount).toBeLessThanOrEqual(PAGE_MAX + 150)
        }
      }),
    )
  })
})
