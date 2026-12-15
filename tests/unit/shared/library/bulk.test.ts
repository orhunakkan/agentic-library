import { describe, expect, it } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import { bulkBack, MAX_BULK_BOOKS, parseBulkForm, QUERY_MAX } from '~/shared/library/bulk'
import { READING_STATUSES } from '~/shared/reading-status/status'

const OWN = privateBookSlug('1b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d')
const SHELF = '6f1c0000-0000-4000-8000-000000000001'

/** A form as the page posts it: `book` once for each ticked book, then the fields given. */
function formOf(books: readonly string[], fields: Record<string, string>): FormData {
  const form = new FormData()
  for (const book of books) form.append('book', book)
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  return form
}

const parse = (books: readonly string[], fields: Record<string, string>) => parseBulkForm(formOf(books, fields))

describe('parseBulkForm', () => {
  it('reads books to put on a shelf', () => {
    expect(parse(['walden', OWN], { intent: 'shelve', shelf: SHELF })).toEqual({
      intent: 'shelve',
      books: ['walden', OWN],
      shelf: SHELF,
      back: {},
    })
  })

  it('refuses a shelf that isn’t an id, or none', () => {
    expect(parse(['walden'], { intent: 'shelve', shelf: 'poetry' })).toBeNull()
    expect(parse(['walden'], { intent: 'shelve' })).toBeNull()
  })

  it('reads each status, and none as no status', () => {
    for (const status of READING_STATUSES)
      expect(parse(['walden'], { intent: 'status', status })).toMatchObject({ intent: 'status', status })
    expect(parse(['walden'], { intent: 'status', status: 'none' })).toMatchObject({ intent: 'status', status: null })
  })

  it('refuses a status there isn’t, or a missing one', () => {
    expect(parse(['walden'], { intent: 'status', status: 'abandoned' })).toBeNull()
    expect(parse(['walden'], { intent: 'status' })).toBeNull()
  })

  it('deletes the reader’s own books only when the box is ticked', () => {
    expect(parse([OWN], { intent: 'remove' })).toMatchObject({ intent: 'remove', deleteOwn: false })
    expect(parse([OWN], { intent: 'remove', 'delete-own': 'on' })).toMatchObject({ intent: 'remove', deleteOwn: true })
    expect(parse([OWN], { intent: 'remove', 'delete-own': 'yes' })).toBeNull()
  })

  it('reads books to download, and ignores the other actions’ fields, which the one form always sends', () => {
    expect(parse([OWN], { intent: 'download', shelf: '', status: 'to_read' })).toEqual({
      intent: 'download',
      books: [OWN],
      back: {},
    })
  })

  it('refuses an action there isn’t', () => {
    expect(parse(['walden'], { intent: 'burn' })).toBeNull()
    expect(parse(['walden'], {})).toBeNull()
  })

  it('counts a book ticked on two shelves once', () => {
    expect(parse(['walden', OWN, 'walden'], { intent: 'download' })?.books).toEqual(['walden', OWN])
  })

  it('takes from 1 to 200 books, counted without repeats', () => {
    const books = Array.from({ length: MAX_BULK_BOOKS }, (_, i) => `book-${i}`)
    expect(parse([], { intent: 'download' })).toBeNull()
    expect(parse([...books, 'book-0'], { intent: 'download' })?.books).toHaveLength(MAX_BULK_BOOKS)
    expect(parse([...books, 'one-more'], { intent: 'download' })).toBeNull()
  })

  it('refuses the whole form for one slug that isn’t a book’s, or a file', () => {
    expect(parse(['walden', '../etc'], { intent: 'download' })).toBeNull()
    const form = formOf(['walden'], { intent: 'download' })
    form.append('book', new File(['x'], 'walden'))
    expect(parseBulkForm(form)).toBeNull()
  })

  it('carries the page’s search back', () => {
    expect(parse(['walden'], { intent: 'download', back: '?q=sea&sort=title' })?.back).toEqual({
      q: 'sea',
      sort: 'title',
    })
  })
})

describe('bulkBack', () => {
  it('keeps the search, filter, sort and status, and drops everything else', () => {
    expect(
      bulkBack('?q=sea&filter=classics&sort=title&status=finished&select=1&done=remove&next=%2F%2Fevil.example'),
    ).toEqual({ q: 'sea', filter: 'classics', sort: 'title', status: 'finished' })
  })

  it('keeps a search that looks like a number as text, when the page quoted it', () => {
    expect(bulkBack('?q=%221984%22')).toEqual({ q: '1984' })
  })

  it('drops values that aren’t text, or are longer than the search box takes', () => {
    expect(bulkBack(`?q=1984&filter=${'a'.repeat(QUERY_MAX + 1)}&sort=${'a'.repeat(QUERY_MAX)}`)).toEqual({
      sort: 'a'.repeat(QUERY_MAX),
    })
  })

  it('gives nothing for an empty or missing field, or a file', () => {
    expect(bulkBack('')).toEqual({})
    expect(bulkBack(null)).toEqual({})
    expect(bulkBack(new File(['?q=sea'], 'back'))).toEqual({})
    expect(bulkBack('%E0%A4%A')).toEqual({})
  })
})
