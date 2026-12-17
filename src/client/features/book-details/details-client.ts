import { type ChangeResult, postBody } from '~/client/lib/post'
import type { CoverSource, LookupSource } from '~/shared/content/private-book'

export type CommonProblem = 'not_found' | 'signed_out' | 'unavailable'
export type UploadProblem = CommonProblem | 'unreadable' | 'small'
export type LookupProblem = CommonProblem | 'rate' | 'busy' | 'invalid'

export interface UploadedCover {
  src: string
  width: number
  height: number
  source: CoverSource
}

/** A book one of the sites found, with the id that site knows it by. */
export type LookupMatch = { title: string; author: string | null; year: number | null; thumb: string | null } & (
  | { source: 'open-library'; work: string; coverId: number | null }
  | { source: 'google-books'; volume: string }
)

/** The match to apply, by its site's id, and what to use from it. */
export type ApplyBody = { useCover: boolean; useDescription: boolean } & (
  | { source: 'open-library'; work: string; coverId: number | null }
  | { source: 'google-books'; volume: string }
)

export type Applied = {
  changed: {
    description: boolean
    cover: boolean
    isbn: boolean
    year: boolean
    publisher: boolean
    series: boolean
  }
  cover: UploadedCover | null
  coverProblem?: 'cover-too-large' | 'cover-failed'
}

const COMMON: Record<string, CommonProblem> = { not_found: 'not_found', signed_out: 'signed_out' }

const errorOf = (data: Record<string, unknown>) => (typeof data.error === 'string' ? data.error : '')

export async function uploadCover(
  id: string,
  blob: Blob,
  source: Exclude<CoverSource, LookupSource>,
): Promise<ChangeResult<UploadedCover, UploadProblem>> {
  const answer = await postBody(
    `/account/books/${encodeURIComponent(id)}/cover?source=${source}`,
    blob,
    blob.type || 'image/jpeg',
  )
  if (!answer) return { ok: false, problem: 'unavailable' }
  if (answer.ok) return { ok: true, value: (answer.data as { cover: UploadedCover }).cover }
  const error = errorOf(answer.data)
  if (error === 'image') return { ok: false, problem: answer.data.problem === 'small' ? 'small' : 'unreadable' }
  return { ok: false, problem: COMMON[error] ?? 'unavailable' }
}

const LOOKUP_PROBLEMS: Record<string, LookupProblem> = {
  ...COMMON,
  rate: 'rate',
  busy: 'busy',
  invalid: 'invalid',
  unavailable: 'unavailable',
}

export async function lookup(query: {
  book: string
  title: string
  author: string
  isbn: string
}): Promise<ChangeResult<LookupMatch[], LookupProblem>> {
  const answer = await postBody('/account/books/lookup', JSON.stringify(query), 'application/json')
  if (!answer) return { ok: false, problem: 'unavailable' }
  if (answer.ok) return { ok: true, value: (answer.data as { matches: LookupMatch[] }).matches }
  return { ok: false, problem: LOOKUP_PROBLEMS[errorOf(answer.data)] ?? 'unavailable' }
}

export async function applyMatch(id: string, body: ApplyBody): Promise<ChangeResult<Applied, LookupProblem>> {
  const answer = await postBody(
    `/account/books/${encodeURIComponent(id)}/open-library`,
    JSON.stringify(body),
    'application/json',
  )
  if (!answer) return { ok: false, problem: 'unavailable' }
  if (answer.ok) return { ok: true, value: answer.data as Applied }
  return { ok: false, problem: LOOKUP_PROBLEMS[errorOf(answer.data)] ?? 'unavailable' }
}
