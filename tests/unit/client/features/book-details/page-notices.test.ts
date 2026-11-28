import { describe, expect, it } from 'vitest'
import { bookSearch, noticesFor } from '~/client/features/book-details/page-notices'

describe('bookSearch', () => {
  it('keeps a status, an error and a cover problem the page knows', () => {
    expect(bookSearch({ status: 'saved', error: 'too-long', cover: 'small' })).toEqual({
      status: 'saved',
      error: 'too-long',
      cover: 'small',
    })
  })

  it('drops values it doesn’t know, and anything else in the query', () => {
    expect(bookSearch({ status: 'deleted', error: 42, cover: ['small'], next: '/elsewhere' })).toEqual({
      status: undefined,
      error: undefined,
      cover: undefined,
    })
  })
})

describe('noticesFor', () => {
  it('shows nothing when the form said nothing', () => {
    expect(noticesFor({}, false)).toEqual([])
  })

  it('says what was saved, under the book’s test id', () => {
    expect(noticesFor({ status: 'saved' }, false)).toEqual([
      { kind: 'success', text: 'Details saved.', testId: 'private-book-saved' },
    ])
    expect(noticesFor({ status: 'cover-removed' }, false)).toEqual([
      { kind: 'success', text: 'The generated cover is back.', testId: 'private-book-cover-removed' },
    ])
  })

  it('says a book or an audiobook was imported, in its own words', () => {
    expect(noticesFor({ status: 'imported' }, false)).toEqual([
      { kind: 'success', text: 'Book imported. It’s on your shelf.', testId: 'private-book-imported' },
    ])
    expect(noticesFor({ status: 'imported' }, true)).toEqual([
      { kind: 'success', text: 'Audiobook imported. It’s on your shelf.', testId: 'private-audiobook-imported' },
    ])
  })

  it('names the audiobook’s area in its other notices', () => {
    expect(noticesFor({ status: 'saved', error: 'missing' }, true).map((n) => n.testId)).toEqual([
      'private-audiobook-saved',
      'private-audiobook-error',
    ])
  })

  it('says why the cover was left out of an import', () => {
    expect(noticesFor({ cover: 'type' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image couldn’t be read.',
    )
    expect(noticesFor({ cover: 'small' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image is too small.',
    )
    expect(noticesFor({ cover: 'large' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image is too large.',
    )
    expect(noticesFor({ cover: 'unavailable' }, false)[0]).toEqual({
      kind: 'error',
      text: 'The book was imported without its cover: it couldn’t be saved.',
      testId: 'private-book-cover-error',
    })
  })

  it('says what went wrong with the details', () => {
    const text = (error: NonNullable<Parameters<typeof noticesFor>[0]['error']>) =>
      noticesFor({ error }, false)[0]?.text
    expect(text('invalid')).toBe('Those details couldn’t be saved. Check the title and author, then try again.')
    expect(text('invalid-isbn')).toBe('That ISBN isn’t valid. Check it, or leave it empty.')
    expect(text('too-long')).toBe('The description is over 4,000 characters. Shorten it, then save again.')
    expect(text('missing')).toBe('That book wasn’t found. It may have been deleted already.')
    expect(text('unavailable')).toBe('Something went wrong. Try again in a few minutes.')
    expect(noticesFor({ error: 'invalid' }, false)[0]?.kind).toBe('error')
  })

  it('puts what happened first, then the cover, then what failed', () => {
    expect(
      noticesFor({ status: 'imported', cover: 'large', error: 'unavailable' }, false).map((n) => n.testId),
    ).toEqual(['private-book-imported', 'private-book-cover-error', 'private-book-error'])
  })
})
