import { readFileSync } from 'node:fs'

/**
 * LibriVox's API, asked by the addresses Folio would ask, so a test sees the real ones, and archive.org, where its
 * covers are. The recordings are as LibriVox answered on 17 December 2026, with shorter summaries.
 */

const DOYLE = { id: '467', first_name: 'Sir Arthur Conan', last_name: 'Doyle', dob: '1859', dod: '1930' }

/** Three recordings of one book, told apart by their lengths; the first is made nearly as long as the last. */
export const SHERLOCK = [
  {
    id: '4469',
    title: 'Adventures of Sherlock Holmes (version 3)',
    description: 'Dr. Watson chronicles here some of the more interesting cases. (Summary by Mark F. Smith)',
    copyright_year: '1892',
    url_librivox: 'https://librivox.org/the-adventures-of-sherlock-holmes-by-sir-arthur-conan-doyle-2/',
    totaltimesecs: 48900,
    authors: [DOYLE],
    coverart_jpg: 'https://www.archive.org/download/LibrivoxCdCoverArt5/Adventures_of_Sherlock_Holmes_1008.jpg',
  },
  {
    id: '314',
    title: 'Adventures of Sherlock Holmes',
    description: 'A collection of twelve stories by Arthur Conan Doyle. (Summary from Wikipedia)',
    copyright_year: '1892',
    url_librivox: 'https://librivox.org/the-adventures-of-sherlock-holmes/',
    totaltimesecs: 37079,
    authors: [DOYLE],
    coverart_jpg: 'https://www.archive.org/download/LibrivoxCdCoverArt4/Adventures_of_Sherlock_Holmes_1003.jpg',
  },
  {
    id: '4135',
    title: 'Adventures of Sherlock Holmes (version 2)',
    description:
      'A collection of twelve short stories, originally published in <i>Strand Magazine</i>.<br /><br />(Summary by Ruth Golding) ',
    copyright_year: '1892',
    url_librivox: 'https://librivox.org/the-adventures-of-sherlock-holmes-by-sir-arthur-conan-doyle/',
    totaltimesecs: 48567,
    authors: [DOYLE],
    coverart_jpg: 'https://archive.org/download/LibrivoxCdCoverArt19/Adventures_Sherlock_Holmes_V2_1209.jpg',
  },
]

/** Titles, as Folio asks for them, that answer differently; any other has no match. */
export const STUB_AUDIOBOOKS = {
  sherlock: 'Adventures of Sherlock Holmes',
  /** A recording with no summary and a cover that redirects away from archive.org. */
  away: 'Cover Away',
  /** A web page in place of JSON. */
  page: 'Web Page',
  down: 'LibriVox Down',
} as const

const AWAY = {
  title: STUB_AUDIOBOOKS.away,
  totaltimesecs: 1000,
  url_librivox: 'https://librivox.org/cover-away/',
  authors: { 1: { first_name: 'Ada', last_name: 'Archer' } },
  description: null,
  coverart_jpg: 'https://archive.org/download/away.jpg',
}

const coverImage = () =>
  new Response(new Uint8Array(readFileSync(new URL('../fixtures/images/cover.jpg', import.meta.url))), {
    headers: { 'content-type': 'image/jpeg' },
  })

const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } })

export function librivoxStub(url: URL): Response {
  if (url.hostname === 'www.archive.org') return redirectTo(`https://archive.org${url.pathname}`)
  if (url.hostname === 'archive.org') {
    if (url.pathname === '/download/away.jpg') return redirectTo('https://evil.example/cover.jpg')
    return redirectTo('https://dn710904.ca.archive.org/cover.jpg')
  }
  if (url.hostname.endsWith('.archive.org')) return coverImage()
  if (url.pathname !== '/api/feed/audiobooks') return new Response('Not found', { status: 404 })
  switch (url.searchParams.get('title')) {
    case `^${STUB_AUDIOBOOKS.sherlock}`:
      return Response.json({ books: SHERLOCK })
    case `^${STUB_AUDIOBOOKS.away}`:
      return Response.json({ books: [AWAY] })
    case `^${STUB_AUDIOBOOKS.page}`:
      return new Response('<!doctype html><title>LibriVox</title>')
    case `^${STUB_AUDIOBOOKS.down}`:
      return new Response('Error', { status: 500 })
    default:
      return Response.json({ error: 'Audiobooks could not be found' }, { status: 404 })
  }
}
