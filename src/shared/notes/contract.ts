import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject, isOneOf, only } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'
import { type NotePage, parseNotePage, parseNoteTitle } from './format.ts'
import { PAGE_COLOR_CHOICES, type PageColorChoice } from './palette.ts'

/** `'quota'` and `'limited'` are the app-wide wire codes for a limit refusal and a rate limit. */
export type NoteErrorCode =
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'too_large'
  | 'quota'
  | 'conflict'
  | 'limited'
  | 'failed'

export type NoteErrorAnswer =
  | { error: Exclude<NoteErrorCode, 'quota' | 'limited'> }
  | { error: 'quota'; max: number }
  | { error: 'limited'; retryAt: string }

export interface NoteCreateBody {
  /** The id the client chose, so a create sent again after a lost answer finds the note it made instead of a second. */
  id?: string
  title?: string | null
  page: NotePage
}

export type NoteChangeBody = { page: NotePage; revision: number } | { title: string | null }

export interface NoteCreatedAnswer {
  id: string
  revision: number
  /** True when the note was already made by this create, sent before; its revision may have moved on since. */
  existed: boolean
}

export interface NoteSavedAnswer {
  revision: number
}

/** A note as the editor opens it. */
export interface NotePageAnswer {
  title: string | null
  page: NotePage
  revision: number
  updatedAt: string
}

/** A note as the editor opens it, from its route's loader. */
export interface EditorNote {
  id: string
  title: string | null
  page: NotePage
  revision: number
  createdAt: string
  updatedAt: string
}

export type NoteEditorState =
  | { kind: 'signed_out' }
  | { kind: 'not_found' }
  | { kind: 'note'; note: EditorNote; pageColor: PageColorChoice }

/** A note as the list shows it: everything but its page, which its thumbnail fetches when it scrolls into view. */
export interface NoteListRow {
  id: string
  title: string | null
  revision: number
  createdAt: string
  updatedAt: string
}

export type NotesListState = { kind: 'list'; notes: NoteListRow[]; pageColor: PageColorChoice }

export type NewNoteState = { kind: 'signed_out' } | { kind: 'new'; pageColor: PageColorChoice }

export interface NoteCreateInput {
  id: string | null
  title: string | null
  page: NotePage
}

export function parseNoteCreate(value: unknown): NoteCreateInput | null {
  if (!isObject(value) || !only(value, ['id', 'title', 'page'])) return null
  const { id } = value
  if (id !== undefined && (typeof id !== 'string' || !isUuid(id))) return null
  const page = parseNotePage(value.page)
  const title = value.title === undefined ? null : parseNoteTitle(value.title)
  return page && title !== undefined ? { id: id ?? null, title, page } : null
}

export type NoteChangeInput =
  | { kind: 'page'; page: NotePage; revision: number }
  | { kind: 'title'; title: string | null }

export function parseNoteChange(value: unknown): NoteChangeInput | null {
  if (!isObject(value)) return null
  if (exactly(value, ['title'])) {
    const title = parseNoteTitle(value.title)
    return title === undefined ? null : { kind: 'title', title }
  }
  if (!exactly(value, ['page', 'revision'])) return null
  const { revision } = value
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return null
  const page = parseNotePage(value.page)
  return page ? { kind: 'page', page, revision } : null
}

export function parsePageColorChoice(value: unknown): PageColorChoice | null {
  if (!isObject(value) || !exactly(value, ['color'])) return null
  return isOneOf(value.color, PAGE_COLOR_CHOICES) ? value.color : null
}

const notePath = (id: string) => `/account/notes/${encodeURIComponent(id)}`

/** Where a note's page is read from, with a GET. */
export const notePagePath = (id: string) => `${notePath(id)}/page`

/** Where a note is deleted, with a POST and no body. */
export const noteDeletePath = (id: string) => `${notePath(id)}/delete`

/** Makes a note from its first page. */
export const NOTE_CREATE = endpoint<NoteCreateBody, NoteCreatedAnswer, NoteErrorAnswer>()({
  path: '/account/notes',
  parse: parseNoteCreate,
})

/** Saves a note's page on the revision it was based on, or renames it. */
export const noteChange = (id: string) =>
  endpoint<NoteChangeBody, NoteSavedAnswer, NoteErrorAnswer>()({ path: notePath(id), parse: parseNoteChange })

/** Sets the page colour of every note of the account. It answers 204, with no body. */
export const NOTES_PAGE_COLOR = endpoint<{ color: PageColorChoice }, never, NoteErrorAnswer>()({
  path: '/account/notes/page-color',
  parse: parsePageColorChoice,
})
