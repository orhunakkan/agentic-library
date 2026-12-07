import { describe, expect, it } from 'vitest'
import { isSmartShelf, SHELF_CREATE, type ShelfView, shelfBook, shelfChange } from '~/shared/shelves/contract'

const ID = '6f1c0000-0000-4000-8000-000000000000'

describe('the shelves endpoints', () => {
  it('name the route each one is served at, with the shelf id escaped', () => {
    expect(SHELF_CREATE.path).toBe('/account/shelves/new')
    expect(shelfChange(ID).path).toBe(`/account/shelves/${ID}`)
    expect(shelfBook(ID).path).toBe(`/account/shelves/${ID}/books`)
    expect(shelfChange('a/b').path).toBe('/account/shelves/a%2Fb')
  })

  it('parse a body into what the server works with, or refuse it', () => {
    expect(SHELF_CREATE.parse({ name: '  To   read ' })).toEqual({ name: 'To read', book: null, rules: null })
    expect(SHELF_CREATE.parse({ name: 'To read', colour: 'red' })).toBeNull()
    expect(shelfChange(ID).parse({ intent: 'delete' })).toEqual({ kind: 'delete' })
    expect(shelfChange(ID).parse({ name: 'Later', intent: 'delete' })).toBeNull()
    expect(shelfBook(ID).parse({ book: 'pride-and-prejudice', on: false })).toEqual({
      book: 'pride-and-prejudice',
      on: false,
    })
    expect(shelfBook(ID).parse({ book: 'pride-and-prejudice', on: 'true' })).toBeNull()
  })

  it('make a shelf with a name and either a book or rules, never both', () => {
    expect(SHELF_CREATE.parse({ name: 'Done', rules: { statuses: ['finished'] } })).toEqual({
      name: 'Done',
      book: null,
      rules: { statuses: ['finished'] },
    })
    expect(SHELF_CREATE.parse({ name: 'To read', book: 'emma' })).toEqual({
      name: 'To read',
      book: 'emma',
      rules: null,
    })
    expect(SHELF_CREATE.parse({ name: 'Both', book: 'emma', rules: { audio: true } })).toBeNull()
    expect(SHELF_CREATE.parse({ name: 'Bad rules', rules: {} })).toBeNull()
    expect(SHELF_CREATE.parse({ name: 'Bad rules', rules: { audio: false } })).toBeNull()
    expect(SHELF_CREATE.parse({ name: '', rules: { audio: true } })).toBeNull()
  })

  it('change a shelf’s rules alone, as their own kind of change', () => {
    expect(shelfChange(ID).parse({ rules: { author: ' Austen ' } })).toEqual({
      kind: 'rules',
      rules: { author: 'Austen' },
    })
    expect(shelfChange(ID).parse({ rules: {} })).toBeNull()
    expect(shelfChange(ID).parse({ rules: { audio: true }, name: 'X' })).toBeNull()
    expect(shelfChange(ID).parse({ rules: null })).toBeNull()
  })
})

describe('isSmartShelf', () => {
  it('is a shelf with rules, readable or not, and not one without, even from a server too old to send them', () => {
    expect(isSmartShelf({ rules: { audio: true } })).toBe(true)
    expect(isSmartShelf({ rules: {} })).toBe(true)
    expect(isSmartShelf({ rules: null })).toBe(false)
    const older = JSON.parse('{"id":"x","name":"To read","books":[]}') as ShelfView
    expect(isSmartShelf(older)).toBe(false)
  })
})
