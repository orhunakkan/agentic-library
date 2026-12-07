import { describe, expect, it } from 'vitest'
import type { ShelfBook } from '~/shared/content/library'
import type { Stars } from '~/shared/ratings/ratings'
import type { ReadingStatus } from '~/shared/reading-status/status'
import { type BookMarks, describeRules, matchesRules, parseSmartRules } from '~/shared/shelves/smart-rules'

const book = (slug: string, author: string, hasAudio = false): ShelfBook => ({
  slug,
  title: slug,
  author,
  order: 0,
  href: `/library/s/${slug}`,
  coverUrl: '',
  hasAudio,
  cover: { background: ['#000', '#111'], ink: '#fff', motif: 'arch' },
  image: null,
})

function marks(
  statuses: Record<string, ReadingStatus> = {},
  stars: Record<string, Stars> = {},
  articles: string[] = [],
): BookMarks {
  return {
    status: (slug) => statuses[slug] ?? null,
    stars: (slug) => stars[slug] ?? null,
    isArticle: (slug) => articles.includes(slug),
  }
}

describe('parseSmartRules', () => {
  it('reads each rule on its own', () => {
    expect(parseSmartRules({ statuses: ['finished', 'none'] })).toEqual({ statuses: ['none', 'finished'] })
    expect(parseSmartRules({ kind: 'article' })).toEqual({ kind: 'article' })
    expect(parseSmartRules({ kind: 'book' })).toEqual({ kind: 'book' })
    expect(parseSmartRules({ author: '  Jane\tAusten ' })).toEqual({ author: 'Jane Austen' })
    expect(parseSmartRules({ rating: 'unrated' })).toEqual({ rating: 'unrated' })
    expect(parseSmartRules({ rating: 4 })).toEqual({ rating: 4 })
    expect(parseSmartRules({ audio: true })).toEqual({ audio: true })
  })

  it('reads every rule together', () => {
    const all = { statuses: ['to_read'], kind: 'book', author: 'Austen', rating: 1, audio: true }
    expect(parseSmartRules(all)).toEqual(all)
  })

  it('refuses no rule at all, and anything that is not an object', () => {
    expect(parseSmartRules({})).toBeNull()
    expect(parseSmartRules(null)).toBeNull()
    expect(parseSmartRules([])).toBeNull()
    expect(parseSmartRules('statuses')).toBeNull()
  })

  it('refuses an empty, repeated or unknown status', () => {
    expect(parseSmartRules({ statuses: [] })).toBeNull()
    expect(parseSmartRules({ statuses: ['finished', 'finished'] })).toBeNull()
    expect(parseSmartRules({ statuses: ['abandoned'] })).toBeNull()
    expect(parseSmartRules({ statuses: 'finished' })).toBeNull()
    expect(parseSmartRules({ statuses: [null] })).toBeNull()
  })

  it('refuses an author that is empty once cleaned, longer than 200 characters, or not text', () => {
    expect(parseSmartRules({ author: ' \n ' })).toBeNull()
    expect(parseSmartRules({ author: '\u0007' })).toBeNull()
    expect(parseSmartRules({ author: 'é'.repeat(200) })).toEqual({ author: 'é'.repeat(200) })
    expect(parseSmartRules({ author: 'é'.repeat(201) })).toBeNull()
    expect(parseSmartRules({ author: 3 })).toBeNull()
    expect(parseSmartRules({ author: '\ud800' })).toBeNull()
  })

  it('refuses an unknown kind, a rating outside 1 to 5, audio other than true, and unknown keys', () => {
    expect(parseSmartRules({ kind: 'magazine' })).toBeNull()
    expect(parseSmartRules({ rating: 0 })).toBeNull()
    expect(parseSmartRules({ rating: 6 })).toBeNull()
    expect(parseSmartRules({ rating: 2.5 })).toBeNull()
    expect(parseSmartRules({ rating: 'rated' })).toBeNull()
    expect(parseSmartRules({ audio: false })).toBeNull()
    expect(parseSmartRules({ audio: 'yes' })).toBeNull()
    expect(parseSmartRules({ audio: true, progress: 50 })).toBeNull()
    expect(parseSmartRules({ audio: true, statuses: undefined })).toBeNull()
  })
})

