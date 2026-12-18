import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(new URL(path, import.meta.url))
const json = (name: string) => JSON.parse(read(`./open-library/${name}.json`).toString('utf8')) as unknown

export const STUB_TITLES = {
  none: 'Nothing Matches This',
  busy: 'Open Library Busy',
  error: 'Open Library Error',
  slow: 'Open Library Slow',
  away: 'Open Library Away',
  /** Found only without its subtitle, which its edition has; its author's main name is in Hebrew. */
  sapiens: 'Sapiens',
  /** A match with neither a cover nor a description. */
  bare: 'Bare Match',
  /** Two works with the title, the exact one after one with a subtitle. */
  two: 'Two Works',
  /** A retelling, which only the work's subtitle says: its edition has none. */
  retold: 'Retold Work',
} as const

/** ISBNs whose search answers differently; any other finds Pride and Prejudice. */
export const STUB_ISBNS = {
  none: '9780000000002',
  error: '9780000000019',
  busy: '9780000000026',
  /** A match with a year, and neither a cover nor a description. */
  bare: '9780000000033',
  /** A match whose work can't be fetched. */
  lost: '9780000000040',
  /** One it doesn't know, for which Google Books finds only another book. */
  other: '9780000000057',
  /** A book in a series, with a publisher, a cover and a description. */
  series: '9780000000064',
  /** A match whose edition carries another ISBN, so its publisher isn't this book's. */
  edition: '9780000000071',
} as const

export const STUB_COVERS = { huge: 2, missing: 3, redirect: 4, away: 5 } as const

const SLOW_MS = 10_000

function waitOrAbort(ms: number, signal: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('aborted', 'AbortError'))
    })
  })
}

const image = (name: string) =>
  new Response(new Uint8Array(read(`../fixtures/images/${name}`)), { headers: { 'content-type': 'image/jpeg' } })

/** Leviathan Wakes, as Open Library gives it, with the one edition that carries `isbn`. */
const LEVIATHAN = (isbn: string) => ({
  key: '/works/OL16114008W',
  title: 'Leviathan Wakes',
  author_name: ['James S. A. Corey'],
  author_alternative_name: ['Corey, James S. A.', 'Джеймс Кори'],
  first_publish_year: 2009,
  cover_i: 7314237,
  series_name: ['The Expanse'],
  series_position: ['1'],
  editions: { numFound: 29, docs: [{ title: 'Leviathan Wakes', publisher: ['Orbit'], isbn: [isbn] }] },
})

/** Sapiens, as Open Library gives it, with the edition that fits the search. */
const SAPIENS = {
  key: '/works/OL17075811W',
  title: 'קיצור תולדות האנושות',
  author_name: ['יובל נח הררי'],
  author_alternative_name: ['Harari, Yuval N.', 'Yuval Noah Harari'],
  first_publish_year: 2011,
  cover_i: 8374890,
  editions: {
    numFound: 90,
    docs: [{ title: 'Sapiens', subtitle: 'A Brief History of Humankind', publisher: ['Vintage'], isbn: [] }],
  },
}

function isbnSearch(isbn: string): Response {
  switch (isbn) {
    case STUB_ISBNS.none:
    case STUB_ISBNS.other:
      return Response.json({ numFound: 0, docs: [] })
    case STUB_ISBNS.error:
      return new Response('Error', { status: 500 })
    case STUB_ISBNS.busy:
      return new Response('Busy', { status: 503 })
    case STUB_ISBNS.bare:
      return Response.json({ docs: [{ key: '/works/OL405W', title: 'Bare', first_publish_year: 1950 }] })
    case STUB_ISBNS.lost:
      return Response.json({ docs: [{ key: '/works/OL404W', title: 'Lost', first_publish_year: 1951, cover_i: 1 }] })
    case STUB_ISBNS.series:
      return Response.json({ docs: [LEVIATHAN(isbn)] })
    case STUB_ISBNS.edition:
      return Response.json({ docs: [LEVIATHAN('9780316134675')] })
    default:
      return Response.json(json('search-isbn'))
  }
}

