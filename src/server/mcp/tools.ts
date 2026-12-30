import '@tanstack/react-start/server-only'
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { BookSearchHit } from '../../shared/content/book-search.ts'
import { AI_PROVIDERS, type AiProvider, providerName } from '../../shared/lib/ai-models.ts'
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
import { shelvesData } from '../api/v1/shelves.ts'
import { type AgentAnswer, type AgentRefusal, askForAgent } from '../ask/collect.ts'
import { QUESTION_MAX } from '../ask/input.ts'
import { openBook } from '../books/book.ts'
import { ASK_LIMIT } from '../rate-limit.ts'
import { SEARCH_KINDS, searchReaderLibrary, snippetText } from './search.ts'
import { bookId, guarded, jsonResult, type McpReader, NO_BOOK, READ_ONLY, retryTime, toolError } from './tool.ts'
import { registerWriteTools } from './write-tools.ts'

/** The version of the tools this server offers, which an agent sees when it connects. */
export const MCP_SERVER_VERSION = '1.1.0'

const NO_TEXT = 'That book is an audiobook, with no text to search.'
const NO_TEXT_TO_ASK = 'That book is an audiobook, with no text to ask about.'

const cursor = z
  .string()
  .refine((value) => decodeCursor(value) !== null, 'Not a cursor this server made. Pass `next` from an earlier answer.')
  .describe('The `next` value from the previous answer, to read the page after it.')
const limit = z.int().min(1).max(200).describe('How many to answer, 1 to 200. 100 when left out.')

export const bookInput = z.strictObject({ book: bookId })

/** The longest search the reader's in-book search takes. */
const QUERY_MAX = 120

const searchWords = z
  .string()
  .min(1)
  .max(QUERY_MAX)
  .refine((value) => value.trim() !== '', 'Give a word or phrase to find.')

export const searchInput = z.strictObject({
  book: bookId,
  query: searchWords.describe(
    'The words to find, 1 to 120 characters. Each word matches the start of a word in the book.',
  ),
})

const SEARCH_LIMIT = 10

export const searchLibraryInput = z.strictObject({
  query: searchWords.describe('The words to find, 1 to 120 characters. What is found holds every one of them.'),
  kinds: z
    .array(z.enum(SEARCH_KINDS))
    .min(1)
    .optional()
    .describe('What to look in: any of text, highlights, cards and notes. All of them when left out.'),
  limit: z
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe(`How many of each kind to answer, 1 to 20. ${SEARCH_LIMIT} when left out.`),
})

export const askInput = z.strictObject({
  book: bookId,
  question: z
    .string()
    .min(1)
    .max(QUESTION_MAX)
    .refine((value) => value.trim() !== '', 'Ask a question.')
    .describe('The question about the book, 1 to 2,000 characters.'),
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
      snippet: snippetText(hit.snippet),
      url: absolute(hit.href),
    })),
  }
}

const BILLING: Record<AiProvider, string> = {
  anthropic: 'Check your plan or credits in the Claude Console.',
  openai: 'Check your billing and credits on the OpenAI platform.',
  gemini: 'Check your billing in Google AI Studio.',
  compatible: 'Check your account with the provider of your endpoint.',
}
const TRY_AGAIN = 'Couldn’t get an answer. Try again.'
const TOO_LONG: Record<AiProvider, string> = {
  anthropic: 'This book is too long for Ask for now.',
  openai: 'This book is too long for Ask on OpenAI for now.',
  gemini: 'This book is too long for Ask on Gemini for now.',
  compatible:
    'That’s more than your endpoint’s model can read at once. Raise its context size on the API keys page in Folio, or ask about less.',
}

/** What a refused question means and what to do, as the reader's Ask panel says it. */
function refusalText(answer: Extract<AgentAnswer, { ok: false }>): string {
  const provider = answer.provider ?? 'anthropic'
  const texts: Record<AgentRefusal, string> = {
    not_found: NO_BOOK,
    no_place: 'Open this book in Folio first. Ask only reads up to your place.',
    no_key:
      provider === 'compatible'
        ? 'Save your own endpoint in Folio under API keys first.'
        : 'Save an Anthropic, OpenAI or Gemini key in Folio under API keys first.',
    limit: `You’ve asked ${ASK_LIMIT.max} questions this hour.${answer.retryAt ? ` Try again after ${retryTime(answer.retryAt)}.` : ''}`,
    too_long: TOO_LONG[provider],
    key_rejected: `${providerName(provider)} rejected your API key. Update it on the API keys page in Folio.`,
    billing: `${providerName(provider)} couldn’t bill your account. ${BILLING[provider]}`,
    busy: `${providerName(provider)} is busy. Try again in a moment.`,
    refusal: `${AI_PROVIDERS[provider].family} couldn’t answer that question.`,
    unreachable: 'Folio couldn’t reach your endpoint. Check that it’s running and that the Folio server can reach it.',
    failed: TRY_AGAIN,
    invalid: 'Ask the question in words, in 2,000 characters at most.',
    no_prompt: TRY_AGAIN,
    too_little: TRY_AGAIN,
  }
  return texts[answer.refusal]
}

