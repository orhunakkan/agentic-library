import {
  isStudyRequest,
  isXrayPrompt,
  MIXED_ORDER,
  NOTE_LONG_TEXT,
  type NoteKind,
  noteAnswer,
  noteKind,
  requestKind,
  STUB_EXPECTED,
  type StudyRequest,
  sentBesidesTheBook,
  translated,
  translationAsk,
  wantedReads,
  xrayJson,
} from './prompt-stub.ts'
import { type StubEvent, sseResponse } from './sse-stub.ts'

export const STUB_KEYS = {
  rejected: 'reject',
  billing: 'nobill',
  serverError: 'fail500',
  overloaded: 'busy',
  rateLimited: 'limit',
  tooLong: 'toolong',
  refusal: 'refuse',
  midStreamError: 'break',
  slow: 'slow',
  badFormat: 'badfmt',
  /** Makes a note's page read as NOTE_LONG_TEXT, longer than a page's text may be. */
  longPage: 'longpg',
  /** Makes a note's page read with control characters in its text, a NUL among them. */
  controlPage: 'ctrlpg',
} as const

export const STUB_RIGHT_ANSWER = 'The stub’s right answer'

const VALID_PREFIX = 'sk-ant-test-valid'

/** A key the stub takes, ending in `ending`: one of STUB_KEYS makes the stub fail that way. */
export const anthropicKey = (ending = '0000') => `${VALID_PREFIX}-${'x'.repeat(16)}${ending}`

const stats = { aborted: 0 }

const keyOf = (request: Request) =>
  request.headers.get('x-api-key') ?? /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''

const HEADING = /^(Chapter \d+: .+, page \d+|Page \d+)\n\n/
const RETRY_NOW = { 'retry-after-ms': '0', 'retry-after': '0' }

function apiError(status: number, type: string, message: string): Response {
  return Response.json({ type: 'error', error: { type, message } }, { status, headers: RETRY_NOW })
}

interface StubDocument {
  type: 'document'
  source: { type: string; content: { type: string; text: string }[] }
  citations?: { enabled: boolean }
}

function headersOrModelProblem(request: Request, body: Record<string, unknown>): string | null {
  if (request.headers.get('anthropic-version') !== '2026-10-21') return 'anthropic-version'
  if (!(request.headers.get('anthropic-beta') ?? '').split(',').includes('server-side-fallback-2026-07-01'))
    return 'beta header'
  if (!['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].includes(String(body.model))) return 'model'
  return null
}

function shapeProblem(request: Request, body: Record<string, unknown>): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (body.stream !== true || body.max_tokens !== 16_000) return 'stream or max_tokens'
  if (JSON.stringify(body.thinking) !== '{"type":"adaptive"}') return 'thinking'
  if (JSON.stringify(body.output_config) !== '{"effort":"medium"}') return 'effort'
  if (body.fallbacks !== 'default') return 'fallbacks'
  if ('temperature' in body || 'top_p' in body || 'top_k' in body) return 'sampling parameters'
  const docs = documents(body)
  if (!docs.length || docs.some((d) => d.source.type !== 'content' || d.citations?.enabled !== true)) return 'documents'
  return 'tools' in body ? toolsProblem(body) : null
}

type StubBlock = { type: string; id?: string; tool_use_id?: string; signature?: string; content?: unknown }
type StubMessage = { role: string; content: unknown }

const messagesOf = (body: Record<string, unknown>) => (body.messages as StubMessage[] | undefined) ?? []
const blocksOf = (message: StubMessage | undefined): StubBlock[] =>
  Array.isArray(message?.content) ? (message.content as StubBlock[]) : []

/**
 * Why a request with tools isn't one Claude takes: the one strict read_file tool, auto or none as the choice, and each
 * tool round sent back whole: the assistant's turn with its thinking, then a tool_result for every tool_use in it.
 */
function toolsProblem(body: Record<string, unknown>): string | null {
  const tools = body.tools as { name?: string; strict?: boolean; input_schema?: { required?: string[] } }[]
  if (tools.length !== 1 || tools[0]?.name !== 'read_file' || tools[0].strict !== true) return 'tools'
  if (JSON.stringify(tools[0].input_schema?.required) !== '["path"]') return 'tool schema'
  const choice = (body.tool_choice as { type?: string } | undefined)?.type
  if (choice !== 'auto' && choice !== 'none') return 'tool_choice'
  const messages = messagesOf(body)
  for (const [i, message] of messages.entries()) {
    if (message.role !== 'assistant') continue
    const uses = blocksOf(message).filter((b) => b.type === 'tool_use')
    if (!uses.length) continue
    if (!blocksOf(message).some((b) => b.type === 'thinking' && b.signature === 'stub')) return 'thinking not sent back'
    const results = blocksOf(messages[i + 1]).filter((b) => b.type === 'tool_result')
    if (results.map((r) => r.tool_use_id).join() !== uses.map((u) => u.id).join()) return 'tool results'
    if (results.some((r) => typeof r.content !== 'string')) return 'tool result content'
  }
  return null
}

/** The repository question in a request: its last user message written as text, not tool results. */
const questionOf = (body: Record<string, unknown>) =>
  messagesOf(body).findLast((m) => m.role === 'user' && typeof m.content === 'string')?.content

/** A round that reads the next group of files the question asks for, with a line of text before it. */
function readEvents(model: string, round: number, paths: string[]): StubEvent[] {
  const usage = { input_tokens: 100, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const thinking = [
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'stub' } },
    blockStop(0),
  ]
  const uses = paths.flatMap((path, i): StubEvent[] => [
    {
      type: 'content_block_start',
      index: i + 2,
      content_block: { type: 'tool_use', id: `toolu_stub_${round}_${i}`, name: 'read_file', input: {} },
    },
    {
      type: 'content_block_delta',
      index: i + 2,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify({ path }) },
    },
    blockStop(i + 2),
  ])
  return [
    messageStart(model, usage, `msg_stub_${round}`),
    ...thinking,
    textBlockStart(1),
    textDelta(1, `Reading ${paths.join(' and ')}.`),
    blockStop(1),
    ...uses,
    ...messageEnd(usage, 'tool_use', 20),
  ]
}

