import { readFileSync } from 'node:fs'
import { makeEpub } from '../fixtures/zip.ts'

/** A stand-in for Project Gutenberg's search feed and EPUB downloads, at the paths Folio asks for. */

const xml = (name: string) =>
  new Response(readFileSync(new URL(`./gutenberg/${name}.xml`, import.meta.url)), {
    headers: { 'content-type': 'application/atom+xml;profile=opds-catalog' },
  })

export const STUB_QUERIES = {
  found: 'austen',
  busy: 'gutenberg busy',
  error: 'gutenberg error',
  slow: 'gutenberg slow',
  away: 'gutenberg away',
  page: 'gutenberg page',
} as const

/** Books whose download misbehaves; any other number is a small EPUB behind Gutenberg's own redirect. */
export const STUB_BOOKS = { away: 2, huge: 3, notZip: 4, missing: 5, loop: 6, busy: 7 } as const

/** The EPUB every other book number downloads as. */
export const STUB_EPUB = makeEpub({
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  files: [{ name: 'chapter-1.xhtml', body: '<h1>Chapter 1</h1><p>It is a truth universally acknowledged.</p>' }],
})

const MB = 1024 * 1024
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

/** A ZIP header and then zeros, `size` bytes in all, made as it's read, so the stub never holds it. */
function largeBody(size: number): ReadableStream<Uint8Array> {
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent >= size) return controller.close()
      const chunk = new Uint8Array(Math.min(MB, size - sent))
      if (sent === 0) chunk.set([0x50, 0x4b, 0x03, 0x04])
      sent += chunk.length
      controller.enqueue(chunk)
    },
  })
}

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

function search(url: URL, signal: AbortSignal | null): Response | Promise<Response> {
  const query = url.searchParams.get('query')
  const start = url.searchParams.get('start_index')
  switch (query) {
    case STUB_QUERIES.found:
      return xml(start === '26' ? 'search-austen-2' : 'search-austen')
    case STUB_QUERIES.busy:
      return new Response('Too many requests', { status: 429 })
    case STUB_QUERIES.error:
      return new Response('Error', { status: 500 })
    case STUB_QUERIES.slow:
      return waitOrAbort(SLOW_MS, signal).then(() => xml('search-none'))
    case STUB_QUERIES.away:
      return redirect('https://evil.example/ebooks/search.opds/')
    case STUB_QUERIES.page:
      return new Response('<html><body>Please wait</body></html>', { headers: { 'content-type': 'text/html' } })
    default:
      return xml('search-none')
  }
}

function download(id: number, hop: number): Response {
  switch (id) {
    case STUB_BOOKS.away:
      return redirect(`https://evil.example/cache/epub/${id}/pg${id}-images-3.epub`)
    case STUB_BOOKS.huge:
      return new Response(largeBody(50 * MB + 1), { headers: { 'content-type': 'application/epub+zip' } })
    case STUB_BOOKS.notZip:
      return new Response('<html><body>Not a book</body></html>', { headers: { 'content-type': 'text/html' } })
    case STUB_BOOKS.missing:
      return new Response('Not found', { status: 404 })
    case STUB_BOOKS.loop:
      return redirect(`/ebooks/${id}.epub3.images?hop=${hop + 1}`)
    case STUB_BOOKS.busy:
      return new Response('Busy', { status: 503 })
    default:
      return redirect(`/cache/epub/${id}/pg${id}-images-3.epub`)
  }
}

export async function gutenbergStub(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (!/^Folio \(/.test(request.headers.get('user-agent') ?? '')) return new Response('No User-Agent', { status: 403 })
  if (url.pathname === '/ebooks/search.opds/') return search(url, request.signal)
  const asked = /^\/ebooks\/(\d+)\.epub3\.images$/.exec(url.pathname)
  if (asked) return download(Number(asked[1]), Number(url.searchParams.get('hop') ?? 0))
  const cached = /^\/cache\/epub\/(\d+)\/pg\1-images-3\.epub$/.exec(url.pathname)
  if (cached)
    return new Response(new Uint8Array(STUB_EPUB), {
      headers: { 'content-type': 'application/epub+zip', 'content-length': String(STUB_EPUB.length) },
    })
  return new Response('Not found', { status: 404 })
}
