import { describe, expect, it } from 'vitest'
import {
  appliedMessage,
  LOOKUP_PROBLEMS,
  matchesMessage,
  NO_MATCHES,
} from '~/client/features/book-details/lookup-problems'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')

describe('Find cover and details copy', () => {
  it('says each problem in plain words', () => {
    expect(Object.fromEntries(Object.entries(LOOKUP_PROBLEMS).map(([key, m]) => [key, english._(m)]))).toEqual({
      rate: 'You’ve looked up 30 times in the last hour. Try again later.',
      busy: 'Open Library is busy. Try again in a moment.',
      unavailable: 'Open Library couldn’t be reached. Try again later.',
      'cover-too-large': 'That cover is too large to use. (The description is still applied.)',
      'cover-failed': 'That cover couldn’t be fetched. (The description is still applied.)',
      not_found: 'This book isn’t on your shelf any more.',
      signed_out: 'You’ve been signed out. Sign in and try again.',
      invalid: 'Enter a title or an ISBN.',
    })
  })

  it('counts the matches, and says what to try when there are none', () => {
    expect(english._(NO_MATCHES)).toBe('No matches on Open Library. Try fewer words, or the ISBN.')
    expect(matchesMessage(0)).toBe(NO_MATCHES)
    expect(english._(matchesMessage(1))).toBe('1 match')
    expect(english._(matchesMessage(5))).toBe('5 matches')
  })

  it('says what an applied match added', () => {
    const changed = { cover: false, description: false, isbn: false, year: false }
    expect(english._(appliedMessage({ changed: { ...changed, cover: true, description: true } }))).toBe(
      'Cover and description added.',
    )
    expect(english._(appliedMessage({ changed: { ...changed, cover: true } }))).toBe('Cover added.')
    expect(english._(appliedMessage({ changed: { ...changed, description: true } }))).toBe('Description added.')
    expect(english._(appliedMessage({ changed: { ...changed, isbn: true, year: true } }))).toBe(
      'That match had nothing new to add.',
    )
  })
})

describe('Find cover and details copy in the pseudo-locale', () => {
  it('leaves no English', () => {
    const pseudo = testI18n('en-XA')
    const changed = { cover: false, description: false, isbn: false, year: false }
    const texts = [
      ...Object.values(LOOKUP_PROBLEMS),
      NO_MATCHES,
      matchesMessage(1),
      matchesMessage(3),
      appliedMessage({ changed: { ...changed, cover: true, description: true } }),
      appliedMessage({ changed: { ...changed, cover: true } }),
      appliedMessage({ changed: { ...changed, description: true } }),
      appliedMessage({ changed }),
    ].map((m) => pseudo._(m))
    expect(untranslatedWords(texts)).toEqual([])
  })
})
