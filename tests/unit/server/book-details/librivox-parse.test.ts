import { describe, expect, it } from 'vitest'
import { isArchiveUrl, parseAudiobooks } from '~/server/book-details/librivox-parse'
import { SHERLOCK } from '../../../stubs/librivox-stub'

const GOOD = {
  title: 'A',
  totaltimesecs: 60,
  url_librivox: 'https://librivox.org/a/',
}
/** What GOOD is read as: everything it lacks is missing. */
const READ = {
  title: 'A',
  seconds: 60,
  url: 'https://librivox.org/a/',
  description: null,
  year: null,
  authors: [],
  cover: null,
}

const one = (fields: object) => parseAudiobooks({ books: [{ ...GOOD, ...fields }] })[0]

describe('parseAudiobooks', () => {
  it('reads LibriVox’s own answer: each recording’s title, length, author, year, summary, page and cover', () => {
    const books = parseAudiobooks({ books: SHERLOCK })
    expect(books.map((book) => [book.title, book.seconds])).toEqual([
      ['Adventures of Sherlock Holmes (version 3)', 48900],
      ['Adventures of Sherlock Holmes', 37079],
      ['Adventures of Sherlock Holmes (version 2)', 48567],
    ])
    expect(books[2]).toMatchObject({
      url: 'https://librivox.org/the-adventures-of-sherlock-holmes-by-sir-arthur-conan-doyle/',
      year: 1892,
      authors: [{ name: 'Sir Arthur Conan Doyle', lastName: 'Doyle' }],
      cover: 'https://archive.org/download/LibrivoxCdCoverArt19/Adventures_Sherlock_Holmes_V2_1209.jpg',
    })
    expect(books[2]?.description).toBe(
      'A collection of twelve short stories, originally published in Strand Magazine.\n\n(Summary by Ruth Golding)',
    )
  })

  it('reads the books and the authors from an object’s values as from a list', () => {
    const author = { first_name: 'Jane', last_name: 'Austen' }
    expect(parseAudiobooks({ books: { 7: { ...GOOD, authors: { 3: author } } } })).toEqual([
      { ...READ, authors: [{ name: 'Jane Austen', lastName: 'Austen' }] },
    ])
  })

  it('reads an author with no first name, and none without a last name', () => {
    expect(one({ authors: [{ first_name: '', last_name: 'Homer' }, { first_name: 'Anonymous' }, null, 'x'] })).toEqual({
      ...READ,
      authors: [{ name: 'Homer', lastName: 'Homer' }],
    })
  })

  it('skips a book without a title, a whole length above 0 or a page on LibriVox', () => {
    const bad = [
      { title: null },
      { title: ' ' },
      { title: 3 },
      ...[0, -5, 1.5, '37079', null, [60]].map((totaltimesecs) => ({ totaltimesecs })),
      ...[
        null,
        7,
        'not an address',
        'http://librivox.org/a/',
        'https://librivox.org.evil.example/a/',
        'https://me@librivox.org/a/',
        'https://librivox.org:8443/a/',
        'javascript:alert(1)',
        `https://librivox.org/${'a'.repeat(500)}`,
      ].map((url_librivox) => ({ url_librivox })),
    ]
    for (const fields of bad) expect(one(fields), JSON.stringify(fields)).toBeUndefined()
  })

  it('reads every other field of the wrong kind as missing, and never throws', () => {
    for (const field of ['description', 'copyright_year', 'authors', 'coverart_jpg'])
      for (const odd of [null, 7, [], [null], {}, { a: null }, true])
        expect(one({ [field]: odd }), `${field}: ${JSON.stringify(odd)}`).toEqual(READ)
    expect(one({ copyright_year: '0' })?.year).toBeNull()
    expect(one({ title: 'A\u0000 b' })?.title).toBe('A b')
  })

  it('takes a cover only from archive.org over https', () => {
    expect(one({ coverart_jpg: 'https://www.archive.org/a.jpg' })?.cover).toBe('https://www.archive.org/a.jpg')
    expect(one({ coverart_jpg: 'https://evil.example/a.jpg' })?.cover).toBeNull()
  })

  it('reads nothing from an answer that isn’t a list of books', () => {
    for (const json of [null, [], 'text', 7, {}, { books: null }, { books: 'x' }, { books: [null, 'x', 7] }])
      expect(parseAudiobooks(json), JSON.stringify(json)).toEqual([])
  })
})

describe('isArchiveUrl', () => {
  it('allows archive.org and its hosts over https, and nothing else', () => {
    const allowed = (url: string) => isArchiveUrl(new URL(url))
    expect(allowed('https://archive.org/a.jpg')).toBe(true)
    expect(allowed('https://dn710904.ca.archive.org/a.jpg')).toBe(true)
    for (const url of [
      'http://archive.org/a.jpg',
      'https://evilarchive.org/a.jpg',
      'https://archive.org.evil.example/a.jpg',
      'https://archive.org:8443/a.jpg',
      'https://me@archive.org/a.jpg',
      'http://169.254.169.254/latest',
    ])
      expect(allowed(url), url).toBe(false)
  })
})
