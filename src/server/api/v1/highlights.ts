import '@tanstack/react-start/server-only'
import type { ApiHighlight, ApiPage, ApiRefusal } from '../../../shared/api/v1.ts'
import { isBookSlug } from '../../../shared/content/book-slug.ts'
import { isHighlightColor } from '../../../shared/highlights/colors.ts'
import { MAX_CONTEXT } from '../../../shared/highlights/find-passage.ts'
import { highlightFields } from '../../../shared/highlights/json.ts'
import { MAX_PASSAGE } from '../../../shared/highlights/limits.ts'
import { DEFAULT_STYLE, isHighlightStyle } from '../../../shared/highlights/styles.ts'
import { parseTags } from '../../../shared/highlights/tags.ts'
import { codePointCount } from '../../../shared/lib/code-point-count.ts'
import { isObject, isString, only } from '../../../shared/lib/json-shape.ts'
import { isUuid } from '../../../shared/uuid.ts'
import type { OpenedPages } from '../../books/opened.ts'
import { refFor } from '../../books/ref.ts'
import { getConfig } from '../../config.ts'
import type { Db, Pool } from '../../db.ts'
import { type BookUpdateInput, parseBookUpdate, parseNote } from '../../highlights/change.ts'
import { type FeedHighlight, feedHighlight, highlightsFeed } from '../../highlights/feed.ts'
import { changeHighlight, type PassageInput, removeHighlight, saveHighlight } from '../../highlights/write.ts'
import { encodeCursor } from '../cursor.ts'
import { apiRead, apiWrite, fail, reply } from './gate.ts'
import { type HighlightsQuery, parseHighlightsQuery } from './query.ts'

/** The most a highlight's body may be: its passage, the words either side and its note, in any script. */
export const MAX_HIGHLIGHT_BYTES = 64 * 1024

const NOT_FOUND: ApiRefusal = { error: 'not_found' }

function toApiHighlight({ book, bookTitle, view }: FeedHighlight): ApiHighlight {
  const { id, ...fields } = highlightFields(view, getConfig().appOrigin)
  return { id, book, bookTitle, ...fields }
}

/**
 * One of the reader's highlights as the list answers it, or null when they have no such one: for webhooks. `books` holds
 * the books opened already, so a run of highlights in one book reads it once.
 */
export async function highlightData(
  db: Db,
  userId: number,
  id: string,
  books?: Map<string, OpenedPages>,
): Promise<ApiHighlight | null> {
  const highlight = await feedHighlight(db, userId, id, books)
  return highlight && toApiHighlight(highlight)
}

/** A page of the reader's highlights, oldest change first, with the cursor for the next. */
export async function highlightsData(db: Db, userId: number, query: HighlightsQuery): Promise<ApiPage<ApiHighlight>> {
  const feed = await highlightsFeed(db, userId, {
    book: query.book === null ? null : refFor(query.book),
    after: query.updatedAfter,
    cursor: query.cursor,
    limit: query.limit,
  })
  return {
    items: feed.items.map(toApiHighlight),
    next: feed.next && encodeCursor(feed.next),
  }
}

export const handleHighlights = (request: Request) =>
  apiRead(request, 'api highlights', async ({ session, db, url }) => {
    const query = parseHighlightsQuery(url.searchParams)
    return query ? highlightsData(db, session.userId, query) : fail(400, 'invalid')
  })

export const handleHighlight = (request: Request, id: string) =>
  apiRead(
    request,
    'api highlight',
    async ({ session, db }) => (await highlightData(db, session.userId, id)) ?? fail(404, 'not_found'),
  )

const CREATE_FIELDS = ['book', 'text', 'before', 'after', 'color', 'style', 'note', 'tags', 'id'] as const

/** Words of a book, at most `max` characters. */
const isWords = (value: unknown, max: number): value is string =>
  isString(value) && value.isWellFormed() && codePointCount(value) <= max

const isContext = (value: unknown): value is string | undefined => value === undefined || isWords(value, MAX_CONTEXT)

/** Reads the body of a highlight to make: yellow and filled unless it says otherwise. */
export function parseHighlightCreate(value: unknown): PassageInput | null {
  if (!isObject(value) || !only(value, CREATE_FIELDS)) return null
  const { book, text, before, after, color = 'yellow', style = DEFAULT_STYLE, id } = value
  if (!isBookSlug(book) || !isWords(text, MAX_PASSAGE) || !text.trim()) return null
  if (!isContext(before) || !isContext(after)) return null
  if (!isHighlightColor(color) || !isHighlightStyle(style)) return null
  if (id !== undefined && !(isString(id) && isUuid(id))) return null
  const note = parseNote(value.note)
  const tags = parseTags(value.tags ?? [])
  if (note === undefined || tags === null) return null
  return { book, text, before, after, color, style, note, tags, id }
}

export const handleHighlightCreate = (request: Request) =>
  apiWrite(
    request,
    { log: 'api highlight create', body: MAX_HIGHLIGHT_BYTES, parse: parseHighlightCreate },
    async ({ session, db, input }) => {
      const saved = await saveHighlight(db, session.userId, input)
      if ('error' in saved) return saved
      return reply(saved.created ? 201 : 200, (await highlightData(db, session.userId, saved.id)) ?? NOT_FOUND)
    },
  )

/** A change to a highlight's colour, style, note or tags. */
type HighlightEdit = Omit<Extract<BookUpdateInput, { intent: 'update' }>, 'intent'>

/** Reads a change as the app reads it, but for the `intent` the app's one address needs and PATCH doesn't. */
export function parseHighlightChange(value: unknown): HighlightEdit | null {
  if (!isObject(value) || 'intent' in value) return null
  const change = parseBookUpdate({ ...value, intent: 'update' })
  if (change?.intent !== 'update') return null
  const { intent: _, ...edit } = change
  return edit
}

/** Changes one of the reader's highlights and answers it as the list does, or `not_found` when they have no such one. */
export async function editHighlight(
  db: Pool,
  userId: number,
  id: string,
  edit: HighlightEdit,
): Promise<ApiHighlight | ApiRefusal> {
  return ((await changeHighlight(db, userId, id, edit)) && (await highlightData(db, userId, id))) ?? NOT_FOUND
}

export const handleHighlightChange = (request: Request, id: string) =>
  apiWrite(
    request,
    { log: 'api highlight change', body: MAX_HIGHLIGHT_BYTES, parse: parseHighlightChange },
    async ({ session, db, input }) => editHighlight(db, session.userId, id, input),
  )

export const handleHighlightDelete = (request: Request, id: string) =>
  apiWrite(request, { log: 'api highlight delete', body: 'none' }, async ({ session, db }) =>
    (await removeHighlight(db, session.userId, id)) ? { deleted: true } : NOT_FOUND,
  )
