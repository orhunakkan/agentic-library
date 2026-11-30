import type { ChangeResult } from '~/client/lib/post'
import { isObject } from '~/shared/lib/json-shape'
import {
  NOTE_CREATE,
  NOTES_PAGE_COLOR,
  type NoteCreateBody,
  type NoteCreatedAnswer,
  type NotePageAnswer,
  type NoteSavedAnswer,
  noteChange,
  noteDeletePath,
  notePagePath,
} from '~/shared/notes/contract'
import { type NotePage, parseNotePage } from '~/shared/notes/format'
import type { PageColorChoice } from '~/shared/notes/palette'

/** Why a notes request didn't go through: a refusal's code, `offline` when it never arrived, or `failed`. */
export type NoteProblem =
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'too_large'
  | 'quota'
  | 'conflict'
  | 'limited'
  | 'offline'
  | 'failed'

const PROBLEMS: readonly NoteProblem[] = [
  'signed_out',
  'not_found',
  'invalid',
  'too_large',
  'quota',
  'conflict',
  'limited',
  'offline',
  'failed',
]

export type NoteResult<T> = ChangeResult<T, NoteProblem>

/**
 * Sends one request and reads its answer as unknown: `pick` checks a success's body and finds the value in it, or
 * says it isn't there. A refusal is read by its code; one this client doesn't know, or a body that isn't JSON, is a
 * failure, and a request that never arrived is `offline`.
 */
async function request<T>(
  path: string,
  init: RequestInit,
  pick: (body: unknown) => T | undefined,
): Promise<NoteResult<T>> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    return { ok: false, problem: 'offline' }
  }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => undefined)
  if (response.ok) {
    const value = pick(body)
    return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
  }
  const code = isObject(body) ? body.error : undefined
  return { ok: false, problem: PROBLEMS.find((problem) => problem === code) ?? 'failed' }
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const isRevision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)

const revisionOf = (body: unknown) =>
  isObject(body) && isRevision(body.revision) ? { revision: body.revision } : undefined

const noContent = (body: unknown) => (body === null ? true : undefined)

export function createNote(body: NoteCreateBody): Promise<NoteResult<NoteCreatedAnswer>> {
  return request(NOTE_CREATE.path, postJson(body), (answer) =>
    isObject(answer) &&
    typeof answer.id === 'string' &&
    isRevision(answer.revision) &&
    typeof answer.existed === 'boolean'
      ? { id: answer.id, revision: answer.revision, existed: answer.existed }
      : undefined,
  )
}

export function saveNotePage(id: string, page: NotePage, revision: number): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ page, revision }), revisionOf)
}

export function renameNote(id: string, title: string | null): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ title }), revisionOf)
}

export function deleteNote(id: string): Promise<NoteResult<true>> {
  return request(noteDeletePath(id), { method: 'POST' }, noContent)
}

export function setNotesPageColor(color: PageColorChoice): Promise<NoteResult<true>> {
  return request(NOTES_PAGE_COLOR.path, postJson({ color }), noContent)
}

/** Reads a note's page, checked with the same parser the server stores it with. */
export function readNote(id: string): Promise<NoteResult<NotePageAnswer>> {
  return request(notePagePath(id), { method: 'GET' }, (answer) => {
    if (!isObject(answer)) return undefined
    const page = parseNotePage(answer.page)
    const { title, revision, updatedAt } = answer
    if (!page || (title !== null && typeof title !== 'string') || !isRevision(revision)) return undefined
    return typeof updatedAt === 'string' ? { title, page, revision, updatedAt } : undefined
  })
}
