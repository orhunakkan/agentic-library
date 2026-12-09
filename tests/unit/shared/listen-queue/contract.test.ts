import { describe, expect, it } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import { LISTEN_QUEUE, parseQueueChange } from '~/shared/listen-queue/contract'
import { MAX_QUEUE } from '~/shared/listen-queue/limits'

const MINE = privateBookSlug('6f1c0000-0000-4000-8000-000000000001')
const SHELF = '6f1c0000-0000-4000-8000-0000000000aa'
const many = (n: number) => Array.from({ length: n }, (_, i) => `book-${i}`)

describe('parseQueueChange', () => {
  it('reads adding books at the end or next', () => {
    expect(parseQueueChange({ intent: 'add', books: ['emma', MINE], at: 'end' })).toEqual({
      intent: 'add',
      books: ['emma', MINE],
      at: 'end',
    })
    expect(parseQueueChange({ intent: 'add', books: ['emma'], at: 'next' })).toMatchObject({ at: 'next' })
  })

  it(`takes 1 to ${MAX_QUEUE} books to add, each a book slug`, () => {
    expect(parseQueueChange({ intent: 'add', books: many(MAX_QUEUE), at: 'end' })).not.toBeNull()
    expect(parseQueueChange({ intent: 'add', books: many(MAX_QUEUE + 1), at: 'end' })).toBeNull()
    expect(parseQueueChange({ intent: 'add', books: [], at: 'end' })).toBeNull()
    expect(parseQueueChange({ intent: 'add', books: ['Not A Slug'], at: 'end' })).toBeNull()
    expect(parseQueueChange({ intent: 'add', books: [7], at: 'end' })).toBeNull()
    expect(parseQueueChange({ intent: 'add', books: 'emma', at: 'end' })).toBeNull()
  })

  it('needs where to add, as end or next', () => {
    expect(parseQueueChange({ intent: 'add', books: ['emma'] })).toBeNull()
    expect(parseQueueChange({ intent: 'add', books: ['emma'], at: 'first' })).toBeNull()
    expect(parseQueueChange({ intent: 'add-shelf', shelf: SHELF })).toBeNull()
  })

  it('reads adding a shelf by its id', () => {
    expect(parseQueueChange({ intent: 'add-shelf', shelf: SHELF, at: 'end' })).toEqual({
      intent: 'add-shelf',
      shelf: SHELF,
      at: 'end',
    })
    expect(parseQueueChange({ intent: 'add-shelf', shelf: 'shelf-1', at: 'end' })).toBeNull()
  })

  it('reads removing one book', () => {
    expect(parseQueueChange({ intent: 'remove', book: MINE })).toEqual({ intent: 'remove', book: MINE })
    expect(parseQueueChange({ intent: 'remove', book: 'u-not-a-uuid' })).toBeNull()
    expect(parseQueueChange({ intent: 'remove' })).toBeNull()
  })

  it(`reads a new order of 1 to ${MAX_QUEUE} books`, () => {
    expect(parseQueueChange({ intent: 'order', books: ['emma', MINE] })).toEqual({
      intent: 'order',
      books: ['emma', MINE],
    })
    expect(parseQueueChange({ intent: 'order', books: many(MAX_QUEUE + 1) })).toBeNull()
    expect(parseQueueChange({ intent: 'order', books: [] })).toBeNull()
  })

  it('reads clearing the queue', () => {
    expect(parseQueueChange({ intent: 'clear' })).toEqual({ intent: 'clear' })
  })

  it('refuses an unknown intent, a key an intent does not take, and anything not an object', () => {
    expect(parseQueueChange({ intent: 'shuffle' })).toBeNull()
    expect(parseQueueChange({ intent: 'clear', book: 'emma' })).toBeNull()
    expect(parseQueueChange({ intent: 'remove', book: 'emma', at: 'end' })).toBeNull()
    expect(parseQueueChange({ intent: 'add-shelf', shelf: SHELF, at: 'end', books: ['emma'] })).toBeNull()
    expect(parseQueueChange(null)).toBeNull()
    expect(parseQueueChange([{ intent: 'clear' }])).toBeNull()
    expect(parseQueueChange('clear')).toBeNull()
  })
})

describe('the endpoint', () => {
  it('posts to /account/listen-queue and parses with parseQueueChange', () => {
    expect(LISTEN_QUEUE.path).toBe('/account/listen-queue')
    expect(LISTEN_QUEUE.parse({ intent: 'clear' })).toEqual({ intent: 'clear' })
  })
})
