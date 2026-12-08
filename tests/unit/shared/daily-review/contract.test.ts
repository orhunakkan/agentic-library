import { describe, expect, it } from 'vitest'
import { isReviewAction, parseReviewBody, REVIEW_ACTIONS, reviewActionPath } from '~/shared/daily-review/contract'

describe('the review actions', () => {
  it('are Keep, Less often and Don’t show again, and nothing else', () => {
    expect(REVIEW_ACTIONS).toEqual(['keep', 'less', 'retire'])
    expect(REVIEW_ACTIONS.every(isReviewAction)).toBe(true)
    expect([null, 'again', 'KEEP', 1].some(isReviewAction)).toBe(false)
  })
})

describe('parseReviewBody', () => {
  it('takes the action alone, and refuses any other body', () => {
    expect(parseReviewBody({ action: 'less', extra: 1 })).toEqual({ action: 'less' })
    expect(parseReviewBody({ action: 'again' })).toBeNull()
    expect(parseReviewBody(['keep'])).toBeNull()
    expect(parseReviewBody('keep')).toBeNull()
    expect(parseReviewBody(null)).toBeNull()
  })
})

describe('reviewActionPath', () => {
  it('is the highlight’s address under the page, with the id encoded', () => {
    expect(reviewActionPath('6f1c0000-0000-4000-8000-000000000001')).toBe(
      '/account/review/6f1c0000-0000-4000-8000-000000000001',
    )
    expect(reviewActionPath('a/b')).toBe('/account/review/a%2Fb')
  })
})
