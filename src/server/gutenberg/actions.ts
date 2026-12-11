import '@tanstack/react-start/server-only'
import {
  GUTENBERG_BODY_MAX,
  GUTENBERG_FILE,
  GUTENBERG_SEARCH,
  type GutenbergErrorCode,
  type GutenbergRefusal,
  gutenbergFileName,
} from '../../shared/gutenberg/contract.ts'
import { noStoreJson } from '../auth.ts'
import { getConfig } from '../config.ts'
import type { Pool } from '../db.ts'
import type { OutboundProblem } from '../outbound.ts'
import { takePace } from '../pace.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { fetchEpub, type GutenbergOptions, searchBooks } from './client.ts'
import { enterDownload, type GutenbergKind } from './pacing.ts'

/**
 * The books page's search of Project Gutenberg, and the download of the book a reader picks. Nothing is stored and
 * no event is recorded: the reader's browser imports the file, which is then an ordinary import.
 */

const gutenberg = signedInEndpoints<GutenbergErrorCode, GutenbergRefusal>({ maxBytes: GUTENBERG_BODY_MAX })
const { fail } = gutenberg

const PROBLEMS: Record<OutboundProblem, [number, Exclude<GutenbergErrorCode, 'limited'>]> = {
  busy: [503, 'busy'],
  unavailable: [502, 'unavailable'],
  'not-found': [404, 'not_found'],
  'too-large': [413, 'too_large'],
}

function failure(problem: OutboundProblem): Response {
  const [status, code] = PROBLEMS[problem]
  return fail(status, code)
}

/** With FREE_BOOKS=off, every request is answered as if the endpoints weren't there, before the gate. */
const isOff = () => getConfig().gutenbergBase === null
const notThere = () => noStoreJson(404, { error: 'not_found' })

async function limited(db: Pool, kind: GutenbergKind, userId: number): Promise<Response | null> {
  const retryAt = await takePace(db, kind === 'search' ? 'gutenberg-search' : 'gutenberg-file', String(userId))
  return retryAt ? fail(429, 'limited', { retryAt: retryAt.toISOString() }) : null
}

/** `POST /account/books/gutenberg/search`: one page of Gutenberg's search, `{ books, next }`. */
export async function handleGutenbergSearch(request: Request, options: GutenbergOptions = {}): Promise<Response> {
  if (isOff()) return notThere()
  return gutenberg.serve(GUTENBERG_SEARCH, request, { log: 'gutenberg search' }, async ({ session, db, input }) => {
    const refused = await limited(db, 'search', session.userId)
    if (refused) return refused
    const found = await searchBooks(input.query, input.page, { signal: request.signal, ...options })
    return found.ok ? { status: 200, answer: found.value } : failure(found.problem)
  })
}

const FILE_HEADERS = {
  'content-type': 'application/epub+zip',
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
} as const

/** The longest a download keeps its place while the reader's browser takes the file: 50 MB at under 1 Mbit/s. */
export const SEND_MAX_MS = 10 * 60_000
const CHUNK_BYTES = 64 * 1024

/**
 * The file as a stream that keeps the download's place until the last byte is sent, the reader stops taking it, or
 * `SEND_MAX_MS` passes, so two downloads in flight hold at most two files' bytes.
 */
function sentThenFreed(bytes: Uint8Array<ArrayBuffer>, release: () => void): ReadableStream<Uint8Array> {
  const timer = setTimeout(release, SEND_MAX_MS)
  const free = () => {
    clearTimeout(timer)
    release()
  }
  let at = 0
  /** A high-water mark of 0 pulls only when the reader's side reads, so the place is freed once it has the last byte. */
  return new ReadableStream(
    {
      pull(controller) {
        if (at >= bytes.length) {
          controller.close()
          free()
          return
        }
        const end = Math.min(at + CHUNK_BYTES, bytes.length)
        controller.enqueue(bytes.subarray(at, end))
        at = end
      },
      cancel: free,
    },
    { highWaterMark: 0 },
  )
}

/** `POST /account/books/gutenberg/file`: the EPUB of the book `{ id }`, for the reader's browser to import. */
export async function handleGutenbergFile(request: Request, options: GutenbergOptions = {}): Promise<Response> {
  if (isOff()) return notThere()
  return gutenberg.post(
    request,
    { log: 'gutenberg file', parse: GUTENBERG_FILE.parse },
    async ({ session, db, input }) => {
      /** A place first, so a busy answer doesn't count against the reader's hour. */
      const release = enterDownload()
      if (!release) return fail(503, 'busy')
      /** Freed here unless the file is sent, when the stream frees it. */
      let sending = false
      try {
        const refused = await limited(db, 'file', session.userId)
        if (refused) return refused
        const epub = await fetchEpub(input.id, { signal: request.signal, ...options })
        if (!epub.ok) return failure(epub.problem)
        const response = new Response(sentThenFreed(epub.value, release), {
          headers: {
            ...FILE_HEADERS,
            'content-length': String(epub.value.length),
            'content-disposition': `attachment; filename="${gutenbergFileName(input.id)}"`,
          },
        })
        sending = true
        return response
      } finally {
        if (!sending) release()
      }
    },
  )
}