/** The next group of reads a repository question wants, while the request lets Claude call a tool. */
function nextReads(body: Record<string, unknown>): string[] | null {
  if (!('tools' in body) || (body.tool_choice as { type?: string }).type !== 'auto') return null
  const rounds = messagesOf(body).filter(
    (m) => m.role === 'assistant' && blocksOf(m).some((b) => b.type === 'tool_use'),
  )
  return wantedReads(questionOf(body))[rounds.length] ?? null
}

const firstContent = (body: Record<string, unknown>) => messagesOf(body)[0]?.content

const lastContent = (body: Record<string, unknown>) => messagesOf(body).at(-1)?.content

function documents(body: Record<string, unknown>): StubDocument[] {
  const first = firstContent(body)
  return Array.isArray(first) ? first.filter((b): b is StubDocument => b?.type === 'document') : []
}

const citationDelta = (index: number, documentIndex: number, blockIndex: number): StubEvent => ({
  type: 'content_block_delta',
  index,
  delta: {
    type: 'citations_delta',
    citation: {
      type: 'content_block_location',
      cited_text: 'stub',
      document_index: documentIndex,
      document_title: 'stub',
      start_block_index: blockIndex,
      end_block_index: blockIndex + 1,
    },
  },
})

const textDelta = (index: number, t: string): StubEvent => ({
  type: 'content_block_delta',
  index,
  delta: { type: 'text_delta', text: t },
})

const textBlockStart = (index: number): StubEvent => ({
  type: 'content_block_start',
  index,
  content_block: { type: 'text', text: '', citations: null },
})

const blockStop = (index: number): StubEvent => ({ type: 'content_block_stop', index })

type Usage = Record<string, number>

/** A streamed answer's first event: the message with no content yet, and the usage it starts with. */
const messageStart = (model: string, usage: Usage, id = 'msg_stub'): StubEvent => ({
  type: 'message_start',
  message: {
    id,
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    stop_details: null,
    usage,
  },
})

