import { describe, expect, it } from 'vitest'
import { acquisitionFeed, type BookEntry, navigationFeed } from '~/shared/opds/atom'

const ORIGIN = 'https://folio.example'
const UPDATED = new Date('2026-12-08T10:00:00Z')
const ATOM = 'http://www.w3.org/2005/Atom'
const DC = 'http://purl.org/dc/terms/'

/** The browser's XML parser, which is strict: a document that isn't well-formed XML parses to a `parsererror`. */
function parse(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
  return document
}

/** A title with every character XML treats specially, and some it can't hold at all. */
const AWKWARD = `Tom & Jerry's <"Guide"> \u0001￾ to ]]> café 😀`

function book(n: number, extra: Partial<BookEntry> = {}): BookEntry {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  return {
    id,
    title: AWKWARD,
    author: AWKWARD,
    updated: UPDATED,
    language: 'en',
    publisher: AWKWARD,
    issued: 1813,
    summary: AWKWARD,
    cover: { href: `${ORIGIN}/opds/covers/${id}.png?a=1&b=2`, type: 'image/png' },
    download: `${ORIGIN}/opds/books/${id}.epub`,
    alternate: `${ORIGIN}/account/books/${id}`,
    ...extra,
  }
}

const head = (path: string) => ({
  id: `${ORIGIN}${path}`,
  title: AWKWARD,
  self: `${ORIGIN}${path}`,
  start: `${ORIGIN}/opds`,
  up: `${ORIGIN}/opds`,
  updated: UPDATED,
})

describe('OPDS feeds', () => {
  it('a navigation feed parses as XML in the Atom namespace, its text intact', () => {
    const document = parse(
      navigationFeed({
        ...head('/opds/shelves'),
        entries: [
          {
            id: `${ORIGIN}/opds/shelves/1`,
            title: AWKWARD,
            href: `${ORIGIN}/opds/shelves/1`,
            kind: 'acquisition',
            content: '3 books',
            updated: UPDATED,
          },
        ],
      }),
    )
    expect(document.documentElement.namespaceURI).toBe(ATOM)
    expect(document.documentElement.localName).toBe('feed')
    const entry = document.getElementsByTagNameNS(ATOM, 'entry')[0]
    expect(entry?.getElementsByTagNameNS(ATOM, 'title')[0]?.textContent).toBe(
      `Tom & Jerry's <"Guide"> \u0001￾ to ]]> café 😀`.replaceAll('\u0001', '').replaceAll('\uFFFE', ''),
    )
  })

  it('an empty navigation feed and an empty acquisition feed parse', () => {
    parse(navigationFeed({ ...head('/opds/shelves'), entries: [] }))
    parse(acquisitionFeed({ ...head('/opds/articles'), page: 1, entries: [] }))
  })

  it('an acquisition feed of every field, and each page of a paged one, parse', () => {
    const document = parse(acquisitionFeed({ ...head('/opds/books'), page: 1, entries: [book(1)] }))
    const entry = document.getElementsByTagNameNS(ATOM, 'entry')[0]
    expect(entry?.getElementsByTagNameNS(DC, 'issued')[0]?.textContent).toBe('1813')
    expect(entry?.getElementsByTagNameNS(DC, 'publisher')[0]?.textContent).toContain('Tom & Jerry')
    const cover = [...(entry?.getElementsByTagNameNS(ATOM, 'link') ?? [])].find(
      (link) => link.getAttribute('rel') === 'http://opds-spec.org/image',
    )
    expect(cover?.getAttribute('href')).toBe(`${ORIGIN}/opds/covers/${book(1).id}.png?a=1&b=2`)

    const entries = Array.from({ length: 101 }, (_, i) => book(i + 1, { publisher: null, issued: null, summary: null }))
    for (const page of [1, 2, 3]) {
      const paged = parse(acquisitionFeed({ ...head('/opds/books'), page, entries }))
      expect(paged.getElementsByTagNameNS(ATOM, 'entry').length).toBe(page === 3 ? 1 : 50)
    }
  })
})
