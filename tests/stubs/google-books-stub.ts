import { readFileSync } from 'node:fs'
import { STUB_ISBNS } from './open-library-stub.ts'

/**
 * Google Books, as the Books API documents its volumes, for the ISBNs of the Open Library stub. Written by hand, as the
 * API answers nothing without a key. It is asked by the addresses Folio would ask, so a test sees the real ones.
 */

/** The volumes found by ISBN, each 12 characters long, as Google's ids are. */
export const STUB_VOLUMES = {
  /** A cover, an HTML description, a date and both ISBNs. */
  full: 'fullVolume01',
  /** Another book than the one asked for, as a search may give. */
  other: 'otherVolume1',
  /** A cover on Google's other picture host, reached by a redirect. */
  redirect: 'redirectVol1',
  /** A cover that redirects to a site that isn't Google's. */
  away: 'awayVolume01',
  /** Nothing but a title. */
  bare: 'bareVolume_1',
} as const

const BARE = { id: STUB_VOLUMES.bare, volumeInfo: { title: 'Bare Bones' } }

const volume = (id: string, isbn: string) => ({
  id,
  volumeInfo: {
    title: 'The Harbour Year',
    authors: ['Ada Archer', 'Grace Tester'],
    publisher: 'Quay Press',
    publishedDate: '2019-05-07',
    language: 'en',
    description: '<p>A year by the <b>harbour</b>.</p><p>With gulls.</p>',
    industryIdentifiers: [
      { type: 'OTHER', identifier: 'UOM:39015000000001' },
      { type: 'ISBN_13', identifier: isbn },
    ],
    imageLinks: {
      smallThumbnail: `http://books.google.com/books/content?id=${id}&printsec=frontcover&img=1&zoom=5&edge=curl&source=gbs_api`,
      thumbnail: `http://books.google.com/books/content?id=${id}&printsec=frontcover&img=1&zoom=1&edge=curl&source=gbs_api`,
    },
  },
})

const coverImage = () =>
  new Response(new Uint8Array(readFileSync(new URL('../fixtures/images/cover.jpg', import.meta.url))), {
    headers: { 'content-type': 'image/jpeg' },
  })

const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } })

function byIsbn(isbn: string): Response {
  switch (isbn) {
    case STUB_ISBNS.busy:
      return Response.json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })
    case STUB_ISBNS.other:
      return Response.json({ items: [volume(STUB_VOLUMES.other, '9780141439518')] })
    /** Google answers an ISBN it doesn't know with no items at all. */
    case STUB_ISBNS.lost:
      return Response.json({})
    default:
      return Response.json({ items: [volume(STUB_VOLUMES.full, isbn)] })
  }
}

/** Titles that answer differently; any other finds one volume with the title asked for, by Ada Archer, in English. */
export const STUB_GOOGLE_TITLES = { none: 'No Such Title', german: 'Auf Deutsch' } as const

function byTitle(query: string): Response {
  const title = /intitle:"([^"]*)"/.exec(query)?.[1] ?? ''
  if (title.startsWith(STUB_GOOGLE_TITLES.none)) return Response.json({})
  const found = volume(STUB_VOLUMES.full, STUB_ISBNS.none)
  const language = title === STUB_GOOGLE_TITLES.german ? 'de' : 'en'
  return Response.json({ items: [{ ...found, volumeInfo: { ...found.volumeInfo, title, language } }] })
}

export function googleBooksStub(url: URL): Response {
  if (url.hostname === 'lh3.googleusercontent.com') return coverImage()
  if (url.hostname === 'books.google.com') {
    const id = url.searchParams.get('id')
    if (id === STUB_VOLUMES.redirect) return redirectTo('https://lh3.googleusercontent.com/cover')
    if (id === STUB_VOLUMES.away) return redirectTo('https://evil.example/cover.jpg')
    return coverImage()
  }
  if (!url.searchParams.get('key')) return Response.json({ error: { code: 429 } }, { status: 429 })
  const query = url.searchParams.get('q')
  if (url.pathname === '/books/v1/volumes' && query?.startsWith('isbn:')) return byIsbn(query.slice('isbn:'.length))
  if (url.pathname === '/books/v1/volumes' && query?.startsWith('intitle:')) return byTitle(query)
  const id = /^\/books\/v1\/volumes\/([\w-]+)$/.exec(url.pathname)?.[1]
  if (id === STUB_VOLUMES.bare) return Response.json(BARE)
  if (Object.values(STUB_VOLUMES).some((known) => known === id))
    return Response.json(volume(id as string, STUB_ISBNS.none))
  return Response.json({ error: { code: 404 } }, { status: 404 })
}
