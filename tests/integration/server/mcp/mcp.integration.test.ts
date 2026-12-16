import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, vi } from 'vitest'
import { handleBook, handleBooks } from '~/server/api/v1/books'
import { handleCards } from '~/server/api/v1/cards'
import { handleHighlights } from '~/server/api/v1/highlights'
import { handleNotes } from '~/server/api/v1/notes'
import { handleProgress } from '~/server/api/v1/progress'
import { handleApiShelves } from '~/server/api/v1/shelves'
import { saveKey } from '~/server/api-keys'
import type { WebFetchOptions } from '~/server/articles/web-fetch'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { indexMissing } from '~/server/library-search/index'
import { handleMcp } from '~/server/mcp/handler'
import { NO_BOOK } from '~/server/mcp/tool'
import { savePageText, storedPage } from '~/server/notes/page-texts'
import { createNote } from '~/server/notes/store'
import { API_READ_LIMIT, API_WRITE_LIMIT } from '~/server/rate-limit'
import { saveBatch } from '~/server/sync/store'
import { apiArticleSavedSchema } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { anthropicKey, anthropicStub } from '../../../stubs/anthropic-stub'
import { apiReader, get, origin, read } from '../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { connectedApp } from '../../../support/server/oauth'
import { fillPace } from '../../../support/server/pace'
import { queuedEvents, webhookFor } from '../../../support/server/webhooks'

afterAll(async () => {
  await new Promise<void>((resolve) => site.close(() => resolve()))
  await closeDb()
})

const MCP_URL = `${origin}/api/mcp`
/** What every 401 tells an app that can sign its reader in. */
const WHERE_TO_SIGN_IN = `resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="read write"`
const LIST_TOOLS = [
  'list_books',
  'get_book',
  'get_reading_progress',
  'list_highlights',
  'list_cards',
  'list_notes',
  'search_library',
  'search_book',
  'list_shelves',
  'ask_book',
]
const WRITE_TOOLS = ['save_highlight', 'update_highlight', 'save_article', 'create_shelf', 'set_shelf_book']

/** Anthropic's stub, standing in for the provider ask_book calls. */
const providerFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  anthropicStub(new Request(input, init))) as typeof fetch

/** Every site is the test's own server, but for one that answers from inside a private network. */
const WEB: WebFetchOptions = {
  resolve: async (host) => [{ address: host === 'intranet.example' ? '10.0.0.5' : '93.184.216.34', family: 4 }],
  connect: () => ({ address: '127.0.0.1', family: 4, port: (site.address() as AddressInfo).port }),
}

const PROSE = '<p>Words of the quiet article, kept for later. </p>'.repeat(30)
const site = createServer((req, res) => {
  if (req.url !== '/article') return void res.writeHead(404).end()
  res
    .writeHead(200, { 'content-type': 'text/html' })
    .end(`<!doctype html><title>A long read</title><article><h1>A long read</h1>${PROSE}</article>`)
})

beforeAll(async () => {
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
})

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
}

/** A JSON-RPC message posted as a client would, with whatever headers the test gives. */
function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return handleMcp(
    new Request(MCP_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { fetch: providerFetch, web: WEB },
  )
}

/** The JSON-RPC message in an answer, sent as JSON or as the data of a server-sent event. */
function messageOf(body: string): { result?: unknown; error?: unknown } {
  const events = body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice('data: '.length))
  return JSON.parse(events.at(-1) ?? body) as { result?: unknown; error?: unknown }
}

interface McpTool {
  name: string
  description?: string
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
}

/** What the tests ask of an MCP client: the server's name, its tools, and a tool call. */
interface Client {
  serverName: string
  listTools: () => Promise<{ tools: McpTool[] }>
  callTool: (call: { name: string; arguments: Record<string, unknown> }) => Promise<unknown>
}

/**
 * A client as Claude Code connects: the 2025-06-18 handshake with the reader's token, then each request posted to
 * the handler on its own, as JSON-RPC. The SDK's own client isn't used, as it brings cross-spawn for its stdio
 * transport.
 */
async function connect(token: string): Promise<Client> {
  const authorization = `Bearer ${token}`
  let id = 1
  const send = async (method: string, params: Record<string, unknown>) => {
    id += 1
    const response = await post({ jsonrpc: '2.0', id, method, params }, { authorization })
    expect(response.status, method).toBe(200)
    const message = messageOf(await response.text())
    expect(message.error, method).toBeUndefined()
    return message.result
  }
  const initialized = (await send('initialize', INITIALIZE.params)) as { serverInfo: { name: string } }
  const ack = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization })
  expect(ack.status).toBe(202)
  return {
    serverName: initialized.serverInfo.name,
    listTools: async () => (await send('tools/list', {})) as { tools: McpTool[] },
    callTool: (call) => send('tools/call', call),
  }
}

