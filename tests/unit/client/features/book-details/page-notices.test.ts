import { describe, expect, it } from 'vitest'
import { type BookSearch, bookSearch, noticesFor } from '~/client/features/book-details/page-notices'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')

/** The notices as the page shows them in English. */
const notices = (search: BookSearch, audio: boolean) =>
  noticesFor(search, audio, english).map(({ kind, message, testId }) => ({ kind, text: english._(message), testId }))

describe('bookSearch', () => {
  it('keeps the place to listen from only when it is a chapter and a second', () => {
    expect(bookSearch({ listen: 3, at: 240 })).toMatchObject({ listen: 3, at: 240 })
    expect(bookSearch({ listen: 3, at: 0 })).toMatchObject({ listen: 3, at: 0 })
    for (const search of [
      { listen: 0, at: 1 },
      { listen: 'x', at: 1 },
      { listen: 3 },
      { at: 5 },
      { listen: 3, at: -1 },
    ])
      expect(bookSearch(search), JSON.stringify(search)).toMatchObject({ listen: undefined, at: undefined })
  })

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

  it('keeps the details filled in that the page knows, in its own order, as one text', () => {
    expect(bookSearch({ filled: 'cover,description' }).filled).toBe('cover,description')
    expect(bookSearch({ filled: 'year,title,cover,cover' }).filled).toBe('cover,year')
    expect(bookSearch({ filled: 'series,publisher' }).filled).toBe('publisher,series')
    expect(bookSearch({ filled: 'isbn' }).filled).toBeUndefined()
    expect(bookSearch({ filled: ['cover'] }).filled).toBeUndefined()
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
    expect(notices({}, false)).toEqual([])
  })

  it('says what was saved, under the book’s test id', () => {
    expect(notices({ status: 'saved' }, false)).toEqual([
      { kind: 'success', text: 'Details saved.', testId: 'private-book-saved' },
    ])
    expect(notices({ status: 'cover-removed' }, false)).toEqual([
      { kind: 'success', text: 'The generated cover is back.', testId: 'private-book-cover-removed' },
    ])
  })

  it('says a book or an audiobook was imported, in its own words', () => {
    expect(notices({ status: 'imported' }, false)).toEqual([
      { kind: 'success', text: 'Book imported. It’s on your shelf.', testId: 'private-book-imported' },
    ])
    expect(notices({ status: 'imported' }, true)).toEqual([
      { kind: 'success', text: 'Audiobook imported. It’s on your shelf.', testId: 'private-audiobook-imported' },
    ])
  })

  it('names the audiobook’s area in its other notices', () => {
    expect(notices({ status: 'saved', error: 'missing' }, true).map((n) => n.testId)).toEqual([
      'private-audiobook-saved',
      'private-audiobook-error',
    ])
  })

  it('says an audiobook was paired or unpaired', () => {
    expect(notices({ status: 'paired' }, true)).toEqual([
      {
        kind: 'success',
        text: 'Paired. Each book’s page now links to the other.',
        testId: 'private-audiobook-paired',
      },
    ])
    expect(notices({ status: 'unpaired' }, true)).toEqual([
      { kind: 'success', text: 'Unpaired. The two books are separate again.', testId: 'private-audiobook-unpaired' },
    ])
  })

  it('says why a pair was refused', () => {
    expect(notices({ error: 'not-ebook' }, true)).toEqual([
      {
        kind: 'error',
        text: 'That book can’t be paired. Choose one of your own ebooks that has finished importing, not an article.',
        testId: 'private-audiobook-error',
      },
    ])
    expect(notices({ error: 'taken' }, true)[0]?.text).toBe(
      'That ebook is already paired with another audiobook. Unpair it there first.',
    )
  })

  it('says why the cover was left out of an import', () => {
    expect(notices({ cover: 'type' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image couldn’t be read.',
    )
    expect(notices({ cover: 'small' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image is too small.',
    )
    expect(notices({ cover: 'large' }, false)[0]?.text).toBe(
      'The book was imported without its cover: the image is too large.',
    )
    expect(notices({ cover: 'unavailable' }, false)[0]).toEqual({
      kind: 'error',
      text: 'The book was imported without its cover: it couldn’t be saved.',
      testId: 'private-book-cover-error',
    })
  })

  it('names what was filled in from the ISBN, joined as a list', () => {
    const said = (filled: string) => notices({ status: 'imported', filled }, false)[1]
    expect(said('cover,description,year')).toEqual({
      kind: 'success',
      text: 'Added a cover, a description and the year from the book’s ISBN. Change them under Cover and details.',
      testId: 'book-details-filled',
    })
    expect(said('year,publisher,series')?.text).toMatch(/^Added the year, the publisher and the series from/)
    expect(said('cover,year')?.text).toMatch(/^Added a cover and the year from/)
    expect(said('description')?.text).toBe(
      'Added a description from the book’s ISBN. Change it under Cover and details.',
    )
  })

  it('doesn’t say the file’s cover was left out once another was added in its place', () => {
    const ids = (filled: string) =>
      notices({ status: 'imported', cover: 'small', filled }, false).map((notice) => notice.testId)
    expect(ids('cover')).toEqual(['private-book-imported', 'book-details-filled'])
    expect(ids('year')).toEqual(['private-book-imported', 'book-details-filled', 'private-book-cover-error'])
  })

  it('names what was filled in only after an import, on an audiobook too', () => {
    expect(notices({ filled: 'cover' }, false)).toEqual([])
    expect(notices({ status: 'imported', filled: 'cover' }, true).map((notice) => notice.testId)).toEqual([
      'private-audiobook-imported',
      'book-details-filled',
    ])
  })

  it('says what came of an offered match', () => {
    const said = (search: Record<string, unknown>) => notices(bookSearch(search), false)
    expect(said({ status: 'offer-used' })).toEqual([
      { kind: 'success', text: 'Details added.', testId: 'private-book-offer-used' },
    ])
    expect(said({ status: 'offer-dismissed' })[0]?.text).toBe('Folio won’t offer that match again.')
    expect(said({ error: 'offer-gone' })).toEqual([
      { kind: 'error', text: 'That match isn’t offered any more.', testId: 'private-book-error' },
    ])
  })

  it('says what went wrong with the details', () => {
    const text = (error: NonNullable<Parameters<typeof noticesFor>[0]['error']>) => notices({ error }, false)[0]?.text
    expect(text('invalid')).toBe('Those details couldn’t be saved. Check the title and author, then try again.')
    expect(text('invalid-isbn')).toBe('That ISBN isn’t valid. Check it, or leave it empty.')
    expect(text('too-long')).toBe('The description is over 4,000 characters. Shorten it, then save again.')
    expect(text('missing')).toBe('That book wasn’t found. It may have been deleted already.')
    expect(text('unavailable')).toBe('Something went wrong. Try again in a few minutes.')
    expect(notices({ error: 'invalid' }, false)[0]?.kind).toBe('error')
  })

  it('puts what happened first, then the cover, then what failed', () => {
    expect(notices({ status: 'imported', cover: 'large', error: 'unavailable' }, false).map((n) => n.testId)).toEqual([
      'private-book-imported',
      'private-book-cover-error',
      'private-book-error',
    ])
  })
})

describe('the notices in the pseudo-locale', () => {
  it('leave no English', () => {
    const pseudo = testI18n('en-XA')
    const searches: BookSearch[] = [
      ...(
        [
          'imported',
          'saved',
          'cover-removed',
          'paired',
          'unpaired',
          'chapters-saved',
          'offer-used',
          'offer-dismissed',
        ] as const
      ).map((status) => ({
        status,
      })),
      ...(
        ['invalid', 'invalid-isbn', 'too-long', 'missing', 'not-ebook', 'taken', 'offer-gone', 'unavailable'] as const
      ).map((error) => ({ error })),
      ...(['type', 'small', 'large', 'unavailable'] as const).map((cover) => ({ cover })),
      { status: 'imported', filled: 'cover,description,year,publisher,series' },
      { status: 'imported', filled: 'year' },
    ]
    const texts = [false, true].flatMap((audio) =>
      searches.flatMap((search) => noticesFor(search, audio, pseudo).map((notice) => pseudo._(notice.message))),
    )
    expect(untranslatedWords(texts)).toEqual([])
  })
})
