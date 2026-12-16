import { isObject } from '~/shared/lib/json-shape'
import {
  NOTE_CREATE,
  NOTES_PAGE_COLOR,
  type NoteCreateBody,
  type NoteCreatedAnswer,
  type NoteLinkRequest,
  type NotePageAnswer,
  type NotePageEntry,
  type NoteSavedAnswer,
  noteChange,
  noteDeletePath,
  notePagePath,
} from '~/shared/notes/contract'
import { type NotePage, parseNotePage } from '~/shared/notes/format'
import type { PageColorChoice } from '~/shared/notes/palette'

const PROBLEMS = [
  'signed_out',
  'not_found',
  'invalid',
  'too_large',
  'quota',
  'page_quota',
  'conflict',
  'limited',
  'linked',
  'offline',
  'failed',
] as const

/**
 * Why a notes request didn't go through: a refusal's code, `offline` when it never arrived, or `failed`. A quota
 * refusal past the account's pages, rather than its notes, is `page_quota`. `linked` is a highlight that has a note
 * already, and names it.
 */
export type NoteProblem = (typeof PROBLEMS)[number]

/** A problem that carries nothing more than its code: any but `linked`, which names the note. */
const isPlainProblem = (value: unknown): value is Exclude<NoteProblem, 'linked'> =>
  value !== 'linked' && PROBLEMS.some((problem) => problem === value)

export type NoteResult<T> =
  | { ok: true; value: T }
  | { ok: false; problem: Exclude<NoteProblem, 'linked'> }
  | { ok: false; problem: 'linked'; noteId: string }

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
  if (!isObject(body)) return { ok: false, problem: 'failed' }
  if (body.error === 'linked') {
    return typeof body.noteId === 'string'
      ? { ok: false, problem: 'linked', noteId: body.noteId }
      : { ok: false, problem: 'failed' }
  }
  const code = body.error === 'quota' && body.scope === 'pages' ? 'page_quota' : body.error
  return { ok: false, problem: isPlainProblem(code) ? code : 'failed' }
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

/** Saves one page of a note, by its id, on the revision the note was at. */
export function saveNotePage(
  id: string,
  pageId: string,
  page: NotePage,
  revision: number,
): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ pageId, page, revision }), revisionOf)
}

/** Makes a note's pages exactly `pages`, in that order, on the revision the note was at: a new id is an empty page. */
export function setNotePages(id: string, pages: string[], revision: number): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ pages, revision }), revisionOf)
}

export function renameNote(id: string, title: string | null): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ title }), revisionOf)
}

/** Attaches a note there is, moving it from where it was attached; a highlight that has a note already refuses it. */
export function attachNote(id: string, link: NoteLinkRequest): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ link }), revisionOf)
}

/** Detaches a note from the book it is attached to, keeping the note. */
export function unlinkNote(id: string): Promise<NoteResult<NoteSavedAnswer>> {
  return request(noteChange(id).path, postJson({ link: null }), revisionOf)
}

export function deleteNote(id: string): Promise<NoteResult<true>> {
  return request(noteDeletePath(id), { method: 'POST' }, noContent)
}

export function setNotesPageColor(color: PageColorChoice): Promise<NoteResult<true>> {
  return request(NOTES_PAGE_COLOR.path, postJson({ color }), noContent)
}

/** Reads an answer's pages, each checked with the same parser the server stores it with, or undefined. */
function pagesOf(value: unknown): NotePageEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  const pages: NotePageEntry[] = []
  for (const entry of value) {
    const page = isObject(entry) && typeof entry.id === 'string' ? parseNotePage(entry.page) : null
    if (!page) return undefined
    pages.push({ id: entry.id, page })
  }
  return pages
}

/** Reads a note's pages in order, or its first page alone (`first`), as a thumbnail draws it. */
export function readNote(id: string, { first = false } = {}): Promise<NoteResult<NotePageAnswer>> {
  return request(`${notePagePath(id)}${first ? '?first' : ''}`, { method: 'GET' }, (answer) => {
    if (!isObject(answer)) return undefined
    const pages = pagesOf(answer.pages)
    const { title, revision, updatedAt } = answer
    if (!pages || (title !== null && typeof title !== 'string') || !isRevision(revision)) return undefined
    return typeof updatedAt === 'string' ? { title, pages, revision, updatedAt } : undefined
  })
}
