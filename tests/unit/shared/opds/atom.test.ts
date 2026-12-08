import { describe, expect, it } from 'vitest'
import {
  acquisitionFeed,
  type BookEntry,
  escapeXml,
  navigationFeed,
  OPDS_ACQUISITION,
  OPDS_NAVIGATION,
  OPDS_PAGE_SIZE,
  pageOf,
} from '~/shared/opds/atom'

const ORIGIN = 'https://folio.example'
const UPDATED = new Date('2026-12-08T10:00:00Z')

function book(n: number, extra: Partial<BookEntry> = {}): BookEntry {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  return {
    id,
    title: `Book ${n}`,
    author: 'Ada',
    updated: UPDATED,
    language: 'en',
    cover: { href: `${ORIGIN}/opds/covers/${id}.png`, type: 'image/png' },
    download: `${ORIGIN}/opds/books/${id}.epub`,
    alternate: `${ORIGIN}/account/books/${id}`,
    ...extra,
  }
}

const head = {
  id: `${ORIGIN}/opds/books`,
  title: 'Books',
  self: `${ORIGIN}/opds/books`,
  start: `${ORIGIN}/opds`,
  up: `${ORIGIN}/opds`,
  updated: UPDATED,
}

const links = (xml: string) =>
  [...xml.matchAll(/<link rel="([^"]+)" href="([^"]+)" type="([^"]+)"\/>/g)].map(([, rel, href, type]) => ({
    rel,
    href,
    type,
  }))

describe('escapeXml', () => {
  it('escapes &, <, > and both quotes', () => {
    expect(escapeXml(`Tom & Jerry <say> "hi" 'there'`)).toBe(
      'Tom &amp; Jerry &lt;say&gt; &quot;hi&quot; &apos;there&apos;',
    )
  })

  it('drops characters XML can’t hold, keeping tabs, newlines and astral ones', () => {
    expect(escapeXml('a\u0000b\u0008c\tc\nd￾e￿f\uD800g😀')).toBe('abc\tc\ndefg😀')
  })
})

describe('content types', () => {
  it('name the OPDS kind and UTF-8', () => {
    expect(OPDS_NAVIGATION).toBe('application/atom+xml;profile=opds-catalog;kind=navigation;charset=utf-8')
    expect(OPDS_ACQUISITION).toBe('application/atom+xml;profile=opds-catalog;kind=acquisition;charset=utf-8')
  })
})

describe('navigationFeed', () => {
  const xml = navigationFeed({
    ...head,
    id: `${ORIGIN}/opds`,
    title: 'Folio',
    self: `${ORIGIN}/opds`,
    up: undefined,
    entries: [
      {
        id: `${ORIGIN}/opds/books`,
        title: 'Books',
        href: `${ORIGIN}/opds/books`,
        kind: 'acquisition',
        content: '12 books',
        updated: UPDATED,
      },
      {
        id: `${ORIGIN}/opds/shelves`,
        title: 'Shelves & "lists"',
        href: `${ORIGIN}/opds/shelves`,
        kind: 'navigation',
        content: '2 shelves',
        updated: UPDATED,
      },
    ],
  })

  it('is an Atom feed with the OPDS and Dublin Core namespaces, its id, title and updated', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"')).toBe(
      true,
    )
    expect(xml).toContain('xmlns:dc="http://purl.org/dc/terms/"')
    expect(xml).toContain('xmlns:opds="http://opds-spec.org/2010/catalog"')
    expect(xml).toContain(`<id>${ORIGIN}/opds</id>`)
    expect(xml).toContain('<title>Folio</title>')
    expect(xml).toContain('<updated>2026-12-08T10:00:00.000Z</updated>')
  })

  it('links to itself and the start, with no up at the top', () => {
    expect(links(xml).slice(0, 2)).toEqual([
      { rel: 'self', href: `${ORIGIN}/opds`, type: OPDS_NAVIGATION },
      { rel: 'start', href: `${ORIGIN}/opds`, type: OPDS_NAVIGATION },
    ])
    expect(xml).not.toContain('rel="up"')
  })

  it('has an entry per subsection, of the kind it leads to, with its count as content, escaped', () => {
    expect(links(xml).slice(2)).toEqual([
      { rel: 'subsection', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
      { rel: 'subsection', href: `${ORIGIN}/opds/shelves`, type: OPDS_NAVIGATION },
    ])
    expect(xml).toContain('<content type="text">12 books</content>')
    expect(xml).toContain('<title>Shelves &amp; &quot;lists&quot;</title>')
  })
})