/** An answer as the agent reads it: the text, then each cited page as a `label: url` line; or what to do instead. */
export function askResult(answer: AgentAnswer): CallToolResult {
  if (!answer.ok) return toolError(refusalText(answer))
  const cited = answer.citations.map((citation) => `${citation.label}: ${citation.url}`)
  const text = cited.length ? `${answer.text}\n\nCited pages:\n${cited.join('\n')}` : answer.text
  return { content: [{ type: 'text', text }], structuredContent: { text: answer.text, citations: answer.citations } }
}

/** Whether the reader can open the book: one of their own that is ready, or a catalogue book. */
const canOpen = async ({ db, userId }: McpReader, book: string) => (await openBook(db, userId, book)) !== null

/** Registers the read-only library, progress, annotation and shelf listing tools. */
function registerBrowseTools(server: McpServer, reader: McpReader): void {
  const { db, userId } = reader

  server.registerTool(
    'list_books',
    {
      title: 'List books',
      description:
        'The reader’s books in Folio: their own books, audiobooks and saved articles, newest first, then the catalogue books they keep. Each has its id (`book`), title, author, kind, where the reader is, when they finished it, and how many highlights and cards it has.',
      annotations: READ_ONLY,
    },
    () => guarded('list_books', async () => jsonResult(await booksData(db, userId))),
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
        'The reader’s highlights, with their notes, colours, styles and links to the page, oldest change first. Answers up to `limit` at a time; when `next` is not null, pass it as `cursor` for the next page.',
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
        'The reader’s flashcards, oldest first, each with its front, back, when it is due and a link to the page it came from. Answers up to `limit` at a time; when `next` is not null, pass it as `cursor` for the next page.',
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
    'list_shelves',
    {
      title: 'List shelves',
      description:
        'The reader’s shelves by name, each with its id and the ids of its books. A manual shelf holds the books put on it; a smart shelf shows the books its rules pick now, so none can be put on it by hand.',
      annotations: READ_ONLY,
    },
    () => guarded('list_shelves', async () => jsonResult(await shelvesData(db, userId))),
  )
}

/** Registers library search, in-book search and Ask tools. */
function registerSearchAndAskTools(server: McpServer, reader: McpReader): void {
  const { db, userId, tokenId, appId, ip } = reader

  server.registerTool(
    'search_library',
    {
      title: 'Search the library',
      description:
        'Finds words across the reader’s whole library: the text of their own books and saved articles, their highlights, their flashcards, and their handwritten notes by title and by the handwriting Folio has read. Each hit has a link. At most three pages of one book are answered: search_book finds the rest. The text of catalogue books is not covered: use search_book for one of those. Hits in the text can be past the reader’s place, so a snippet can give away what happens later. `textTimedOut` means the text took too long to search: try fewer or longer words.',
      inputSchema: searchLibraryInput,
      annotations: READ_ONLY,
    },
    ({ query, kinds = SEARCH_KINDS, limit: most = SEARCH_LIMIT }) =>
      guarded('search_library', async () =>
        jsonResult(await searchReaderLibrary(db, userId, { query, kinds, limit: most })),
      ),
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

  server.registerTool(
    'ask_book',
    {
      title: 'Ask about a book',
      description: `Asks a question about one of the reader’s books, as Folio’s Ask does, and answers with the pages it cites. It reads the book only up to the reader’s saved place in Folio, never past it, so the answer gives nothing away; the reader has to have opened the book in Folio. Each call uses the reader’s own AI key (Anthropic, OpenAI or Gemini, for the model they chose) and counts against their ${ASK_LIMIT.max} questions an hour.`,
      inputSchema: askInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ book, question }, ctx) =>
      guarded('ask_book', async () => {
        const opened = await openBook(db, userId, book)
        if (opened?.format === 'audio') return toolError(NO_TEXT_TO_ASK)
        return askResult(
          await askForAgent(db, userId, {
            slug: book,
            question,
            signal: ctx.mcpReq.signal,
            ip,
            tokenId,
            appId,
            fetch: reader.fetch,
          }),
        )
      }),
  )
}

/**
 * A new server with the tools bound to one reader: the read tools, and the write tools only for a caller that may
 * write, so an agent that may not never sees them. Each request gets its own, so nothing is kept between calls.
 */
export function folioServer(reader: McpReader): McpServer {
  /**
   * The tools never change while a server runs, so it says so: the SDK otherwise offers tool-list notifications, and
   * a 2026-07-28 `subscriptions/listen` for them would hold its stream open with nothing ever to send.
   */
  const server = new McpServer(
    { name: 'folio', version: MCP_SERVER_VERSION },
    { capabilities: { tools: { listChanged: false } } },
  )

  registerBrowseTools(server, reader)
  registerSearchAndAskTools(server, reader)
  if (reader.scope === 'write') registerWriteTools(server, reader)
  return server
}
