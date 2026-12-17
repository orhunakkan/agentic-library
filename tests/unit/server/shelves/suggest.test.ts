import { describe, expect, it } from 'vitest'
import { pickShelves } from '~/server/shelves/suggest'

const manual = (name: string) => ({ name, smart: false })
const smart = (name: string) => ({ name, smart: true })

const MAX = { all: 5, fresh: 2 }

describe('pickShelves', () => {
  it('matches a shelf the reader has in another case, keeping the reader’s spelling', () => {
    expect(pickShelves(['ÉCONOMICS'], [manual('Economics')], MAX)).toEqual(['Economics'])
  })

  it('drops smart shelves, duplicates, names no shelf can have, and what isn’t text', () => {
    const names = ['Unread', 'History', 'history', '', 'x'.repeat(41), 7, null]
    expect(pickShelves(names, [smart('Unread'), manual('History')], MAX)).toEqual(['History'])
  })

  it('keeps at most so many new names, and so many shelves in all', () => {
    const known = ['A', 'B', 'C', 'D'].map(manual)
    expect(pickShelves(['New 1', 'New 2', 'New 3', 'A'], known, MAX)).toEqual(['New 1', 'New 2', 'A'])
    expect(pickShelves(['New 1', 'New 2', 'A', 'B', 'C', 'D'], known, MAX)).toEqual(['New 1', 'New 2', 'A', 'B', 'C'])
    expect(pickShelves(['New 1', 'A', 'New 2', 'B', 'C'], known, { all: 3, fresh: 1 })).toEqual(['New 1', 'A', 'B'])
    expect(pickShelves(['New 1', 'A'], known, { all: 3, fresh: 0 })).toEqual(['A'])
  })
})
