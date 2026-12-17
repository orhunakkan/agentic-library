import { describe, expect, it } from 'vitest'
import type { AiTarget } from '~/server/ai-call'
import { BOOK_CHARS, HIGHLIGHT_CHARS } from '~/server/organise/digest'
import { namesText, organiseMessage, PROMPTS, requestOverhead } from '~/server/organise/prompt'
import { batchSize, itemChars, pressPlan } from '~/server/organise/run'

const claude: AiTarget = { provider: 'anthropic', model: 'claude-haiku-5-5' }
const endpoint = (contextTokens: number): AiTarget => ({
  provider: 'compatible',
  endpoint: { baseUrl: 'http://localhost/v1', model: 'llama', contextTokens },
})
/** Fifty shelves with names as long as they can be. */
const NAMES = Array.from({ length: 50 }, (_, i) => `${i} `.padEnd(40, 'x'))

/** How many characters a whole batch of items at their longest sends, the prompt included. */
const sent = (target: AiTarget, kind: 'book' | 'highlight', names: readonly string[]) => {
  const length = namesText(names).length
  const item = 'x'.repeat(itemChars(target, kind, length))
  const items = Array.from({ length: batchSize(target, kind, length) }, () => item)
  return PROMPTS[kind].length + organiseMessage(kind, names, items).length
}

describe('batchSize', () => {
  it('is 10 books or 25 highlights for a listed model, and for an endpoint with room for them', () => {
    expect(batchSize(claude, 'book', 2_000)).toBe(10)
    expect(batchSize(claude, 'highlight', 2_000)).toBe(25)
    expect(batchSize(endpoint(32_000), 'book', 0)).toBe(10)
    expect(batchSize(endpoint(32_000), 'highlight', 0)).toBe(25)
  })

  it('is fewer for a small endpoint, the whole request within seven tenths of its context', () => {
    expect(batchSize(endpoint(4_000), 'book', 0)).toBe(1)
    expect(batchSize(endpoint(4_000), 'highlight', 0)).toBeGreaterThan(2)
    for (const kind of ['book', 'highlight'] as const)
      for (const context of [4_000, 8_000, 16_000, 32_000])
        expect(sent(endpoint(context), kind, [])).toBeLessThanOrEqual(context * 0.7 * 2.5)
    expect(sent(endpoint(16_000), 'book', NAMES)).toBeLessThanOrEqual(16_000 * 0.7 * 2.5)
  })

  it('is at least one item, cut to fit but never under 1,000 characters', () => {
    expect(itemChars(claude, 'book', 5_000)).toBe(BOOK_CHARS)
    expect(itemChars(endpoint(32_000), 'highlight', 0)).toBe(HIGHLIGHT_CHARS)
    expect(batchSize(endpoint(4_000), 'book', 3_500)).toBe(1)
    const cut = itemChars(endpoint(4_000), 'book', 3_500)
    expect(cut).toBeGreaterThanOrEqual(1_000)
    expect(cut).toBeLessThan(BOOK_CHARS)
    expect(batchSize(endpoint(4_000), 'book', 20_000)).toBe(1)
    expect(itemChars(endpoint(4_000), 'book', 20_000)).toBe(1_000)
  })
})

describe('pressPlan', () => {
  const plan = { target: claude, namesLength: 0, waiting: 1_000, room: 500 }

  it('takes at most 100 books or 250 highlights, in ten requests', () => {
    expect(pressPlan({ ...plan, kind: 'book' })).toMatchObject({ items: 100, requests: 10 })
    expect(pressPlan({ ...plan, kind: 'highlight' })).toMatchObject({ items: 250, requests: 10 })
  })

  it('counts as tokens the items at their longest, and the prompt, the schema and the names of each request', () => {
    const names = namesText(NAMES).length
    const { tokens } = pressPlan({ ...plan, kind: 'book', namesLength: names })
    expect(tokens).toBe(Math.ceil((100 * BOOK_CHARS + 10 * (requestOverhead('book') + names)) / 2.5))
    const one = pressPlan({ ...plan, kind: 'highlight', waiting: 1, namesLength: 0 })
    const least = PROMPTS.highlight.length + organiseMessage('highlight', [], ['x'.repeat(HIGHLIGHT_CHARS)]).length
    expect(one.tokens).toBeGreaterThanOrEqual(least / 2.5)
  })

  it('takes what there is, and what there is room for', () => {
    expect(pressPlan({ ...plan, kind: 'book', waiting: 11 })).toMatchObject({ items: 11, requests: 2 })
    expect(pressPlan({ ...plan, kind: 'book', room: 5 })).toMatchObject({ items: 5, requests: 1 })
    expect(pressPlan({ ...plan, kind: 'book', room: -1 })).toEqual({ items: 0, requests: 0, tokens: 0 })
  })

  it('never takes more than fit in 20 requests of a small endpoint', () => {
    expect(pressPlan({ ...plan, target: endpoint(4_000), kind: 'book' })).toMatchObject({ items: 20, requests: 20 })
  })
})
