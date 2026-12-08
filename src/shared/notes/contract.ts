import type { BookmarkPlace } from '../bookmarks/bookmarks.ts'
import { isBookSlug } from '../content/book-slug.ts'
import { type PagePosition, parsePosition } from '../content/position.ts'
import type { AiProvider } from '../lib/ai-models.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject, isOneOf, only } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'
import type { PageText } from './ai-contract.ts'
import { type NotePage, parseNotePage, parseNoteTitle } from './format.ts'
import { MAX_PAGES_PER_NOTE } from './limits.ts'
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
  | 'linked'
  | 'failed'

export type NoteErrorAnswer =
  | { error: Exclude<NoteErrorCode, 'quota' | 'limited' | 'linked'> }
  /** Past the account's notes, or past its pages across all its notes. */
  | { error: 'quota'; scope: 'notes' | 'pages'; max: number }
  | { error: 'limited'; retryAt: string }
  /** The highlight a new note was to be attached to has a note already: this one. */
  | { error: 'linked'; noteId: string }

/**
 * Where in a book to attach a new note: a page, or one of the reader's highlights in that book. The server finds the
 * words to anchor it by, as it does for a bookmark, so the browser sends no text.
 */
export type NoteLinkRequest = { book: string; position: PagePosition } | { book: string; highlight: string }

/** An attached note as the reader and the note's page show it, found again in the book's pages as they are now. */
export interface NoteLinkView {
  noteId: string
  title: string | null
  revision: number
  createdAt: string
  updatedAt: string
  book: { slug: string; title: string }
  kind: 'page' | 'passage'
  /** The highlight the note was made from; null for a page, and once that highlight is deleted. */
  highlightId: string | null
  /** The page's opening words, or the highlight's passage, with its spaces collapsed. */
  passage: string
  /** `moved` when a re-import moved the words to another page, `missing` when they are found nowhere. */
  status: 'ok' | 'moved' | 'missing'
  place: BookmarkPlace | null
}

/** One page of a note, by the id it keeps however the pages move. The client chooses it when it adds the page. */
export interface NotePageEntry {
  id: string
  page: NotePage
}

export interface NoteCreateBody {
  /** The id the client chose, so a create sent again after a lost answer finds the note it made instead of a second. */
  id?: string
  title?: string | null
  /** 1 to 50 pages, in order, with distinct ids. */
  pages: NotePageEntry[]
  /** Where in a book to attach the note, stored with it. */
  link?: NoteLinkRequest
}

export type NoteChangeBody =
  /** Saves one page. */
  | { pageId: string; page: NotePage; revision: number }
  /** Makes the note's pages exactly these ids, in this order: 1 to 50, distinct. A new id is an empty page. */
  | { pages: string[]; revision: number }
  | { title: string | null }
  /** The release before pages' save, kept for one release so an editor tab opened before it keeps saving: the first page. */
  | { page: NotePage; revision: number }
  /** Detaches the note from its book. Attaching an existing note isn't offered. */
  | { link: null }

export interface NoteCreatedAnswer {
  id: string
  revision: number
  /** True when the note was already made by this create, sent before; its revision may have moved on since. */
  existed: boolean
}

export interface NoteSavedAnswer {
  revision: number
}

/** A note as the editor opens it, or with its first page only, for a thumbnail. */
export interface NotePageAnswer {
  title: string | null
  pages: NotePageEntry[]
  revision: number
  updatedAt: string
}

/** A note as the editor opens it, from its route's loader. */
export interface EditorNote {
  id: string
  title: string | null
  /** In order, the first page first. */
  pages: NotePageEntry[]
  revision: number
  createdAt: string
  updatedAt: string
  /** Where the note is attached in a book, or null. */
  link: NoteLinkView | null
  /** The text a model read from each page that has some, in page order. */
  texts: PageText[]
}

export type NoteEditorState =
  | { kind: 'signed_out' }
  | { kind: 'not_found' }
  /** `aiProvider` is whose model the reader's Ask choice is, which reads a note's handwriting. */
  | { kind: 'note'; note: EditorNote; pageColor: PageColorChoice; aiProvider: AiProvider }

/** A note as the list shows it: everything but its pages. Its thumbnail fetches the first when it scrolls into view. */
export interface NoteListRow {
  id: string
  title: string | null
  revision: number
  pageCount: number
  createdAt: string
  updatedAt: string
  /** The book the note is attached to, or null. */
  book: { slug: string; title: string } | null
}

/** `q` is the search the list is narrowed by, or null; `total` counts every note of the account either way. */
export type NotesListState = {
  kind: 'list'
  notes: NoteListRow[]
  pageColor: PageColorChoice
  q: string | null
  total: number
}

export type NewNoteState =
  | { kind: 'signed_out' }
  /** `book` is the book the new note is to be attached to, or null when none was asked for or it can't be opened. */
  | { kind: 'new'; pageColor: PageColorChoice; book: { slug: string; title: string } | null; aiProvider: AiProvider }