/** A streamed answer's last events: why it stopped, and its usage with the tokens it wrote. */
const messageEnd = (usage: Usage, stopReason: string, outputTokens: number): StubEvent[] => [
  {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null },
    usage: { ...usage, output_tokens: outputTokens },
  },
  { type: 'message_stop' },
]

function answerEvents(model: string, docs: StubDocument[], ending: string, lastMessage: unknown): StubEvent[] {
  const pages = docs.flatMap((d) => d.source.content).filter((b) => HEADING.test(b.text)).length
  const last = docs.length - 1
  const lastBlock = (docs[last]?.source.content.length ?? 1) - 1
  const usage = { input_tokens: 120, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const start = messageStart(model, usage)
  if (ending === STUB_KEYS.refusal) return [start, ...messageEnd(usage, 'refusal', 0)]
  const thinking = [
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'stub' } },
    blockStop(0),
  ]
  const kind = requestKind(lastMessage)
  if (isStudyRequest(kind) && ending !== STUB_KEYS.badFormat) {
    return [start, ...thinking, ...studyBlocks(kind, last, lastBlock), ...messageEnd(usage, 'end_turn', 900)]
  }
  const seen = `I can see ${pages} pages of the book${sentBesidesTheBook(lastMessage)}`
  const opening = [textBlockStart(1), textDelta(1, seen), blockStop(1)]
  if (ending === STUB_KEYS.midStreamError) {
    return [
      start,
      ...thinking,
      ...opening,
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    ]
  }
  const cited = [textBlockStart(2), citationDelta(2, last, lastBlock), textDelta(2, 'Your page says so'), blockStop(2)]
  const words =
    ending === STUB_KEYS.slow
      ? Array.from({ length: 40 }, (_, i) => textDelta(3, `word${i} `))
      : [textDelta(3, '.\n\nFor example:\n\n```js\nconst answer = 42\n```')]
  return [
    start,
    ...thinking,
    ...opening,
    ...cited,
    textBlockStart(3),
    ...words,
    blockStop(3),
    ...messageEnd(usage, 'end_turn', 64),
  ]
}

/** The text of a study answer's item before the passage it cites. */
function itemHead(kind: StudyRequest, n: number): string {
  if (kind === 'flashcards') return `FRONT: Stub card ${n}: what does the page say?\nBACK: `
  const type = kind === 'mixed_quiz' ? MIXED_ORDER[n - 1] : 'choice'
  if (type === 'blank') return `BLANK: Stub blank ${n} is ____.\nANSWERS: filled | full\nWHY: `
  if (type === 'short')
    return `SHORT: Stub short ${n}?\nEXPECTED: ${STUB_EXPECTED}\nPOINTS: The first point | The second point\nWHY: `
  return `QUESTION: What does stub question ${n} ask?\nA) ${STUB_RIGHT_ANSWER}\nB) A wrong answer ${n}a\nC) A wrong answer ${n}b\nD) A wrong answer ${n}c\nANSWER: A\nWHY: `
}

function studyBlocks(kind: StudyRequest, documentIndex: number, blockIndex: number): StubEvent[] {
  const quiz = kind !== 'flashcards'
  const count = quiz ? 5 : 8
  const out: StubEvent[] = []
  let index = 1
  for (let n = 1; n <= count; n++) {
    const before = n === 1 ? (quiz ? 'Here is your quiz.\n\n' : '') : '\n\n'
    const head = `${before}${itemHead(kind, n)}`
    out.push(textBlockStart(index), textDelta(index, head), blockStop(index))
    index++
    out.push(
      textBlockStart(index),
      citationDelta(index, documentIndex, blockIndex),
      textDelta(index, quiz ? `The page says so (${n})` : `What the page says (${n})`),
      blockStop(index),
    )
    index++
    out.push(textBlockStart(index), textDelta(index, '.'), blockStop(index))
    index++
  }
  return out
}

