import { describe, expect, it } from 'vitest'
import { describeRules, starsOrMore } from '~/client/features/shelves/rules-text'
import { STAR_VALUES } from '~/shared/ratings/ratings'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const describe_ = (rules: SmartRules) => describeRules(rules, english)

describe('describeRules', () => {
  it('joins the rules into the line under the shelf’s name', () => {
    expect(
      describe_({
        statuses: ['finished', 'did_not_finish'],
        author: 'Austen',
        rating: 4,
        audio: true,
        kind: 'article',
      }),
    ).toBe('Finished or did not finish · by Austen · rated 4 stars or more · has audiobook · articles only')
  })

  it('names each status, with no status for none, and capitalises whichever rule comes first', () => {
    expect(describe_({ statuses: ['none', 'to_read', 'reading'] })).toBe('No status, to read or reading')
    expect(describe_({ statuses: ['to_read', 'none'] })).toBe('No status or to read')
    expect(describe_({ statuses: ['did_not_finish'] })).toBe('Did not finish')
    expect(describe_({ author: 'Austen', kind: 'book' })).toBe('By Austen · books only')
  })

  it('says unrated, one star, and five stars', () => {
    expect(describe_({ rating: 'unrated' })).toBe('Unrated')
    expect(describe_({ rating: 1 })).toBe('Rated 1 star or more')
    expect(describe_({ rating: 5 })).toBe('Rated 5 stars')
    expect(describe_({ audio: true })).toBe('Has audiobook')
  })

  it('says nothing for no rules', () => {
    expect(describe_({})).toBe('')
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const line = describeRules(
      {
        statuses: ['none', 'to_read', 'reading', 'finished', 'did_not_finish'],
        author: 'Áúšţéń',
        rating: 2,
        audio: true,
        kind: 'book',
      },
      pseudo,
    )
    const others = [describeRules({ rating: 'unrated', kind: 'article' }, pseudo), describeRules({ rating: 5 }, pseudo)]
    expect(untranslatedWords([line, ...others])).toEqual([])
  })
})

describe('starsOrMore', () => {
  it('names a rating rule’s stars', () => {
    expect(STAR_VALUES.map((stars) => english._(starsOrMore(stars)))).toEqual([
      '1 star or more',
      '2 stars or more',
      '3 stars or more',
      '4 stars or more',
      '5 stars',
    ])
  })
})
