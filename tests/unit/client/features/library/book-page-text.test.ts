import { describe, expect, it } from 'vitest'
import { bookTab, durationMessage, hitCount, hitPlace } from '~/client/features/library/book-page-text'
import { IN_BOOK_HIT_LIMIT } from '~/shared/content/book-search'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('bookTab', () => {
  it('opens the audiobook only for tab=audio', () => {
    expect(bookTab({ tab: 'audio' })).toEqual({ tab: 'audio' })
    expect(bookTab({ tab: 'text' })).toEqual({})
    expect(bookTab({})).toEqual({})
  })
})

describe('hitCount', () => {
  it('counts the matches, one or many', () => {
    expect(english._(hitCount(0))).toBe('In the text · 0 matches')
    expect(english._(hitCount(1))).toBe('In the text · 1 match')
    expect(english._(hitCount(7))).toBe('In the text · 7 matches')
  })

  it('says there may be more when the search hit its limit', () => {
    expect(english._(hitCount(IN_BOOK_HIT_LIMIT))).toBe(`In the text · ${IN_BOOK_HIT_LIMIT}+ matches`)
  })
})

describe('hitPlace', () => {
  it('names the printed page of a paged book, and the chapter’s page of any other', () => {
    expect(english._(hitPlace('The Search', 10, true))).toBe('The Search · p. 10')
    expect(english._(hitPlace('History', 2, false))).toBe('History · page 2')
  })
})

describe('the matches’ text in the pseudo-locale', () => {
  it('leaves no English', () => {
    const texts = [
      hitCount(1),
      hitCount(3),
      hitCount(IN_BOOK_HIT_LIMIT),
      hitPlace('Ĥíšţóŕý', 2, false),
      hitPlace('Ĥíšţóŕý', 2, true),
    ]
    expect(untranslatedWords(texts.map((m) => pseudo._(m)))).toEqual([])
  })
})

describe('durationMessage', () => {
  it('writes a length in hours and minutes, at least a minute', () => {
    expect([10_000, 50 * 60_000, 120 * 60_000, 75 * 60_000].map((ms) => english._(durationMessage(ms)))).toEqual([
      '1 min',
      '50 min',
      '2 hr',
      '1 hr 15 min',
    ])
    expect(untranslatedWords([75 * 60_000, 60 * 60_000].map((ms) => pseudo._(durationMessage(ms))))).toEqual([])
  })
})