function translationProblem(request: Request, body: Record<string, unknown>): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (JSON.stringify(body.thinking) !== '{"type":"adaptive"}') return 'thinking'
  if (JSON.stringify(body.output_config) !== '{"effort":"low"}') return 'effort'
  if (body.fallbacks !== 'default') return 'fallbacks'
  const messages = body.messages as { role: string; content: unknown }[] | undefined
  if (messages?.length !== 1 || typeof messages[0]?.content !== 'string') return 'messages'
  const { to, text } = translationAsk(body.system, firstContent(body))
  if (!to || !text) return 'text or target'
  /** A passage over 1,000 characters, counted with its whitespace collapsed, gets 8,000 tokens; anything shorter 1,000. */
  const budget = [...text.replace(/\s+/gu, ' ').trim()].length > 1_000 ? 8_000 : 1_000
  if (body.stream === true || body.max_tokens !== budget) return 'stream or max_tokens'
  return null
}

/**
 * Why an X-Ray request isn't one the stub takes: Haiku, streamed, with the schema at low effort, plain text and no
 * fallbacks, which Haiku 5.5 doesn't have.
 */
function xrayProblem(request: Request, body: Record<string, unknown>): string | null {
  if (request.headers.get('anthropic-version') !== '2026-10-21') return 'anthropic-version'
  if (body.model !== 'claude-haiku-5-5') return 'model'
  if (body.stream !== true || body.max_tokens !== 16_000) return 'stream or max_tokens'
  const config = body.output_config as { effort?: unknown; format?: { type?: unknown; schema?: unknown } } | undefined
  if (config?.effort !== 'low' || config.format?.type !== 'json_schema' || typeof config.format.schema !== 'object')
    return 'output_config'
  if ('fallbacks' in body || 'temperature' in body || 'top_p' in body || 'top_k' in body) return 'fallbacks or sampling'
  const messages = body.messages as { role: string; content: unknown }[] | undefined
  if (messages?.length !== 1 || typeof messages[0]?.content !== 'string') return 'messages'
  return null
}

/** One streamed X-Ray answer: the stub's JSON as one text block, or a refusal. 1,500 tokens in and 300 out. */
function xrayEvents(model: string, ending: string, message: unknown): StubEvent[] {
  const usage = { input_tokens: 1_500, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const refused = ending === STUB_KEYS.refusal
  const text = refused ? [] : [textBlockStart(0), textDelta(0, xrayJson(message)), blockStop(0)]
  return [
    messageStart(model, usage),
    ...text,
    ...messageEnd(usage, refused ? 'refusal' : 'end_turn', refused ? 0 : 300),
  ]
}

/**
 * Why a note request isn't one the stub takes: a listed model, not streamed, no fallbacks or sampling, one user
 * message, and a schema for all but a note's summary.
 */
function noteProblem(request: Request, body: Record<string, unknown>, kind: NoteKind): string | null {
  if (request.headers.get('anthropic-version') !== '2026-10-21') return 'anthropic-version'
  if (!['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].includes(String(body.model))) return 'model'
  if (body.stream === true || typeof body.max_tokens !== 'number') return 'stream or max_tokens'
  if ('fallbacks' in body || 'temperature' in body || 'top_p' in body || 'top_k' in body) return 'fallbacks or sampling'
  const format = (body.output_config as { format?: { type?: unknown; schema?: unknown } } | undefined)?.format
  const schema = format?.type === 'json_schema' && typeof format.schema === 'object'
  if (schema !== (kind !== 'summary')) return 'output_config'
  const messages = messagesOf(body)
  if (messages.length !== 1 || messages[0]?.role !== 'user') return 'messages'
  return null
}

/** What a note request's one message holds: its text, and whether an image came with it. */
function noteSent(body: Record<string, unknown>): { image: boolean; text: string } {
  const [message] = messagesOf(body)
  if (typeof message?.content === 'string') return { image: false, text: message.content }
  const blocks = blocksOf(message) as (StubBlock & { text?: string; source?: { type?: string } })[]
  return {
    image: blocks.some((block) => block.type === 'image' && block.source?.type === 'base64'),
    text: blocks.map((block) => block.text ?? '').join(''),
  }
}

/**
 * A whole answer, not streamed: `text` as one block, or no content when the key's ending asks for a refusal, with the
 * tokens it took in and wrote.
 */
function wholeMessage(
  body: Record<string, unknown>,
  ending: string,
  text: string,
  tokens: { input: number; output: number },
): Response {
  const refused = ending === STUB_KEYS.refusal
  return Response.json({
    id: 'msg_stub',
    type: 'message',
    role: 'assistant',
    model: String(body.model),
    content: refused ? [] : [{ type: 'text', text, citations: null }],
    stop_reason: refused ? 'refusal' : 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: {
      input_tokens: tokens.input,
      output_tokens: refused ? 0 : tokens.output,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  })
}

/** The stub's answer to a note request, not streamed: 1,600 tokens in and 20 out, or a refusal. */
function noteMessage(body: Record<string, unknown>, kind: NoteKind, ending: string): Response {
  const answer =
    ending === STUB_KEYS.badFormat
      ? 'The page says: Stub handwriting'
      : ending === STUB_KEYS.longPage
        ? JSON.stringify({ seen: true, text: NOTE_LONG_TEXT })
        : ending === STUB_KEYS.controlPage
          ? JSON.stringify({ seen: true, text: 'Line\u0000 one\u0007\n\tTwo\r\nThree' })
          : noteAnswer(kind, noteSent(body))
  return wholeMessage(body, ending, answer, { input: 1_600, output: 20 })
}

async function translation(request: Request, body: Record<string, unknown>, ending: string): Promise<Response> {
  if (ending === STUB_KEYS.slow) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 35_000)
      request.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        stats.aborted++
        reject(new DOMException('The connection was closed', 'AbortError'))
      })
    })
  }
  const answer = translated(translationAsk(body.system, firstContent(body)))
  return wholeMessage(body, ending, answer, { input: 90, output: 12 })
}

