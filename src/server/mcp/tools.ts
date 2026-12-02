import '@tanstack/react-start/server-only'
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { BookSearchHit } from '../../shared/content/book-search.ts'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { decodeCursor } from '../api/cursor.ts'
import { bookData, booksData } from '../api/v1/books.ts'
import { cardsData } from '../api/v1/cards.ts'
import { absolute } from '../api/v1/gate.ts'
import { highlightsData } from '../api/v1/highlights.ts'
import { notesData } from '../api/v1/notes.ts'
import { progressData } from '../api/v1/progress.ts'
import {
  type CardsQuery,
  type HighlightsQuery,
  parseCardsQuery,
  parseHighlightsQuery,
  timeOf,
} from '../api/v1/query.ts'
import { openBook } from '../books/book.ts'
import type { Db } from '../db.ts'
import { logError } from '../redact.ts'
import { listRemoved } from '../removed-books/store.ts'

/** The version of the tools this server offers, which an agent sees when it connects. */
export const MCP_SERVER_VERSION = '1.0.0'

export const NO_BOOK = 'No book with that id in this library.'
const NO_TEXT = 'That book is an audiobook, with no text to search.'
const FAILED = 'Folio couldn’t answer that just now. Try again in a moment.'

/** Who the tools act for: the signed-in reader, and the database to read. */
export interface McpReader {
  db: Db
  userId: number
}

const bookId = z
  .string()
  .refine(isBookSlug, 'Not a book id. Take one from list_books.')
  .describe('The book’s id, the `book` field from list_books.')
const cursor = z
  .string()
  .refine((value) => decodeCursor(value) !== null, 'Not a cursor this server made. Pass `next` from an earlier answer.')
  .describe('The `next` value from the previous answer, to read the page after it.')
const limit = z.int().min(1).max(200).describe('How many to answer, 1 to 200. 100 when left out.')

export const bookInput = z.strictObject({ book: bookId })

/** The longest search the reader's in-book search takes. */
const QUERY_MAX = 120

export const searchInput = z.strictObject({
  book: bookId,
  query: z
    .string()
    .min(1)
    .max(QUERY_MAX)
    .refine((value) => value.trim() !== '', 'Give a word or phrase to find.')
    .describe('The words to find, 1 to 120 characters. Each word matches the start of a word in the book.'),
})

export const highlightsInput = z.strictObject({
  book: bookId.optional().describe('Only this book’s highlights.'),
  updatedAfter: z
    .string()
    .refine((value) => timeOf(value) !== false, 'An ISO 8601 time with its offset, such as 2026-12-01T08:00:00Z.')
    .optional()
    .describe('Only highlights made or changed after this time, an ISO 8601 time with its offset.'),
  cursor: cursor.optional(),
  limit: limit.optional(),
})

export const cardsInput = z.strictObject({
  book: bookId.optional().describe('Only this book’s cards.'),
  due: z.boolean().optional().describe('Only the cards due for review now.'),
  cursor: cursor.optional(),
  limit: limit.optional(),
})

type HighlightsInput = z.infer<typeof highlightsInput>
type CardsInput = z.infer<typeof cardsInput>

/** A tool's input as the query string the public API reads, leaving out what wasn't given. */
function paramsOf(input: Record<string, string | number | boolean | undefined>): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) if (value !== undefined) params.set(key, String(value))
  return params
}

/**
 * The highlights query for a tool's input, read by the public API's own parser so the two can't differ. The schema
 * has already checked each value, so a refusal here is a bug, not bad input.
 */
export function highlightsQueryOf(input: HighlightsInput): HighlightsQuery {
  const query = parseHighlightsQuery(paramsOf(input))
  if (!query) throw new Error('highlights input the schema took but the API refused')
  return query
}

/** The cards query for a tool's input, read by the public API's own parser. */
export function cardsQueryOf(input: CardsInput): CardsQuery {
  const query = parseCardsQuery(paramsOf(input))
  if (!query) throw new Error('cards input the schema took but the API refused')
  return query
}

/** One place a search found, for an agent: the snippet as plain text, and a link it can open. */
export interface McpSearchHit {
  chapterTitle: string
  page: number
  snippet: string
  url: string
}

export function searchHitsOf(hits: readonly BookSearchHit[]): { hits: McpSearchHit[] } {
  return {
    hits: hits.map((hit) => ({
      chapterTitle: hit.chapterTitle,
      page: hit.page,
      snippet: hit.snippet.map((part) => part.text).join(''),
      url: absolute(hit.href),
    })),
  }
}

/** A tool's data, as JSON text for any client and as structured content for those that read it. */
export function jsonResult(data: object): CallToolResult & { structuredContent: object } {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { ...data } }
}