interface ToolAnswer {
  isError?: boolean
  content: { type: string; text?: string }[]
  structuredContent?: Record<string, unknown>
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
  return (await client.callTool({ name, arguments: args })) as ToolAnswer
}

/** The tool's structured content, after checking it answered and its text is the same data as JSON. */
async function data(client: Client, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const answer = await call(client, name, args)
  expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy()
  expect(JSON.parse(answer.content[0]?.text ?? '')).toEqual(answer.structuredContent)
  return answer.structuredContent
}

/** Saves the reader's place in Pride and Prejudice, as a device's sync does. */
async function placeAt(userId: number, chapter: string, page: number, device = 'Phone') {
  await saveBatch(getDb(), userId, device, {
    reading: [{ ref: refFor('pride-and-prejudice'), chapter, page, at: Date.now() }],
    listening: [],
    settings: null,
  })
}

/** A note of the reader's with `title`, and `text` read from its handwriting; its id. */
async function noteReading(userId: number, title: string | null, text: string): Promise<string> {
  const pageId = crypto.randomUUID()
  const made = await createNote(getDb(), userId, {
    id: null,
    title,
    pages: [{ id: pageId, page: { version: 1, strokes: [] } }],
  })
  if (typeof made === 'string' || !('id' in made)) throw new Error('not a new note')
  const stored = await storedPage(getDb(), userId, made.id, pageId)
  await savePageText(getDb(), userId, made.id, pageId, { text, model: 'a model', pageMd5: stored?.md5 ?? '' })
  return made.id
}

/** A reader's library with the word "whale" in an article, a highlight, a card and a note's handwriting. */
async function whales(userId: number) {
  const article = await readyEbook(raw, userId, {
    title: 'On whales',
    articleUrl: 'https://example.com/whales',
    pages: [['<p>The whale is the largest of them.</p>']],
  })
  await indexMissing(getDb())
  const [highlight] = await raw<{ id: string }[]>`
    insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 11, 'A whale here', '', '', 'yellow') returning id`
  const [card] = await raw<{ id: string }[]>`
    insert into flashcards (user_id, book_slug, chapter, page, front, back, origin, due_at)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 'What swallowed Jonah?', 'A whale', 'flashcards', now())
    returning id`
  const note = await noteReading(userId, 'Margins', 'Why does the whale matter?')
  return { article: privateBookSlug(article), highlight: highlight?.id, card: card?.id, note }
}

/** What the public API answers the same reader for the same read. */
async function api(response: Promise<Response>): Promise<unknown> {
  const [status, body] = await read(await response)
  expect(status).toBe(200)
  return body
}