describe('matchesRules', () => {
  const emma = book('emma', 'Jane Austen', true)
  const dune = book('dune', 'Frank Herbert')
  const essay = book('u-essay', 'Zoë Brontë')

  it('matches by status, with none for a book that has no status, any of several', () => {
    const shelf = marks({ emma: 'finished', dune: 'did_not_finish' })
    expect(matchesRules(emma, { statuses: ['finished'] }, shelf)).toBe(true)
    expect(matchesRules(dune, { statuses: ['finished'] }, shelf)).toBe(false)
    expect(matchesRules(dune, { statuses: ['finished', 'did_not_finish'] }, shelf)).toBe(true)
    expect(matchesRules(essay, { statuses: ['none'] }, shelf)).toBe(true)
    expect(matchesRules(emma, { statuses: ['none'] }, shelf)).toBe(false)
  })

  it('matches by kind, an article being a book on the Articles shelf', () => {
    const shelf = marks({}, {}, ['u-essay'])
    expect(matchesRules(essay, { kind: 'article' }, shelf)).toBe(true)
    expect(matchesRules(emma, { kind: 'article' }, shelf)).toBe(false)
    expect(matchesRules(emma, { kind: 'book' }, shelf)).toBe(true)
    expect(matchesRules(essay, { kind: 'book' }, shelf)).toBe(false)
  })

  it('matches the author as the search box does, case and accents aside', () => {
    expect(matchesRules(essay, { author: 'zoe bronte' }, marks())).toBe(true)
    expect(matchesRules(emma, { author: 'AUSTEN' }, marks())).toBe(true)
    expect(matchesRules(dune, { author: 'austen' }, marks())).toBe(false)
  })

  it('matches unrated, or at least so many stars', () => {
    const shelf = marks({}, { emma: 4, dune: 2 })
    expect(matchesRules(essay, { rating: 'unrated' }, shelf)).toBe(true)
    expect(matchesRules(emma, { rating: 'unrated' }, shelf)).toBe(false)
    expect(matchesRules(emma, { rating: 4 }, shelf)).toBe(true)
    expect(matchesRules(emma, { rating: 5 }, shelf)).toBe(false)
    expect(matchesRules(dune, { rating: 3 }, shelf)).toBe(false)
    expect(matchesRules(essay, { rating: 1 }, shelf)).toBe(false)
  })

  it('matches a book with an audiobook', () => {
    expect(matchesRules(emma, { audio: true }, marks())).toBe(true)
    expect(matchesRules(dune, { audio: true }, marks())).toBe(false)
  })

  it('needs every rule to hold', () => {
    const shelf = marks({ emma: 'finished', dune: 'finished' }, { emma: 5, dune: 5 })
    const rules = { statuses: ['finished' as const], author: 'austen', rating: 4 as const, audio: true as const }
    expect(matchesRules(emma, rules, shelf)).toBe(true)
    expect(matchesRules(dune, rules, shelf)).toBe(false)
    expect(matchesRules(emma, { ...rules, kind: 'article' }, shelf)).toBe(false)
  })

  it('matches nothing with no rules, as stored rules that can no longer be read become', () => {
    expect(matchesRules(emma, {}, marks())).toBe(false)
  })
})

describe('describeRules', () => {
  it('joins the rules into the line under the shelf’s name', () => {
    expect(
      describeRules({
        statuses: ['finished', 'did_not_finish'],
        author: 'Austen',
        rating: 4,
        audio: true,
        kind: 'article',
      }),
    ).toBe('Finished or did not finish · by Austen · rated 4 stars or more · has audiobook · articles only')
  })

  it('names each status, with no status for none, and capitalises whichever rule comes first', () => {
    expect(describeRules({ statuses: ['none', 'to_read', 'reading'] })).toBe('No status, to read or reading')
    expect(describeRules({ statuses: ['to_read', 'none'] })).toBe('No status or to read')
    expect(describeRules({ author: 'Austen', kind: 'book' })).toBe('By Austen · books only')
  })

  it('says unrated, one star, and five stars', () => {
    expect(describeRules({ rating: 'unrated' })).toBe('Unrated')
    expect(describeRules({ rating: 1 })).toBe('Rated 1 star or more')
    expect(describeRules({ rating: 5 })).toBe('Rated 5 stars')
    expect(describeRules({ audio: true })).toBe('Has audiobook')
  })

  it('says nothing for no rules', () => {
    expect(describeRules({})).toBe('')
  })
})
