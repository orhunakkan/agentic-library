import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { type CallFailure, call } from '~/client/lib/call'
import { post } from '~/client/lib/post'
import {
  GUTENBERG_FILE,
  GUTENBERG_QUERY_MAX,
  GUTENBERG_QUERY_MIN,
  GUTENBERG_SEARCH,
  type GutenbergBook,
  type GutenbergRefusal,
  type GutenbergSearchAnswer,
  gutenbergFileName,
} from '~/shared/gutenberg/contract'
import { isObject } from '~/shared/lib/json-shape'

/** The search of Project Gutenberg's free books, through Folio's server, and the download of the book chosen. */

export type GutenbergProblem =
  | { code: 'limited'; retryAt: string }
  | {
      code: 'busy' | 'unavailable' | 'not_found' | 'too_large' | 'invalid' | 'signed_out' | 'offline' | 'failed'
    }

const KNOWN = ['busy', 'unavailable', 'not_found', 'too_large', 'invalid', 'signed_out', 'offline'] as const

/** Reads a refusal as its problem; a code the endpoint doesn't send (a proxy's, a newer server's) is a failure. */
function problemOf(refusal: GutenbergRefusal | CallFailure | Record<string, unknown>): GutenbergProblem {
  if (refusal.error === 'limited')
    return 'retryAt' in refusal && typeof refusal.retryAt === 'string'
      ? { code: 'limited', retryAt: refusal.retryAt }
      : { code: 'failed' }
  return { code: KNOWN.find((code) => code === refusal.error) ?? 'failed' }
}

const isBook = (book: unknown): book is GutenbergBook =>
  isObject(book) &&
  typeof book.id === 'number' &&
  typeof book.title === 'string' &&
  (book.author === null || typeof book.author === 'string')

/** The answer comes from Folio's own server, but a proxy or a newer server could change it: check it before use. */
const isSearchAnswer = (answer: unknown): answer is GutenbergSearchAnswer =>
  isObject(answer) && Array.isArray(answer.books) && answer.books.every(isBook) && typeof answer.next === 'boolean'

export async function searchGutenberg(
  query: string,
  page: number,
): Promise<{ ok: true; value: GutenbergSearchAnswer } | { ok: false; problem: GutenbergProblem }> {
  const result = await call(GUTENBERG_SEARCH, { query, page })
  if (!result.ok) return { ok: false, problem: problemOf(result.refusal) }
  return isSearchAnswer(result.answer) ? { ok: true, value: result.answer } : { ok: false, problem: { code: 'failed' } }
}

/** Book `id` as a file to hand to the importer, named and typed as an EPUB picked from the reader's own device. */
export async function fetchGutenbergFile(id: number): Promise<File | GutenbergProblem> {
  try {
    const response = await post(GUTENBERG_FILE.path, { id })
    if (!response.ok) {
      const refusal: unknown = await response.json().catch(() => null)
      return isObject(refusal) ? problemOf(refusal) : { code: 'failed' }
    }
    if (response.headers.get('content-type') !== 'application/epub+zip') return { code: 'failed' }
    const blob = await response.blob()
    return new File([blob], gutenbergFileName(id), { type: 'application/epub+zip' })
  } catch {
    return { code: 'offline' }
  }
}

const shortest = GUTENBERG_QUERY_MIN
const longest = GUTENBERG_QUERY_MAX

const TEXT: Record<Exclude<GutenbergProblem['code'], 'limited'>, MessageDescriptor> = {
  busy: msg`Project Gutenberg is busy. Try again in a minute.`,
  unavailable: msg`Project Gutenberg can’t be reached just now. Try again later.`,
  not_found: msg`Project Gutenberg doesn’t have that book any more.`,
  too_large: msg`That book’s file is larger than 50 MB.`,
  invalid: msg`Search for ${shortest} to ${longest} characters.`,
  signed_out: msg`You’re signed out. Sign in again to search.`,
  offline: msg`You’re offline. Check your connection and try again.`,
  failed: msg`Something went wrong. Try again in a few minutes.`,
}

export function gutenbergProblemText(problem: GutenbergProblem, now = Date.now()): MessageDescriptor {
  if (problem.code !== 'limited') return TEXT[problem.code]
  const minutes = Math.max(1, Math.ceil((Date.parse(problem.retryAt) - now) / 60_000))
  return msg`You’ve searched or fetched many free books this hour. Try again in ${plural(minutes, { one: '# minute', other: '# minutes' })}.`
}