export async function openLibraryStub(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const at = url.pathname.search(/\/(api|covers)\//)
  if (at < 0) return new Response('Not found', { status: 404 })
  const [, kind, rest] = /^\/(api|covers)(\/.*)$/.exec(url.pathname.slice(at)) ?? []
  const fromServer = kind === 'api' || /-L\.jpg$/.test(rest ?? '')
  if (fromServer && !/^Folio \(/.test(request.headers.get('user-agent') ?? ''))
    return new Response('No User-Agent', { status: 400 })

  if (kind === 'api' && rest === '/search.json') {
    const q = url.searchParams.get('q')
    if (q?.startsWith('isbn:')) return isbnSearch(q.slice('isbn:'.length))
    switch (url.searchParams.get('title')) {
      case STUB_TITLES.none:
        return Response.json({ numFound: 0, docs: [] })
      case STUB_TITLES.busy:
        return new Response('Busy', { status: 503 })
      case STUB_TITLES.error:
        return new Response('Error', { status: 500 })
      case STUB_TITLES.slow:
        await waitOrAbort(SLOW_MS, request.signal)
        return Response.json({ docs: [] })
      case STUB_TITLES.away:
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/search.json' } })
      case STUB_TITLES.sapiens:
        return Response.json({ docs: [SAPIENS] })
      case `${STUB_TITLES.sapiens}: A Brief History of Humankind`:
        return Response.json({ numFound: 0, docs: [] })
      case STUB_TITLES.bare:
        return Response.json({ docs: [{ key: '/works/OL405W', title: STUB_TITLES.bare, author_name: ['Ada Archer'] }] })
      case STUB_TITLES.retold:
        return Response.json({
          docs: [
            {
              key: '/works/OL408W',
              title: STUB_TITLES.retold,
              subtitle: 'A Graphic History',
              author_name: ['Ada Archer'],
              cover_i: 1,
              editions: { docs: [{ title: STUB_TITLES.retold }] },
            },
          ],
        })
      case STUB_TITLES.two:
        return Response.json({
          docs: [
            {
              key: '/works/OL406W',
              title: STUB_TITLES.two,
              subtitle: 'Retold',
              author_name: ['Ada Archer'],
              cover_i: 1,
            },
            { key: '/works/OL407W', title: STUB_TITLES.two, author_name: ['Ada Archer'], cover_i: 1 },
          ],
        })
      default:
        return Response.json(json('search-title'))
    }
  }

  const workMatch = kind === 'api' ? /^\/works\/(OL\d+W)\.json$/.exec(rest ?? '') : null
  if (workMatch) {
    const id = workMatch[1] as string
    if (id === 'OL66554W') return Response.json(json('work-OL66554W'))
    if (id === 'OL404W') return new Response('Not found', { status: 404 })
    if (id === 'OL405W') return Response.json({ key: '/works/OL405W' })
    return Response.json({ key: `/works/${id}`, description: { type: '/type/text', value: `About the work ${id}.` } })
  }

  const coverMatch = kind === 'covers' ? /^\/b\/id\/(\d+)-([SML])\.jpg$/.exec(rest ?? '') : null
  if (coverMatch) {
    const id = Number(coverMatch[1])
    if (id === STUB_COVERS.missing) return new Response('Not found', { status: 404 })
    if (id === STUB_COVERS.huge) return image('huge.jpg')
    if (id === STUB_COVERS.redirect)
      return new Response(null, { status: 302, headers: { location: `1-${coverMatch[2]}.jpg` } })
    if (id === STUB_COVERS.away)
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/cover.jpg' } })
    return image('cover.jpg')
  }
  return new Response('Not found', { status: 404 })
}

/**
 * The stub's answer to `url` when it is at Open Library's API or covers base, as the config names them, for a test's
 * `fetch` to give; null for any other site.
 */
export function openLibraryAt(
  url: URL,
  init: RequestInit | undefined,
  bases: { openLibraryBase: string; openLibraryCoversBase: string },
): Promise<Response> | null {
  for (const [base, kind] of [
    [bases.openLibraryBase, 'api'],
    [bases.openLibraryCoversBase, 'covers'],
  ] as const)
    if (url.href.startsWith(base))
      return openLibraryStub(new Request(`http://stub/${kind}${url.href.slice(base.length)}`, init))
  return null
}
