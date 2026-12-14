import { describe, expect, it } from 'vitest'
import {
  formOf,
  KIND_OPTIONS,
  RATING_OPTIONS,
  rulesOf,
  type SmartForm,
  STATUS_OPTIONS,
} from '~/client/features/shelves/smart-form'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const EMPTY_FORM: SmartForm = { statuses: [], kind: '', author: '', rating: '', audio: false }

describe('the smart shelf form', () => {
  it('offers each status, kind and rating with the words the dialog shows', () => {
    expect(STATUS_OPTIONS.map((o) => english._(o.label))).toEqual([
      'No status',
      'To read',
      'Reading',
      'Finished',
      'Did not finish',
    ])
    expect(STATUS_OPTIONS.map((o) => o.value)).toEqual(['none', 'to_read', 'reading', 'finished', 'did_not_finish'])
    expect(KIND_OPTIONS.map((o) => english._(o.label))).toEqual(['Books and articles', 'Books', 'Articles'])
    expect(RATING_OPTIONS.map((o) => english._(o.label))).toEqual([
      'Any',
      'Unrated',
      '1 star or more',
      '2 stars or more',
      '3 stars or more',
      '4 stars or more',
      '5 stars',
    ])
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const labels = [...STATUS_OPTIONS, ...KIND_OPTIONS, ...RATING_OPTIONS].map((o) => pseudo._(o.label))
    expect(untranslatedWords(labels)).toEqual([])
  })

  it('turns each field into its rule, leaving out what is left at any', () => {
    expect(rulesOf({ ...EMPTY_FORM, statuses: ['finished', 'none'] })).toEqual({ statuses: ['none', 'finished'] })
    expect(rulesOf({ ...EMPTY_FORM, kind: 'article' })).toEqual({ kind: 'article' })
    expect(rulesOf({ ...EMPTY_FORM, author: '  Jane Austen ' })).toEqual({ author: 'Jane Austen' })
    expect(rulesOf({ ...EMPTY_FORM, rating: 'unrated' })).toEqual({ rating: 'unrated' })
    expect(rulesOf({ ...EMPTY_FORM, rating: '4' })).toEqual({ rating: 4 })
    expect(rulesOf({ ...EMPTY_FORM, audio: true })).toEqual({ audio: true })
    expect(rulesOf({ statuses: ['to_read'], kind: 'book', author: 'Austen', rating: '5', audio: true })).toEqual({
      statuses: ['to_read'],
      kind: 'book',
      author: 'Austen',
      rating: 5,
      audio: true,
    })
  })

  it('has no rules when nothing is chosen, or only spaces are typed as the author', () => {
    expect(rulesOf(EMPTY_FORM)).toBeNull()
    expect(rulesOf({ ...EMPTY_FORM, author: '   ' })).toBeNull()
  })

  it('fills the form from a shelf’s rules, and back again', () => {
    const rules = { statuses: ['reading' as const], kind: 'book' as const, author: 'Eliot', rating: 3 as const }
    expect(formOf(rules)).toEqual({ statuses: ['reading'], kind: 'book', author: 'Eliot', rating: '3', audio: false })
    expect(rulesOf(formOf(rules))).toEqual(rules)
    expect(formOf({ rating: 'unrated', audio: true })).toEqual({ ...EMPTY_FORM, rating: 'unrated', audio: true })
    expect(formOf({})).toEqual(EMPTY_FORM)
  })
})
