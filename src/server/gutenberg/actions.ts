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
import type { OutboundProblem } from '../outbound.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { fetchEpub, type GutenbergOptions, searchBooks } from './client.ts'
import { enterDownload, type GutenbergKind, takeGutenberg } from './pacing.ts'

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

function limited(kind: GutenbergKind, userId: number): Response | null {
  const retryAt = takeGutenberg(kind, userId)
  return retryAt ? fail(429, 'limited', { retryAt: retryAt.toISOString() }) : null
}

/** `POST /account/books/gutenberg/search`: one page of Gutenberg's search, `{ books, next }`. */
export async function handleGutenbergSearch(request: Request, options: GutenbergOptions = {}): Promise<Response> {
  if (isOff()) return notThere()
  return gutenberg.serve(GUTENBERG_SEARCH, request, { log: 'gutenberg search' }, async ({ session, input }) => {
    const refused = limited('search', session.userId)
    if (refused) return refused
    const found = await searchBooks(input.query, input.page, options)
    return found.ok ? { status: 200, answer: found.value } : failure(found.problem)
  })
}

const FILE_HEADERS = {
  'content-type': 'application/epub+zip',
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
} as const

/** `POST /account/books/gutenberg/file`: the EPUB of the book `{ id }`, for the reader's browser to import. */
export async function handleGutenbergFile(request: Request, options: GutenbergOptions = {}): Promise<Response> {
  if (isOff()) return notThere()
  return gutenberg.post(request, { log: 'gutenberg file', parse: GUTENBERG_FILE.parse }, async ({ session, input }) => {
    const refused = limited('file', session.userId)
    if (refused) return refused
    const release = enterDownload()
    if (!release) return fail(503, 'busy')
    const epub = await fetchEpub(input.id, options).finally(release)
    if (!epub.ok) return failure(epub.problem)
    return new Response(epub.value, {
      headers: {
        ...FILE_HEADERS,
        'content-length': String(epub.value.length),
        'content-disposition': `attachment; filename="${gutenbergFileName(input.id)}"`,
      },
    })
  })
}
