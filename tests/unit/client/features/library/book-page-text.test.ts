import { describe, expect, it } from 'vitest'
import { bookTab, hitCountText, hitPlace } from '~/client/features/library/book-page-text'
import { IN_BOOK_HIT_LIMIT } from '~/shared/content/book-search'

describe('bookTab', () => {
  it('opens the audiobook only for tab=audio', () => {
    expect(bookTab({ tab: 'audio' })).toEqual({ tab: 'audio' })
    expect(bookTab({ tab: 'text' })).toEqual({})
    expect(bookTab({})).toEqual({})
  })
})

describe('hitCountText', () => {
  it('counts the matches, one or many', () => {
    expect(hitCountText(0)).toBe('In the text · 0 matches')
    expect(hitCountText(1)).toBe('In the text · 1 match')
    expect(hitCountText(7)).toBe('In the text · 7 matches')
  })

  it('says there may be more when the search hit its limit', () => {
    expect(hitCountText(IN_BOOK_HIT_LIMIT)).toBe(`In the text · ${IN_BOOK_HIT_LIMIT}+ matches`)
  })
})

describe('hitPlace', () => {
  it('names the printed page of a paged book, and the chapter’s page of any other', () => {
    expect(hitPlace('The Search', 10, true)).toBe('The Search · p. 10')
    expect(hitPlace('History', 2, false)).toBe('History · page 2')
  })
})
