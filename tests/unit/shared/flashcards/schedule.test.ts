import { describe, expect, it } from 'vitest'
import { REVIEW_RESULTS } from '~/shared/flashcards/schedule'

describe('REVIEW_RESULTS', () => {
  it('lists the grades in Anki’s order, which flashcard_reviews numbers from 1', () => {
    expect(REVIEW_RESULTS).toEqual(['again', 'hard', 'good', 'easy'])
  })
})
