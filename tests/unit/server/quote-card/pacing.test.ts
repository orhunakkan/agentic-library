import { beforeEach, describe, expect, it } from 'vitest'
import { resetQuoteCardPacing, takeQuoteCard } from '~/server/quote-card/pacing'
import { QUOTE_CARD_LIMIT } from '~/server/rate-limit'

const HOUR = 60 * 60_000

beforeEach(resetQuoteCardPacing)

describe('takeQuoteCard', () => {
  it('allows 60 cards an hour per reader', () => {
    expect(QUOTE_CARD_LIMIT).toEqual({ max: 60, windowMs: HOUR, blockMs: 0 })
  })

  it('refuses the 61st card in an hour, saying when the next is allowed, and allows it an hour later', () => {
    const start = 1_000_000
    for (let i = 0; i < 60; i++) expect(takeQuoteCard(1, start + i)).toBeNull()
    expect(takeQuoteCard(1, start + 60_000)).toEqual(new Date(start + HOUR))
    expect(takeQuoteCard(1, start + HOUR)).toBeNull()
  })

  it('counts each reader on their own', () => {
    const start = 1_000_000
    for (let i = 0; i < 60; i++) takeQuoteCard(1, start + i)
    expect(takeQuoteCard(2, start + 100)).toBeNull()
  })
})
