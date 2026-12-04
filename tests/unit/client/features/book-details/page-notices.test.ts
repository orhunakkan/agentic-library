import { describe, expect, it } from 'vitest'
import { bookSearch, noticesFor } from '~/client/features/book-details/page-notices'

describe('bookSearch', () => {
  it('keeps the pair’s statuses and errors', () => {
    expect(bookSearch({ status: 'paired', error: 'taken' })).toMatchObject({ status: 'paired', error: 'taken' })
    expect(bookSearch({ status: 'unpaired', error: 'not-ebook' })).toMatchObject({
      status: 'unpaired',
      error: 'not-ebook',
    })
  })

  it('keeps a status, an error and a cover problem the page knows', () => {
    expect(bookSearch({ status: 'saved', error: 'too-long', cover: 'small' })).toEqual({
      status: 'saved',
      error: 'too-long',
      cover: 'small',
      edit: undefined,
    })
  })

  it('keeps a request to edit the chapter matches, and nothing else to edit', () => {
    expect(bookSearch({ edit: 'chapters' }).edit).toBe('chapters')
    expect(bookSearch({ edit: 'details' }).edit).toBeUndefined()
  })

  it('drops values it doesn’t know, and anything else in the query', () => {
    expect(bookSearch({ status: 'deleted', error: 42, cover: ['small'], next: '/elsewhere' })).toEqual({
      status: undefined,
      error: undefined,
      cover: undefined,
      edit: undefined,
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

  it('says an audiobook was paired or unpaired', () => {
    expect(noticesFor({ status: 'paired' }, true)).toEqual([
      {
        kind: 'success',
        text: 'Paired. Each book’s page now links to the other.',
        testId: 'private-audiobook-paired',
      },
    ])
    expect(noticesFor({ status: 'unpaired' }, true)).toEqual([
      { kind: 'success', text: 'Unpaired. The two books are separate again.', testId: 'private-audiobook-unpaired' },
    ])
  })

  it('says why a pair was refused', () => {
    expect(noticesFor({ error: 'not-ebook' }, true)).toEqual([
      {
        kind: 'error',
        text: 'That book can’t be paired. Choose one of your own ebooks that has finished importing, not an article.',
        testId: 'private-audiobook-error',
      },
    ])
    expect(noticesFor({ error: 'taken' }, true)[0]?.text).toBe(
      'That ebook is already paired with another audiobook. Unpair it there first.',
    )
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
