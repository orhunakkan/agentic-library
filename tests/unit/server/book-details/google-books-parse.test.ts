import { describe, expect, it } from 'vitest'
import { isCoverUrl, parseVolume, parseVolumes } from '~/server/book-details/google-books-parse'

const ID = 'fullVolume01'
const of = (volumeInfo: object) => parseVolume({ id: ID, volumeInfo: { title: 'A', ...volumeInfo } })

describe('parseVolumes', () => {
  it('reads a volume: its title, first author, year, plain-text description, ISBNs and https cover', () => {
    const json = {
      items: [
        {
          id: ID,
          volumeInfo: {
            title: 'The Harbour  Year',
            subtitle: 'A Diary',
            publisher: 'Quay Press',
            language: 'en-GB',
            authors: ['Ada Archer', 'Grace Tester'],
            publishedDate: '2019-05-07',
            description: '<p>A year by the <b>harbour</b>.</p><p>With gulls.</p>',
            industryIdentifiers: [
              { type: 'ISBN_10', identifier: '0141439513' },
              { type: 'ISBN_13', identifier: '9780141439518' },
            ],
            imageLinks: { thumbnail: 'http://books.google.com/books/content?id=x&img=1&zoom=5&edge=curl' },
          },
        },
      ],
    }
    expect(parseVolumes(json)).toEqual([
      {
        volume: ID,
        title: 'The Harbour Year',
        subtitle: 'A Diary',
        author: 'Ada Archer',
        otherAuthors: ['Grace Tester'],
        year: 2019,
        description: 'A year by the harbour.\n\nWith gulls.',
        isbns: ['9780141439518'],
        thumb: 'https://books.google.com/books/content?id=x&img=1&zoom=1',
        publisher: 'Quay Press',
        language: 'en-GB',
      },
    ])
  })

  it('reads nothing from an answer with no items, or that isn’t one', () => {
    expect([{}, null, [], { items: 'none' }, 'text'].map(parseVolumes)).toEqual([[], [], [], [], []])
  })

  it('skips malformed volumes and keeps at most five', () => {
    const good = { id: ID, volumeInfo: { title: 'A' } }
    const items = [null, { id: ID }, { id: '../../evil', volumeInfo: { title: 'A' } }, { id: ID, volumeInfo: {} }]
    expect(parseVolumes({ items: [...items, ...Array.from({ length: 6 }, () => good)] })).toHaveLength(5)
  })
})

describe('parseVolume', () => {
  it('leaves out each field that is missing or of the wrong kind', () => {
    const none = {
      volume: ID,
      title: 'A',
      subtitle: null,
      author: null,
      otherAuthors: [],
      year: null,
      description: null,
      isbns: [],
      thumb: null,
      publisher: null,
      language: null,
    }
    expect(of({})).toEqual(none)
    for (const odd of [null, 7, ['x'], {}])
      expect(of({ subtitle: odd, publisher: odd, language: odd }), JSON.stringify(odd)).toEqual(none)
    expect(
      of({
        authors: 'Ada',
        publishedDate: 2019,
        description: 1,
        industryIdentifiers: [1, { identifier: 2 }],
        imageLinks: 3,
      }),
    ).toEqual(none)
  })

  it('takes the year from the first four digits of the date, and none that can’t be one', () => {
    const years = ['2019', '2019-05', '1813-01-28', '0000', '99', 'May 2019', '9999'].map(
      (publishedDate) => of({ publishedDate })?.year,
    )
    expect(years).toEqual([2019, 2019, 1813, null, null, null, null])
  })

  it('takes a cover only from Google’s picture hosts, over https', () => {
    const thumbOf = (thumbnail: string) => of({ imageLinks: { thumbnail } })?.thumb
    expect(thumbOf('http://lh3.googleusercontent.com/a?zoom=1')).toBe('https://lh3.googleusercontent.com/a?zoom=1')
    for (const link of [
      'https://evil.example/a.jpg',
      'http://books.google.com.evil.example/a',
      'http://books.google.com:8080/a',
      'http://me@books.google.com/a',
      'http://169.254.169.254/latest',
      'javascript:alert(1)',
      'not a link',
    ])
      expect(thumbOf(link), link).toBeNull()
  })
})

describe('isCoverUrl', () => {
  it('allows books.google.com and googleusercontent.com’s hosts over https, and nothing else', () => {
    const allowed = (url: string) => isCoverUrl(new URL(url))
    expect(allowed('https://books.google.com/books/content?id=x')).toBe(true)
    expect(allowed('https://lh3.googleusercontent.com/x')).toBe(true)
    expect(allowed('http://books.google.com/books/content?id=x')).toBe(false)
    expect(allowed('https://googleusercontent.com.evil.example/x')).toBe(false)
    expect(allowed('https://evilgoogleusercontent.com/x')).toBe(false)
  })
})