describe('the MCP server at /api/mcp', () => {
  it('connects with a read token and lists the read-only tools', async () => {
    const { token } = await apiReader('read')
    const client = await connect(token)
    expect(client.serverName).toBe('folio')
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([...LIST_TOOLS].sort())
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true)
      expect(tool.annotations?.openWorldHint, tool.name).toBe(tool.name === 'ask_book' ? true : undefined)
      expect(tool.description?.length, tool.name).toBeGreaterThan(40)
    }
  })

  it('offers a write token the write tools too, each with every hint', async () => {
    const { token } = await apiReader('write')
    const client = await connect(token)
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([...LIST_TOOLS, ...WRITE_TOOLS].sort())
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]))
    const hint = (destructiveHint: boolean, idempotentHint: boolean, openWorldHint = false) => ({
      readOnlyHint: false,
      destructiveHint,
      idempotentHint,
      openWorldHint,
    })
    expect(hints).toMatchObject({
      save_highlight: hint(false, true),
      update_highlight: hint(true, true),
      save_article: hint(false, true, true),
      create_shelf: hint(false, false),
      set_shelf_book: hint(true, true),
    })
  })

  it('knows no write tool for a read token', async () => {
    const { user, token } = await apiReader('read')
    for (const name of WRITE_TOOLS) {
      const response = await post(
        { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: { name: 'Sea' } } },
        { authorization: `Bearer ${token}` },
      )
      expect(messageOf(await response.text()).error, name).toMatchObject({ message: `Tool ${name} not found` })
    }
    expect(await raw`select id from shelves where user_id = ${user.id}`).toHaveLength(0)
  })

  it('list_books answers the reader’s books as /api/v1/books does, and none of another reader’s', async () => {
    const { user, token } = await apiReader()
    const mine = await readyEbook(raw, user.id, { title: 'Mine' })
    const other = await apiReader()
    const theirs = await readyEbook(raw, other.user.id, { title: 'Theirs' })
    const client = await connect(token)
    const books = (await data(client, 'list_books')) as { items: { book: string }[] }
    expect(books).toEqual(await api(handleBooks(get('/api/v1/books', { bearer: token }))))
    expect(books.items.map((item) => item.book)).toContain(privateBookSlug(mine))
    expect(books.items.map((item) => item.book)).not.toContain(privateBookSlug(theirs))
  })

  it('get_book answers one book with its chapters as /api/v1/books/<book> does', async () => {
    const { user, token } = await apiReader()
    const mine = privateBookSlug(await readyEbook(raw, user.id, { title: 'Mine' }))
    const client = await connect(token)
    expect(await data(client, 'get_book', { book: mine })).toEqual(
      await api(handleBook(get(`/api/v1/books/${mine}`, { bearer: token }), mine)),
    )
    expect(await data(client, 'get_book', { book: 'pride-and-prejudice' })).toMatchObject({
      title: 'Pride and Prejudice',
      chapters: expect.arrayContaining([{ title: 'Chapter 1', url: `${origin}/read/pride-and-prejudice/chapter-1` }]),
    })
  })

  it('answers a tool error, not a crash, for another reader’s book, a missing one and one that is no id', async () => {
    const { token } = await apiReader()
    const other = await apiReader()
    const theirs = privateBookSlug(await readyEbook(raw, other.user.id, { title: 'Theirs' }))
    const client = await connect(token)
    const noBook = { isError: true, content: [{ type: 'text', text: NO_BOOK }] }
    expect(await call(client, 'get_book', { book: theirs })).toEqual(noBook)
    expect(await call(client, 'get_book', { book: 'no-such-book' })).toEqual(noBook)
    expect(await call(client, 'list_highlights', { book: theirs })).toEqual(noBook)
    expect(await call(client, 'list_cards', { book: theirs })).toEqual(noBook)
    const bad = await call(client, 'get_book', { book: 'Not A Book' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]?.text).toContain('Not a book id')
  })

  it('get_reading_progress answers where the reader is, as /api/v1/progress does', async () => {
    const { user, token } = await apiReader()
    await placeAt(user.id, 'chapter-3', 2, 'Laptop')
    const client = await connect(token)
    const progress = await data(client, 'get_reading_progress')
    expect(progress).toEqual(await api(handleProgress(get('/api/v1/progress', { bearer: token }))))
    expect(progress).toMatchObject({ items: [{ book: 'pride-and-prejudice', label: 'Ch. 3 · p. 2' }] })
  })

  it('list_highlights pages one book’s highlights as /api/v1/highlights does, and leaves out another reader’s', async () => {
    const { user, token } = await apiReader()
    const other = await apiReader()
    for (const [userId, book] of [
      [user.id, 'pride-and-prejudice'],
      [user.id, 'pride-and-prejudice'],
      [user.id, 'the-prophet'],
      [other.user.id, 'pride-and-prejudice'],
    ] as const)
      await raw`
        insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
        values (${userId}, ${book}, 'chapter-1', 1, 0, 4, 'Text', '', '', 'yellow')`
    const client = await connect(token)
    const first = (await data(client, 'list_highlights', { book: 'pride-and-prejudice', limit: 1 })) as {
      items: { book: string }[]
      next: string | null
    }
    expect(first).toEqual(
      await api(handleHighlights(get('/api/v1/highlights?book=pride-and-prejudice&limit=1', { bearer: token }))),
    )
    expect(first.items).toHaveLength(1)
    expect(first.items[0]).toMatchObject({ color: 'yellow', style: 'fill' })
    const second = (await data(client, 'list_highlights', {
      book: 'pride-and-prejudice',
      limit: 1,
      cursor: first.next,
    })) as { items: unknown[]; next: string | null }
    expect(second.items).toHaveLength(1)
    expect(second.next).toBeNull()
    expect(((await data(client, 'list_highlights')) as { items: unknown[] }).items).toHaveLength(3)
    expect(
      await data(client, 'list_highlights', { updatedAfter: new Date(Date.now() + 60_000).toISOString() }),
    ).toEqual({ items: [], next: null })
  })

  it('list_cards answers the reader’s cards, or only those due, as /api/v1/cards does', async () => {
    const { user, token } = await apiReader()
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin, due_at)
      values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'Due', 'Now', 'flashcards', now() - interval '1 day'),
        (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'Later', 'Soon', 'flashcards', now() + interval '3 days')`
    const client = await connect(token)
    expect(await data(client, 'list_cards')).toEqual(await api(handleCards(get('/api/v1/cards', { bearer: token }))))
    const due = (await data(client, 'list_cards', { due: true })) as { items: { front: string }[] }
    expect(due.items.map((card) => card.front)).toEqual(['Due'])
  })

  it('list_notes answers titles, dates and links, with no handwriting', async () => {
    const { user, token } = await apiReader()
    await raw`
      insert into notes (user_id, title, page)
      values (${user.id}, 'Margins', ${raw.json({ version: 1, strokes: [] } as never)})`
    const client = await connect(token)
    const notes = (await data(client, 'list_notes')) as { items: Record<string, unknown>[] }
    expect(notes).toEqual(await api(handleNotes(get('/api/v1/notes', { bearer: token }))))
    expect(notes.items).toHaveLength(1)
    expect(notes.items[0]?.title).toBe('Margins')
    expect(notes.items[0]).not.toHaveProperty('pages')
    expect(JSON.stringify(notes)).not.toContain('strokes')
  })

  it('search_library finds a word in the reader’s text, highlights, cards and notes, each with its link', async () => {
    const { user, token } = await apiReader()
    const found = await whales(user.id)
    await whales((await apiReader()).user.id)
    const client = await connect(token)
    expect(await data(client, 'search_library', { query: 'whale' })).toEqual({
      text: [
        {
          book: found.article,
          bookTitle: 'On whales',
          kind: 'article',
          chapterTitle: 'Chapter one',
          page: 1,
          snippet: 'The whale is the largest of them.',
          url: `${origin}/read/${found.article}/one`,
        },
      ],
      highlights: [
        expect.objectContaining({
          id: found.highlight,
          book: 'pride-and-prejudice',
          bookTitle: 'Pride and Prejudice',
          text: 'A whale here',
        }),
      ],
      cards: [
        expect.objectContaining({
          id: found.card,
          back: 'A whale',
          url: expect.stringMatching(`^${origin}/read/pride-and-prejudice/chapter-1`),
        }),
      ],
      notes: [
        expect.objectContaining({
          id: found.note,
          title: 'Margins',
          snippet: 'Why does the whale matter?',
          url: `${origin}/account/notes/${found.note}`,
        }),
      ],
    })
    const { tools } = await client.listTools()
    const description = tools.find((tool) => tool.name === 'search_library')?.description
    expect(description).toMatch(/not.*catalogue/i)
    expect(description).toMatch(/past.*place/i)
  })

  it('search_library looks only in the kinds asked for, and answers at most the limit of each', async () => {
    const { user, token } = await apiReader()
    await whales(user.id)
    await raw`
      insert into flashcards (user_id, book_slug, front, back, origin, due_at, created_at)
      values (${user.id}, 'the-prophet', 'Newest whale', 'Back', 'flashcards', now(), now() + interval '1 minute')`
    await noteReading(user.id, 'Whale watching', '')
    const client = await connect(token)
    const some = await data(client, 'search_library', { query: 'WHÂLE', kinds: ['cards', 'notes'], limit: 1 })
    expect(some).toEqual({
      cards: [expect.objectContaining({ front: 'Newest whale', url: null })],
      notes: [expect.objectContaining({ title: 'Whale watching', snippet: null })],
    })
    expect(await data(client, 'search_library', { query: 'kraken' })).toEqual({
      text: [],
      highlights: [],
      cards: [],
      notes: [],
    })
  })

  it('search_library says when searching the text ran out of time, and answers the rest', async () => {
    const { user, token } = await apiReader()
    await whales(user.id)
    const client = await connect(token)
    const holder = await raw.reserve()
    try {
      await holder`begin`
      await holder`lock table user_book_pages in access exclusive mode`
      expect(await data(client, 'search_library', { query: 'whale', kinds: ['text', 'highlights'] })).toEqual({
        text: [],
        textTimedOut: true,
        highlights: [expect.objectContaining({ text: 'A whale here' })],
      })
    } finally {
      await holder`rollback`
      holder.release()
    }
  })

  it('search_book finds a word anywhere in a catalogue book, up to 40 hits, each with text and an absolute link', async () => {
    const { token } = await apiReader()
    const client = await connect(token)
    const { hits } = (await data(client, 'search_book', { book: 'pride-and-prejudice', query: 'Netherfield' })) as {
      hits: { chapterTitle: string; page: number; snippet: string; url: string }[]
    }
    expect(hits).toHaveLength(40)
    expect(hits[0]).toEqual({
      chapterTitle: 'Chapter 1',
      page: expect.any(Number),
      snippet: expect.stringContaining('Netherfield'),
      url: expect.stringMatching(new RegExp(`^${origin}/read/pride-and-prejudice/chapter-1`)),
    })
  })

  it('search_book searches the reader’s own book, and says the hits can be past their place', async () => {
    const { user, token } = await apiReader()
    const mine = privateBookSlug(await readyEbook(raw, user.id, { title: 'Mine' }))
    const client = await connect(token)
    expect(await data(client, 'search_book', { book: mine, query: 'once' })).toEqual({
      hits: [{ chapterTitle: 'Chapter one', page: 1, snippet: 'Once.', url: `${origin}/read/${mine}/one` }],
    })
    expect(await data(client, 'search_book', { book: mine, query: 'nowhere' })).toEqual({ hits: [] })
    const { tools } = await client.listTools()
    expect(tools.find((tool) => tool.name === 'search_book')?.description).toMatch(/past.*place/i)
  })

  it('search_book answers a tool error for an audiobook, and for a book that isn’t the reader’s', async () => {
    const { user, token } = await apiReader()
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const other = await apiReader()
    const theirs = privateBookSlug(await readyEbook(raw, other.user.id, { title: 'Theirs' }))
    const client = await connect(token)
    expect(await call(client, 'search_book', { book: audio, query: 'once' })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'That book is an audiobook, with no text to search.' }],
    })
    expect(await call(client, 'search_book', { book: theirs, query: 'once' })).toEqual({
      isError: true,
      content: [{ type: 'text', text: NO_BOOK }],
    })
  })

  it('ask_book answers from the book up to the reader’s saved place on their key, citing pages with absolute links', async () => {
    const { user, token } = await apiReader()
    await saveKey(getDb(), user.id, 'anthropic', anthropicKey())
    await placeAt(user.id, 'chapter-3', 2)
    const client = await connect(token)
    const answer = await call(client, 'ask_book', { book: 'pride-and-prejudice', question: 'Why is Darcy proud?' })
    expect(answer.isError).toBeFalsy()
    expect(answer.content[0]?.text).toMatch(/^I can see \d+ pages of the book\. Your page says so\./)
    expect(answer.content[0]?.text).toContain(
      `\n\nCited pages:\nCh. 3 · p. 2: ${origin}/read/pride-and-prejudice/chapter-3/2`,
    )
    const [audit] = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.asked' and user_id = ${user.id}`
    const [tokenRow] = await raw<{ id: string }[]>`select id from access_tokens where user_id = ${user.id}`
    expect(audit?.detail).toMatchObject({ via: 'mcp', tokenId: tokenRow?.id, wholeBook: false, stop: 'end_turn' })
    const { tools } = await client.listTools()
    expect(tools.find((tool) => tool.name === 'ask_book')?.annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: true,
    })
  })

  it('ask_book says what to do with no saved place or no key, and answers an audiobook as having no text', async () => {
    const { user, token } = await apiReader()
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const client = await connect(token)
    const question = 'Why is Darcy proud?'
    expect(await call(client, 'ask_book', { book: 'pride-and-prejudice', question })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Open this book in Folio first. Ask only reads up to your place.' }],
    })
    await placeAt(user.id, 'chapter-1', 1)
    expect(await call(client, 'ask_book', { book: 'pride-and-prejudice', question })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Save an Anthropic or OpenAI key in Folio under API keys first.' }],
    })
    expect(await call(client, 'ask_book', { book: audio, question })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'That book is an audiobook, with no text to ask about.' }],
    })
  })

  it('answers a plain tool error, not the error’s own text, when a tool fails', async () => {
    const { user, token } = await apiReader()
    const broken = await readyEbook(raw, user.id, { title: 'Broken' })
    await raw`update user_book_chapters set pages = ${raw.json([42, { not: 'a page' }] as never)} where book_id = ${broken}`
    const client = await connect(token)
    expect(await call(client, 'get_book', { book: privateBookSlug(broken) })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Folio couldn’t answer that just now. Try again in a moment.' }],
    })
  })

  it('answers 400 to a body that is JSON but no JSON-RPC message', async () => {
    const { token } = await apiReader()
    expect((await post({ hello: 'there' }, { authorization: `Bearer ${token}` })).status).toBe(400)
  })

  it('answers 401 with a Bearer challenge with no token, even with a session cookie', async () => {
    const { cookie } = await apiReader()
    for (const headers of [{}, { cookie, origin }] as Record<string, string>[]) {
      const response = await post(INITIALIZE, headers)
      expect(await read(response)).toEqual([401, { error: 'signed_out' }])
      expect(response.headers.get('www-authenticate')).toBe(`Bearer ${WHERE_TO_SIGN_IN}`)
    }
  })

  it('answers 401 invalid_token for a token it doesn’t know or one that isn’t a Folio token', async () => {
    for (const authorization of [`Bearer folio_at_${'b'.repeat(43)}`, 'Bearer nope']) {
      const response = await post(INITIALIZE, { authorization })
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", ${WHERE_TO_SIGN_IN}`)
    }
  })

  it('answers Claude’s pages and Folio’s own, with no CORS header, and any token’s request with no Origin', async () => {
    const { user, token } = await apiReader()
    const { accessToken } = await connectedApp(user.id)
    for (const from of ['https://claude.ai', 'https://claude.com', origin, null])
      for (const bearer of [token, accessToken]) {
        const headers = { authorization: `Bearer ${bearer}`, ...(from === null ? {} : { origin: from }) }
        const response = await post(INITIALIZE, headers)
        expect(response.status, String(from)).toBe(200)
        expect(response.headers.get('access-control-allow-origin')).toBeNull()
      }
  })

  it('answers 403 to any other Origin, with a token or without, and logs which, cut short', async () => {
    const { token } = await apiReader()
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const from of ['https://evil.example', 'null', 'https://claude.ai.evil.example', 'http://claude.ai'])
      for (const headers of [{ authorization: `Bearer ${token}` }, {}] as Record<string, string>[])
        expect((await post(INITIALIZE, { ...headers, origin: from })).status, from).toBe(403)
    expect(warnings.mock.calls[0]?.[0]).toBe('[mcp origin refused] origin="https://evil.example"')
    await post(INITIALIZE, { origin: `https://${'a'.repeat(500)}.example` })
    expect(warnings.mock.calls.at(-1)?.[0]).toBe(`[mcp origin refused] origin="https://${'a'.repeat(192)}"`)
  })

  it('leaves the rest of the API as strict as it was about the Origin', async () => {
    const { token } = await apiReader()
    const request = get('/api/v1/books', { bearer: token })
    request.headers.set('origin', 'https://claude.ai')
    expect((await handleBooks(request)).status).toBe(403)
  })

  it('gives a connected app the tools its scope allows, and names the app with the questions it asks', async () => {
    const { user } = await apiReader()
    const reading = await connectedApp(user.id)
    const tools = async (token: string) => (await (await connect(token)).listTools()).tools.map((tool) => tool.name)
    expect((await tools(reading.accessToken)).sort()).toEqual([...LIST_TOOLS].sort())
    expect(await tools((await connectedApp(user.id, { scope: 'write' })).accessToken)).toContain('save_highlight')
    await saveKey(getDb(), user.id, 'anthropic', anthropicKey())
    await placeAt(user.id, 'chapter-3', 2)
    await call(await connect(reading.accessToken), 'ask_book', { book: 'pride-and-prejudice', question: 'Why?' })
    const [asked] = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.asked' and user_id = ${user.id}`
    expect(asked?.detail).toMatchObject({ via: 'mcp', appId: reading.id, tokenId: null })
  })

  it('answers 429 with Retry-After once the reader is over the API’s pacing, each request counting', async () => {
    const { user, token } = await apiReader()
    await fillPace('api-read', String(user.id), API_READ_LIMIT.max - 1)
    expect((await post(INITIALIZE, { authorization: `Bearer ${token}` })).status).toBe(200)
    const limited = await post(INITIALIZE, { authorization: `Bearer ${token}` })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(((await limited.json()) as { error: string }).error).toBe('limited')
  })

  it('answers 405 to GET and DELETE, as a server without sessions does, once the token is checked', async () => {
    const { token } = await apiReader()
    for (const method of ['GET', 'DELETE']) {
      const signedOut = await handleMcp(new Request(MCP_URL, { method }))
      expect(signedOut.status, method).toBe(401)
      const response = await handleMcp(new Request(MCP_URL, { method, headers: { authorization: `Bearer ${token}` } }))
      expect(response.status, method).toBe(405)
      expect(response.headers.get('allow')).toBe('POST')
    }
  })

  it('refuses a body over 64 KB with 413, and one that isn’t JSON with 415', async () => {
    const { token } = await apiReader()
    const authorization = `Bearer ${token}`
    const big = { ...INITIALIZE, params: { ...INITIALIZE.params, padding: 'x'.repeat(64 * 1024) } }
    expect((await post(big, { authorization })).status).toBe(413)
    expect((await post('hello', { authorization, 'content-type': 'text/plain' })).status).toBe(415)
  })

  it('refuses a JSON-RPC batch with 400, so one paced request can’t carry many tool calls', async () => {
    const { token } = await apiReader()
    const calls = [1, 2].map((id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_books' } }))
    expect(await read(await post(calls, { authorization: `Bearer ${token}` }))).toEqual([400, { error: 'invalid' }])
  })

  it('ends a subscriptions/listen stream at once, since the server sends no notifications', async () => {
    const { token } = await apiReader()
    const listen = {
      jsonrpc: '2.0',
      id: 1,
      method: 'subscriptions/listen',
      params: {
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'raw', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
        notifications: { toolsListChanged: true, promptsListChanged: true, resourcesListChanged: true },
      },
    }
    const response = await post(listen, {
      authorization: `Bearer ${token}`,
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'subscriptions/listen',
    })
    expect(response.status).toBe(200)
    const held = new Promise<string>((resolve) => setTimeout(() => resolve('still open'), 2_000))
    const body = await Promise.race([response.text(), held])
    expect(body).not.toBe('still open')
    expect(body).toContain('"notifications":{}')
  })

  it('answers each request on its own, keeping no session between them', async () => {
    const { user, token } = await apiReader()
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const response = await post(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_book', arguments: { book: audio } } },
      { authorization: `Bearer ${token}` },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('mcp-session-id')).toBeNull()
    expect(await response.text()).toContain('"kind\\":\\"audiobook\\"')
  })
})

