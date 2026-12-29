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

/** Independent cost calculation matching the documented quadratic penalty + heading-widow penalty. */
function refPageCost(group: readonly Block[]): number {
  const words = group.reduce((sum, block) => sum + block.words, 0)
  let cost = 1000
  if (words < PAGE_MIN) cost += (PAGE_MIN - words) ** 2
  else if (words > PAGE_MAX) cost += (words - PAGE_MAX) ** 2
  if (group[group.length - 1]?.heading) cost += 1e9
  return cost
}

/** Brute-force reference enumerating all 2^(n - 1) contiguous partitions to find the minimum total cost. */
function bruteForceMinCost(blocks: readonly Block[]): number {
  const count = blocks.length
  const hardMax = PAGE_MAX * 3
  const maskLimit = 1 << (count - 1)
  let best = Number.POSITIVE_INFINITY

  for (let mask = 0; mask < maskLimit; mask++) {
    let totalCost = 0
    let start = 0
    let valid = true
    for (let i = 0; i < count; i++) {
      const isBreak = i === count - 1 || ((mask >> i) & 1) === 1
      if (!isBreak) continue
      const group = blocks.slice(start, i + 1)
      const words = group.reduce((sum, block) => sum + block.words, 0)
      if (group.length > 1 && words > hardMax) {
        valid = false
        break
      }
      totalCost += refPageCost(group)
      start = i + 1
    }
    if (valid && totalCost < best) best = totalCost
  }
  return best
}

const smallChapterBlockArb: fc.Arbitrary<Block> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .record({
        prefix: fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'), minLength: 2, maxLength: 5 }),
        words: fc.integer({ min: 50, max: PAGE_MAX }),
      })
      .map(({ prefix, words }) => ({
        html: `<p>${escapeHtml(Array.from({ length: words }, (_, i) => `${prefix}${i}`).join(' '))}</p>`,
        words,
        heading: false,
      })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        prefix: fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'), minLength: 2, maxLength: 5 }),
        words: fc.integer({ min: 1, max: 12 }),
      })
      .map(({ prefix, words }) => ({
        html: `<h3>${escapeHtml(Array.from({ length: words }, (_, i) => `${prefix}${i}`).join(' '))}</h3>`,
        words,
        heading: true,
      })),
  },
)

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

  it('matches the exact minimum total cost found by brute-force enumeration of all 2^(n-1) contiguous partitions', async () => {
    const multiPageBlocksArb = fc
      .array(smallChapterBlockArb, { minLength: 2, maxLength: 8 })
      .filter((blocks) => blocks.reduce((sum, block) => sum + block.words, 0) > PAGE_MAX)

    await assertProperty(
      fc.property(multiPageBlocksArb, (blocks) => {
        const pages = paginate(blocks)
        const grouped = splitPageBlocks(pages, blocks)
        const actualCost = grouped.reduce((sum, group) => sum + refPageCost(group), 0)
        const optimalCost = bruteForceMinCost(blocks)
        expect(actualCost).toBe(optimalCost)
      }),
    )
  })
})