async function messages(request: Request): Promise<Response> {
  const key = keyOf(request)
  if (!key.startsWith(VALID_PREFIX)) return apiError(401, 'authentication_error', 'invalid x-api-key')
  const ending = Object.values(STUB_KEYS).find((e) => key.endsWith(e)) ?? ''
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return apiError(400, 'invalid_request_error', 'body is not JSON')
  const translating = String(body.system).startsWith('You translate text from a book')
  const xray = isXrayPrompt(body.system)
  const note = noteKind(body.system)
  const problem = translating
    ? translationProblem(request, body)
    : xray
      ? xrayProblem(request, body)
      : note
        ? noteProblem(request, body, note)
        : shapeProblem(request, body)
  if (problem) return apiError(400, 'invalid_request_error', `stub: unexpected request shape (${problem})`)
  switch (ending) {
    case STUB_KEYS.rejected:
      return apiError(401, 'authentication_error', 'invalid x-api-key')
    case STUB_KEYS.billing:
      return apiError(402, 'billing_error', 'credit balance too low')
    case STUB_KEYS.serverError:
      return apiError(500, 'api_error', 'Internal server error')
    case STUB_KEYS.overloaded:
      return apiError(529, 'overloaded_error', 'Overloaded')
    case STUB_KEYS.rateLimited:
      return apiError(429, 'rate_limit_error', 'rate limited')
    case STUB_KEYS.tooLong:
      return apiError(400, 'invalid_request_error', 'prompt is too long: 1200000 tokens > 1000000 maximum')
  }
  if (translating) return translation(request, body, ending)
  if (note) return noteMessage(body, note, ending)
  const stream = (events: StubEvent[], delayMs = 0) =>
    sseResponse(events, delayMs, request.signal, () => stats.aborted++)
  if (xray) return stream(xrayEvents(String(body.model), ending, lastContent(body)))
  const reads = nextReads(body)
  if (reads) return stream(readEvents(String(body.model), messagesOf(body).length, reads))
  return stream(
    answerEvents(String(body.model), documents(body), ending, lastContent(body)),
    ending === STUB_KEYS.slow ? 150 : 0,
  )
}

export async function anthropicStub(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  const key = keyOf(request)
  if (path.endsWith('/v1/models')) {
    return key.startsWith(VALID_PREFIX)
      ? Response.json({ data: [], has_more: false })
      : Response.json({ type: 'error', error: { type: 'authentication_error' } }, { status: 401 })
  }
  if (path.endsWith('/v1/messages') && request.method === 'POST') return messages(request)
  if (path.endsWith('/stats')) return Response.json(stats)
  return new Response('not found', { status: 404 })
}