describe('the MCP server’s write tools', () => {
  const OPENING = 'It is a truth universally acknowledged'

  async function writer() {
    const { user, token } = await apiReader('write')
    await webhookFor(user.id)
    return { user, token, client: await connect(token) }
  }

  const refused = (text: unknown) => ({ isError: true, content: [{ type: 'text', text }] })

  it('save_highlight finds the words, saves them and queues the webhook; sent again it answers the same one', async () => {
    const { user, token, client } = await writer()
    const passage = { book: 'pride-and-prejudice', text: OPENING }
    const saved = (await data(client, 'save_highlight', { ...passage, color: 'green', note: 'So it begins' })) as {
      id: string
    }
    expect(saved).toMatchObject({
      ...passage,
      color: 'green',
      style: 'fill',
      note: 'So it begins',
      tags: [],
      url: expect.stringMatching(`^${origin}/read/pride-and-prejudice/chapter-1`),
    })
    expect(await queuedEvents(user.id)).toEqual([{ event: 'highlight.created', subject: saved.id }])
    expect(await data(client, 'save_highlight', passage)).toEqual(saved)
    expect(await api(handleHighlights(get('/api/v1/highlights', { bearer: token })))).toMatchObject({ items: [saved] })
  })

  it('save_highlight says what to send when the words are there twice, aren’t there, or are too many', async () => {
    const { user, client } = await writer()
    const twice = privateBookSlug(
      await readyEbook(raw, user.id, { pages: [['<p>First the sea. Then the sea again.</p>']] }),
    )
    const ambiguous = await call(client, 'save_highlight', { book: twice, text: 'the sea' })
    expect(ambiguous.isError).toBe(true)
    expect(ambiguous.content[0]?.text).toContain('before: "First ", after: ". Then the sea again."')
    expect(
      await data(client, 'save_highlight', { book: twice, text: 'the sea', before: 'First ', after: '. Then' }),
    ).toMatchObject({ text: 'the sea' })
    expect(await call(client, 'save_highlight', { book: twice, text: 'the land' })).toEqual(
      refused(expect.stringMatching(/aren’t together on one page.*exactly/)),
    )
    expect(await call(client, 'save_highlight', { book: 'no-such-book', text: 'x' })).toEqual(refused(NO_BOOK))
    expect(await call(client, 'save_highlight', { book: twice, text: 'x'.repeat(4001) })).toEqual(
      refused(expect.stringMatching(/4,000 characters/)),
    )
  })

  it('update_highlight changes what it is given and leaves the rest, and queues the webhook', async () => {
    const { user, client } = await writer()
    const { id } = (await data(client, 'save_highlight', {
      book: 'pride-and-prejudice',
      text: OPENING,
      note: 'Kept',
    })) as { id: string }
    expect(await data(client, 'update_highlight', { id, color: 'blue', tags: ['Opening'] })).toMatchObject({
      id,
      color: 'blue',
      note: 'Kept',
      tags: ['opening'],
    })
    expect(await queuedEvents(user.id)).toContainEqual({ event: 'highlight.updated', subject: id })
    const other = await writer()
    expect(await call(other.client, 'update_highlight', { id, note: 'Mine now' })).toEqual(
      refused(expect.stringMatching(/No highlight with that id/)),
    )
    expect(await call(client, 'update_highlight', { id, tags: ['two words'] })).toEqual(
      refused(expect.stringMatching(/10 tags/)),
    )
  })

  it('save_article saves the page as POST /api/v1/articles does, queues the webhook, and is safe to repeat', async () => {
    const { user, client } = await writer()
    const url = 'http://news.example/article'
    const saved = (await data(client, 'save_article', { url })) as { article: { book: string } }
    expect(saved).toMatchObject({
      article: { kind: 'article', title: 'A long read', articleUrl: url },
      picturesLeftOut: 0,
    })
    expect(apiArticleSavedSchema.safeParse(saved).success).toBe(true)
    expect(await queuedEvents(user.id)).toEqual([
      { event: 'article.saved', subject: refFor(saved.article.book).userBookId },
    ])
    expect(await data(client, 'save_article', { url })).toEqual(saved)
    const [audit] = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where user_id = ${user.id} and detail ->> 'via' = 'mcp'`
    expect(audit).toBeDefined()
  })

  it('save_article says why an address can’t be saved, and records where it was', async () => {
    const { user, client } = await writer()
    const text = async (url: string) => (await call(client, 'save_article', { url })).content[0]?.text
    expect(await text('http://news.example/missing')).toBe('That site has no page at that address.')
    expect(await text('http://intranet.example/')).toMatch(/private network/)
    /** The address an agent asked for may carry something out, so a save that failed is recorded by its site too. */
    const failures = await raw<{ detail: object }[]>`
      select detail from audit_events where event = 'article.save_failed' and user_id = ${user.id} order by id`
    expect(failures.map((failure) => failure.detail)).toEqual([
      { via: 'mcp', host: 'news.example', problem: 'page_not_found' },
      { via: 'mcp', host: 'intranet.example', problem: 'blocked' },
    ])
    expect(await text('ftp://news.example/article')).toMatch(/Only http and https/)
  })

  it('create_shelf and set_shelf_book fill a shelf, and list_shelves answers it as /api/v1/shelves does', async () => {
    const { user, token, client } = await writer()
    const mine = privateBookSlug(await readyEbook(raw, user.id, { title: 'Mine' }))
    const shelf = (await data(client, 'create_shelf', { name: ' Sea ', book: 'pride-and-prejudice' })) as { id: string }
    expect(shelf).toMatchObject({ name: 'Sea', kind: 'manual', books: ['pride-and-prejudice'] })
    const put = (book: string, on: boolean) => data(client, 'set_shelf_book', { shelf: shelf.id, book, on })
    expect(await put(mine, true)).toMatchObject({ books: [mine, 'pride-and-prejudice'] })
    expect(await put('pride-and-prejudice', false)).toMatchObject({ books: [mine] })
    const listed = await data(client, 'list_shelves')
    expect(listed).toMatchObject({ items: [{ id: shelf.id, books: [mine] }] })
    expect(listed).toEqual(await api(handleApiShelves(get('/api/v1/shelves', { bearer: token }))))
  })

  it('the shelf tools say what is wrong with a name, a book or a shelf', async () => {
    const { user, client } = await writer()
    await data(client, 'create_shelf', { name: 'Sea' })
    const [smart] = await raw<{ id: string }[]>`
      insert into shelves (user_id, name, name_key, rules)
      values (${user.id}, 'Listen', 'listen', ${raw.json({ audio: true })}) returning id`
    const text = async (name: string, args: Record<string, unknown>) =>
      (await call(client, name, args)).content[0]?.text
    expect(await text('create_shelf', { name: 'SEA' })).toMatch(/already.*list_shelves/)
    expect(await text('create_shelf', { name: 'x'.repeat(41) })).toMatch(/1 to 40 characters/)
    expect(await text('create_shelf', { name: 'Land', book: 'no-such-book' })).toBe(NO_BOOK)
    const book = 'pride-and-prejudice'
    expect(await text('set_shelf_book', { shelf: smart?.id, book, on: true })).toMatch(/smart shelf/)
    expect(await text('set_shelf_book', { shelf: crypto.randomUUID(), book, on: true })).toMatch(/list_shelves/)
  })

  it('counts each call with the API’s writes, and says when to try again at the limit', async () => {
    const { user, client } = await writer()
    await fillPace('api-write', String(user.id), API_WRITE_LIMIT.max - 1)
    await data(client, 'create_shelf', { name: 'One' })
    expect(await call(client, 'create_shelf', { name: 'Two' })).toEqual(
      refused(expect.stringMatching(/Try again after \d{4}-\d\d-\d\dT[\d:]+Z\.$/)),
    )
    expect(await raw`select id from shelves where user_id = ${user.id}`).toHaveLength(1)
  })
})
