import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AUTHOR_MAX, parseSearch, TITLE_MAX } from '~/server/gutenberg/opds'

const fixture = (name: string) =>
  readFileSync(new URL(`../../../stubs/gutenberg/${name}.xml`, import.meta.url)).toString('utf8')

const feed = (entries: string, links = '') =>
  `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">${links}${entries}</feed>`

describe('parseSearch', () => {
  it('reads each book of a search answer, in order, skipping the sort orders', () => {
    const { books, next } = parseSearch(fixture('search-austen'))
    expect(books.slice(0, 3)).toEqual([
      { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' },
      { id: 158, title: 'Emma', author: 'Jane Austen' },
      { id: 161, title: 'Sense and Sensibility', author: 'Jane Austen' },
    ])
    expect(books).toHaveLength(10)
    expect(books.map((b) => b.title)).not.toContain('Sort Alphabetically by Title')
    expect(books[8]).toEqual({
      id: 42078,
      title: 'Pride and Prejudice: A Play Founded on Jane Austen’s Novel',
      author: 'Mary Keith Medbery Mackaye',
    })
    expect(next).toBe(true)
  })

  it('says there is no next page on the last one, and finds nothing in an empty answer', () => {
    const last = parseSearch(fixture('search-austen-2'))
    expect(last.books.map((b) => b.id)).toEqual([1212, 21839, 17797])
    expect(last.next).toBe(false)
    expect(parseSearch(fixture('search-none'))).toEqual({ books: [], next: false })
  })

  it('takes the id from urn:gutenberg and the author from <author><name>', () => {
    const xml = feed(`
      <entry>
        <title>Frankenstein; Or, The Modern Prometheus</title>
        <id>urn:gutenberg:84:2</id>
        <author><name>Shelley, Mary Wollstonecraft</name></author>
        <content type="xhtml"><div>Mary Shelley<br/>Science fiction</div></content>
      </entry>`)
    expect(parseSearch(xml).books).toEqual([
      { id: 84, title: 'Frankenstein; Or, The Modern Prometheus', author: 'Shelley, Mary Wollstonecraft' },
    ])
  })

  it('takes the first line of <content> as the author when there is no <author>, and none from empty content', () => {
    const xml = feed(`
      <entry><title>Two lines</title><id>x</id><link href="/ebooks/2701.opds"/>
        <content type="text">Herman Melville
Whaling</content></entry>
      <entry><title>No author</title><id>urn:gutenberg:10</id><content type="text">  </content></entry>
      <entry><title>No content</title><id>urn:gutenberg:11</id></entry>`)
    expect(parseSearch(xml).books).toEqual([
      { id: 2701, title: 'Two lines', author: 'Herman Melville' },
      { id: 10, title: 'No author', author: null },
      { id: 11, title: 'No content', author: null },
    ])
  })

  it('skips entries without a book id or a title, such as authors and subjects', () => {
    const xml = feed(`
      <entry><title>Austen, Jane, 1775-1817</title><id>https://www.gutenberg.org/ebooks/author/68.opds</id>
        <link href="/ebooks/author/68.opds"/></entry>
      <entry><title>England -- Fiction</title><link href="/ebooks/subject/1.opds"/></entry>
      <entry><title> </title><id>urn:gutenberg:12</id></entry>
      <entry><title>Too big</title><id>urn:gutenberg:99999999</id></entry>
      <entry><title>Kept</title><id>urn:gutenberg:13</id></entry>`)
    expect(parseSearch(xml).books).toEqual([{ id: 13, title: 'Kept', author: null }])
  })

  it('cuts long titles and authors, and cleans control characters and line breaks', () => {
    const xml = feed(`
      <entry><title>${'t'.repeat(400)}</title><id>urn:gutenberg:1</id>
        <author><name>${'a'.repeat(250)}</name></author></entry>
      <entry><title>Tab\tand\u0007 bell</title><id>urn:gutenberg:2</id></entry>`)
    const [long, odd] = parseSearch(xml).books
    expect(long?.title).toHaveLength(TITLE_MAX)
    expect(long?.author).toHaveLength(AUTHOR_MAX)
    expect([TITLE_MAX, AUTHOR_MAX]).toEqual([300, 200])
    expect(odd?.title).toBe('Tab and bell')
  })

  it('reads a next link only on the feed, and nothing from an answer that isn’t a feed', () => {
    expect(parseSearch(feed('', '<link rel="next" href="/ebooks/search.opds/?start_index=26"/>')).next).toBe(true)
    expect(
      parseSearch(feed('<entry><title>A</title><id>urn:gutenberg:1</id><link rel="next" href="/x"/></entry>')).next,
    ).toBe(false)
    expect(parseSearch('<html><body>Too many requests</body></html>')).toEqual({ books: [], next: false })
    expect(parseSearch('')).toEqual({ books: [], next: false })
  })
})
