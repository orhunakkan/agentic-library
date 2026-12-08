import { describe, expect, it } from 'vitest'
import { DAILY_SIZES, DEFAULT_DAILY_SIZE, pickDaily, type ReviewCandidate } from '~/shared/daily-review/pick'

const fresh = (id: string, book: string): ReviewCandidate => ({ id, book, dueAt: null })
const due = (id: string, book: string, dueAt: string): ReviewCandidate => ({ id, book, dueAt })

/** Twelve never-shown highlights in one book, a1 to a12. */
const oneBook = Array.from({ length: 12 }, (_, i) => fresh(`a${i + 1}`, 'alpha'))

describe('the daily sizes', () => {
  it('offers Off, 3, 5, 10 and 15, with five by default', () => {
    expect(DAILY_SIZES).toEqual([0, 3, 5, 10, 15])
    expect(DEFAULT_DAILY_SIZE).toBe(5)
  })
})

describe('pickDaily', () => {
  it('takes due highlights before never-shown ones in a book, the earliest due first', () => {
    const candidates = [
      fresh('new-1', 'alpha'),
      due('late', 'alpha', '2026-12-05T00:00:00.000Z'),
      fresh('new-2', 'alpha'),
      due('early', 'alpha', '2026-12-01T00:00:00.000Z'),
    ]
    const picks = pickDaily(candidates, { size: 3, seed: '1:2026-12-08' })
    expect(picks.slice(0, 2)).toEqual(['early', 'late'])
    expect(picks).toHaveLength(3)
    expect(['new-1', 'new-2']).toContain(picks[2])
  })

  it('takes one from each book in turn, so one large book does not fill the day', () => {
    const candidates = [...oneBook, fresh('b1', 'beta'), fresh('b2', 'beta'), fresh('c1', 'gamma')]
    const picks = pickDaily(candidates, { size: 5, seed: '1:2026-12-08' })
    const bookOf = (id: string) => candidates.find((candidate) => candidate.id === id)?.book
    expect(picks).toHaveLength(5)
    expect(new Set(picks.slice(0, 3).map(bookOf))).toEqual(new Set(['alpha', 'beta', 'gamma']))
    expect(picks.slice(3).map(bookOf).sort()).toEqual(['alpha', 'beta'])
  })

  it('answers every candidate when there are fewer than the size', () => {
    const candidates = [fresh('a1', 'alpha'), fresh('b1', 'beta')]
    expect(pickDaily(candidates, { size: 5, seed: 's' }).sort()).toEqual(['a1', 'b1'])
  })

  it('answers nothing at size 0, or with no candidates', () => {
    expect(pickDaily(oneBook, { size: 0, seed: 's' })).toEqual([])
    expect(pickDaily([], { size: 5, seed: 's' })).toEqual([])
  })

  it('takes several from one book when it is the only one', () => {
    const picks = pickDaily(oneBook, { size: 5, seed: 's' })
    expect(picks).toHaveLength(5)
    expect(new Set(picks).size).toBe(5)
  })

  it('gives the same picks for the same seed, and another order for another seed', () => {
    const candidates = [...oneBook, fresh('b1', 'beta'), fresh('b2', 'beta'), fresh('c1', 'gamma')]
    const first = pickDaily(candidates, { size: 5, seed: '1:2026-12-08' })
    expect(pickDaily([...candidates].reverse(), { size: 5, seed: '1:2026-12-08' })).toEqual(first)
    const others = ['1:2026-12-09', '1:2026-12-10', '1:2026-12-11', '2:2026-12-08']
    expect(others.some((seed) => pickDaily(candidates, { size: 5, seed }).join() !== first.join())).toBe(true)
  })
})