/** A refusal the agent reads and can recover from: a tool error, not a protocol error. */
export function toolError(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

/**
 * Runs a tool's work, answering a plain tool error when it throws. The SDK would put the error's own message in the
 * answer, and a database error's message is not for an agent to read.
 */
async function guarded(name: string, work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work()
  } catch (error) {
    logError(`mcp ${name}`, error)
    return toolError(FAILED)
  }
}

/** Whether the reader can open the book: one of their own that is ready, or a catalogue book. */
const canOpen = async ({ db, userId }: McpReader, book: string) => (await openBook(db, userId, book)) !== null

const READ_ONLY = { readOnlyHint: true } as const

/** A new server with every tool bound to one reader. Each request gets its own, so nothing is kept between calls. */
export function folioServer(reader: McpReader): McpServer {
  const { db, userId } = reader
  const server = new McpServer({ name: 'folio', version: MCP_SERVER_VERSION })

  server.registerTool(
    'list_books',
    {
      title: 'List books',
      description:
        'The reader’s books in Folio: their own books, audiobooks and saved articles, newest first, then the catalogue books they keep. Each has its id (`book`), title, author, kind, where the reader is, when they finished it, and how many highlights and cards it has.',
      annotations: READ_ONLY,
    },
    () =>
      guarded('list_books', async () =>
        jsonResult(await booksData(db, userId, new Set(await listRemoved(db, userId)))),
      ),
  )

  server.registerTool(
    'get_book',
    {
      title: 'Get a book',
      description:
        'One of the reader’s books, with its chapters in order (with links) and where the reader is in it. An audiobook has no chapters here.',
      inputSchema: bookInput,
      annotations: READ_ONLY,
    },
    ({ book }) =>
      guarded('get_book', async () => {
        const found = await bookData(db, userId, book)
        return found ? jsonResult(found) : toolError(NO_BOOK)
      }),
  )

  server.registerTool(
    'get_reading_progress',
    {
      title: 'Get reading progress',
      description:
        'Where the reader is in each book they have opened, most recent first: the chapter, the page label, a link to the page, and when and on which device they were there.',
      annotations: READ_ONLY,
    },
    () => guarded('get_reading_progress', async () => jsonResult(await progressData(db, userId))),
  )

  server.registerTool(
    'list_highlights',
    {
      title: 'List highlights',
      description:
        'The reader’s highlights, with their notes, colours and links to the page, oldest change first. Answers up to `limit` at a time; when `next` is not null, pass it as `cursor` for the next page.',
      inputSchema: highlightsInput,
      annotations: READ_ONLY,
    },
    (input) =>
      guarded('list_highlights', async () => {
        if (input.book !== undefined && !(await canOpen(reader, input.book))) return toolError(NO_BOOK)
        return jsonResult(await highlightsData(db, userId, highlightsQueryOf(input)))
      }),
  )

  server.registerTool(
    'list_cards',
    {
      title: 'List flashcards',
      description:
        'The reader’s flashcards, oldest first, each with its front, back, Leitner box, when it is due and a link to the page it came from. Answers up to `limit` at a time; when `next` is not null, pass it as `cursor` for the next page.',
      inputSchema: cardsInput,
      annotations: READ_ONLY,
    },
    (input) =>
      guarded('list_cards', async () => {
        if (input.book !== undefined && !(await canOpen(reader, input.book))) return toolError(NO_BOOK)
        return jsonResult(await cardsData(db, userId, cardsQueryOf(input)))
      }),
  )

  server.registerTool(
    'list_notes',
    {
      title: 'List notes',
      description:
        'The reader’s handwritten notes, newest change first: each one’s title, dates and a link to open it in Folio. The handwriting itself is not included.',
      annotations: READ_ONLY,
    },
    () => guarded('list_notes', async () => jsonResult(await notesData(db, userId))),
  )

  server.registerTool(
    'search_book',
    {
      title: 'Search a book',
      description:
        'Finds words in one of the reader’s books, as Folio’s in-book search does, and answers up to 40 places with the chapter, page, a snippet and a link. Hits come from anywhere in the book, including pages past the reader’s place, so a snippet can give away what happens later.',
      inputSchema: searchInput,
      annotations: READ_ONLY,
    },
    ({ book, query }) =>
      guarded('search_book', async () => {
        const opened = await openBook(db, userId, book)
        if (!opened) return toolError(NO_BOOK)
        if (opened.format !== 'text') return toolError(NO_TEXT)
        return jsonResult(searchHitsOf(await opened.search(query)))
      }),
  )

  return server
}