export interface NoteCreateInput {
  id: string | null
  title: string | null
  pages: NotePageEntry[]
  link?: NoteLinkRequest
}

const isPageId = (value: unknown): value is string => typeof value === 'string' && isUuid(value)

const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

/** Whether `ids` are 1 to 50 distinct page ids. */
const arePageIds = (ids: readonly unknown[]): ids is string[] =>
  ids.length >= 1 && ids.length <= MAX_PAGES_PER_NOTE && ids.every(isPageId) && new Set(ids).size === ids.length

/** Reads a note's pages: 1 to 50 of `{ id, page }`, with distinct ids and every page a page. */
function parsePageEntries(value: unknown): NotePageEntry[] | null {
  if (!Array.isArray(value) || value.length > MAX_PAGES_PER_NOTE) return null
  const entries: NotePageEntry[] = []
  for (const entry of value) {
    if (!isObject(entry) || !exactly(entry, ['id', 'page']) || !isPageId(entry.id)) return null
    const page = parseNotePage(entry.page)
    if (!page) return null
    entries.push({ id: entry.id, page })
  }
  return arePageIds(entries.map((entry) => entry.id)) ? entries : null
}

/** Reads where to attach a new note: a book's slug and a page in it, or a book's slug and a highlight's id. */
function parseLinkRequest(value: unknown): NoteLinkRequest | null {
  if (!isObject(value) || !isBookSlug(value.book)) return null
  if (exactly(value, ['book', 'highlight']))
    return isPageId(value.highlight) ? { book: value.book, highlight: value.highlight } : null
  const position = exactly(value, ['book', 'position']) ? parsePosition(value.position) : null
  return position ? { book: value.book, position } : null
}

export function parseNoteCreate(value: unknown): NoteCreateInput | null {
  if (!isObject(value) || !only(value, ['id', 'title', 'pages', 'link'])) return null
  const { id } = value
  if (id !== undefined && !isPageId(id)) return null
  const pages = parsePageEntries(value.pages)
  const title = value.title === undefined ? null : parseNoteTitle(value.title)
  const link = value.link === undefined ? undefined : parseLinkRequest(value.link)
  if (!pages || title === undefined || link === null) return null
  return { id: id ?? null, title, pages, ...(link ? { link } : {}) }
}

export type NoteChangeInput =
  | { kind: 'page'; pageId: string; page: NotePage; revision: number }
  | { kind: 'pages'; pages: string[]; revision: number }
  | { kind: 'title'; title: string | null }
  /** The release before pages' body: a save of the note's first page. */
  | { kind: 'first-page'; page: NotePage; revision: number }
  | { kind: 'unlink' }

export function parseNoteChange(value: unknown): NoteChangeInput | null {
  if (!isObject(value)) return null
  if (exactly(value, ['link'])) return value.link === null ? { kind: 'unlink' } : null
  if (exactly(value, ['title'])) {
    const title = parseNoteTitle(value.title)
    return title === undefined ? null : { kind: 'title', title }
  }
  const { revision, pages, pageId } = value
  if (!isRevision(revision)) return null
  if (exactly(value, ['pages', 'revision'])) {
    return Array.isArray(pages) && arePageIds(pages) ? { kind: 'pages', pages, revision } : null
  }
  const page = parseNotePage(value.page)
  if (!page) return null
  if (exactly(value, ['pageId', 'page', 'revision'])) {
    return isPageId(pageId) ? { kind: 'page', pageId, page, revision } : null
  }
  return exactly(value, ['page', 'revision']) ? { kind: 'first-page', page, revision } : null
}

export function parsePageColorChoice(value: unknown): PageColorChoice | null {
  if (!isObject(value) || !exactly(value, ['color'])) return null
  return isOneOf(value.color, PAGE_COLOR_CHOICES) ? value.color : null
}

const notePath = (id: string) => `/account/notes/${encodeURIComponent(id)}`

/** Where a note's pages are read from, with a GET: every page, or the first alone with `?first`. */
export const notePagePath = (id: string) => `${notePath(id)}/page`

/** Where a note is deleted, with a POST and no body. */
export const noteDeletePath = (id: string) => `${notePath(id)}/delete`

/** Makes a note from its pages. */
export const NOTE_CREATE = endpoint<NoteCreateBody, NoteCreatedAnswer, NoteErrorAnswer>()({
  path: '/account/notes',
  parse: parseNoteCreate,
})

/** Saves one of a note's pages or its page list on the revision it was based on, or renames it. */
export const noteChange = (id: string) =>
  endpoint<NoteChangeBody, NoteSavedAnswer, NoteErrorAnswer>()({ path: notePath(id), parse: parseNoteChange })

/** Sets the page colour of every note of the account. It answers 204, with no body. */
export const NOTES_PAGE_COLOR = endpoint<{ color: PageColorChoice }, never, NoteErrorAnswer>()({
  path: '/account/notes/page-color',
  parse: parsePageColorChoice,
})