describe('acquisitionFeed', () => {
  it('describes a book: id, title, author, updated, language, publisher, year and summary', () => {
    const xml = acquisitionFeed({
      ...head,
      page: 1,
      entries: [
        book(1, {
          title: 'Pride & <Prejudice>',
          author: 'Jane "J" Austen',
          publisher: 'T. Egerton',
          issued: 1813,
          summary: 'A novel of <manners>.',
        }),
      ],
    })
    const id = book(1).id
    expect(xml).toContain(`<id>urn:uuid:${id}</id>`)
    expect(xml).toContain('<title>Pride &amp; &lt;Prejudice&gt;</title>')
    expect(xml).toContain('<author><name>Jane &quot;J&quot; Austen</name></author>')
    expect(xml).toContain('<dc:language>en</dc:language>')
    expect(xml).toContain('<dc:publisher>T. Egerton</dc:publisher>')
    expect(xml).toContain('<dc:issued>1813</dc:issued>')
    expect(xml).toContain('<summary type="text">A novel of &lt;manners&gt;.</summary>')
  })

  it('leaves out the publisher, year and summary a book doesn’t have', () => {
    const xml = acquisitionFeed({ ...head, page: 1, entries: [book(1, { publisher: null, issued: null })] })
    expect(xml).not.toContain('dc:publisher>')
    expect(xml).not.toContain('dc:issued>')
    expect(xml).not.toContain('<summary')
  })

  it('links the cover, its thumbnail, the EPUB and the book’s page, and the feed to itself, start and up', () => {
    const one = book(1, { cover: { href: `${ORIGIN}/opds/covers/x.jpg`, type: 'image/jpeg' } })
    const xml = acquisitionFeed({ ...head, page: 1, entries: [one] })
    expect(links(xml)).toEqual([
      { rel: 'self', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
      { rel: 'start', href: `${ORIGIN}/opds`, type: OPDS_NAVIGATION },
      { rel: 'up', href: `${ORIGIN}/opds`, type: OPDS_NAVIGATION },
      { rel: 'http://opds-spec.org/image', href: `${ORIGIN}/opds/covers/x.jpg`, type: 'image/jpeg' },
      { rel: 'http://opds-spec.org/image/thumbnail', href: `${ORIGIN}/opds/covers/x.jpg`, type: 'image/jpeg' },
      { rel: 'http://opds-spec.org/acquisition', href: one.download, type: 'application/epub+zip' },
      { rel: 'alternate', href: one.alternate, type: 'text/html' },
    ])
  })

  it('names an author when a book has none', () => {
    const xml = acquisitionFeed({ ...head, page: 1, entries: [book(1, { author: '' })] })
    expect(xml).toContain('<author><name>Unknown</name></author>')
  })

  it('has no paging links for 50 entries or fewer', () => {
    const xml = acquisitionFeed({
      ...head,
      page: 1,
      entries: Array.from({ length: OPDS_PAGE_SIZE }, (_, i) => book(i)),
    })
    expect(OPDS_PAGE_SIZE).toBe(50)
    expect(xml.match(/<entry>/g)).toHaveLength(50)
    expect(xml).not.toMatch(/rel="(first|previous|next)"/)
  })

  describe('of 120 entries, in pages of 50', () => {
    const entries = Array.from({ length: 120 }, (_, i) => book(i + 1))
    const paging = (page: number) => {
      const xml = acquisitionFeed({ ...head, page, entries })
      return {
        titles: [...xml.matchAll(/<entry>\s*<title>([^<]+)</g)].map((m) => m[1]),
        links: links(xml).filter((l) => ['self', 'first', 'previous', 'next'].includes(l.rel ?? '')),
      }
    }

    it('page 1 has the first 50, and links to the next', () => {
      const { titles, links } = paging(1)
      expect([titles.length, titles[0], titles.at(-1)]).toEqual([50, 'Book 1', 'Book 50'])
      expect(links).toEqual([
        { rel: 'self', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
        { rel: 'first', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
        { rel: 'next', href: `${ORIGIN}/opds/books?page=2`, type: OPDS_ACQUISITION },
      ])
    })

    it('a middle page links to the first, previous and next', () => {
      const { titles, links } = paging(2)
      expect([titles.length, titles[0], titles.at(-1)]).toEqual([50, 'Book 51', 'Book 100'])
      expect(links).toEqual([
        { rel: 'self', href: `${ORIGIN}/opds/books?page=2`, type: OPDS_ACQUISITION },
        { rel: 'first', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
        { rel: 'previous', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
        { rel: 'next', href: `${ORIGIN}/opds/books?page=3`, type: OPDS_ACQUISITION },
      ])
    })

    it('the last page has the rest, and no next', () => {
      const { titles, links } = paging(3)
      expect([titles.length, titles[0], titles.at(-1)]).toEqual([20, 'Book 101', 'Book 120'])
      expect(links).toEqual([
        { rel: 'self', href: `${ORIGIN}/opds/books?page=3`, type: OPDS_ACQUISITION },
        { rel: 'first', href: `${ORIGIN}/opds/books`, type: OPDS_ACQUISITION },
        { rel: 'previous', href: `${ORIGIN}/opds/books?page=2`, type: OPDS_ACQUISITION },
      ])
    })
  })
})

describe('pageOf', () => {
  it('reads ?page= as a whole number from 1 to the last page, 1 when left out', () => {
    expect(pageOf(null, 120)).toBe(1)
    expect(pageOf('1', 120)).toBe(1)
    expect(pageOf('3', 120)).toBe(3)
    expect(pageOf(null, 0)).toBe(1)
    expect(pageOf('1', 0)).toBe(1)
  })

  it('refuses a page past the last, zero, and anything that isn’t a plain number', () => {
    for (const value of ['4', '0', '-1', '1.5', '2abc', ' 2', '', '02', '9'.repeat(20)])
      expect(pageOf(value, 120), value).toBeNull()
  })
})
