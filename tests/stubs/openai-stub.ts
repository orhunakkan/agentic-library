import { readFileSync } from 'node:fs'
import { anthropicStub } from './anthropic-stub.ts'
import { geminiStub } from './gemini-stub.ts'
import {
  isStudyRequest,
  isXrayPrompt,
  type NoteKind,
  noteAnswer,
  noteKind,
  requestKind,
  sentBesidesTheBook,
  studyJson,
  translated,
  translationAsk,
  wantedReads,
  xrayJson,
} from './prompt-stub.ts'
import { type StubEvent, sseResponse } from './sse-stub.ts'
import { readTranscription, type SeenTranscription, type TranscriptionAnswer } from './transcription.ts'

/** Key endings that make the stub fail, or answer, in a given way. Valid keys start with OPENAI_VALID_PREFIX. */
export const STUB_OPENAI_KEYS = {
  rejected: 'reject',
  billing: 'nobill',
  rateLimited: 'limit',
  down: 'down',
  tooLong: 'toolong',
  refusal: 'refuse',
  midStreamError: 'break',
  failedResponse: 'failed',
  slow: 'slow',
  cached: 'cached',
} as const

export const OPENAI_VALID_PREFIX = 'sk-test-openai-valid'

export const openAiKey = (ending = '') => `${OPENAI_VALID_PREFIX}-xxxxxxxxxxxxxxxx${ending || '0000'}`

const GPT_MODELS = ['gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna']

const stats = { aborted: 0, asked: 0 }

/** A short MP3, which the stub answers for every sentence it is asked to speak. */
export const STUB_SPEECH_MP3 = readFileSync(new URL('../fixtures/audio/chapter-1.mp3', import.meta.url))

const SPEECH_MODELS = ['gpt-4o-mini-tts']
const SPEECH_VOICES = ['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage']
const speechBodies: Record<string, unknown>[] = []

/** The bodies of the speech requests the stub was sent, oldest first. */
export const stubOpenAiSpeech = () => [...speechBodies]

export function resetOpenAiSpeech(): void {
  speechBodies.length = 0
}

const keyOf = (request: Request) => /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''

const RETRY_NOW = { 'retry-after-ms': '0', 'retry-after': '0' }

function apiError(status: number, type: string, code: string | null, message: string): Response {
  return Response.json({ error: { type, code, message, param: null } }, { status, headers: RETRY_NOW })
}

const invalidKey = () => apiError(401, 'invalid_request_error', 'invalid_api_key', 'Incorrect API key provided.')

/** The failure a key's ending asks for, of those the responses and speech endpoints both answer, or null for none. */
function endingFailure(ending: string): Response | null {
  switch (ending) {
    case STUB_OPENAI_KEYS.rejected:
      return invalidKey()
    case STUB_OPENAI_KEYS.billing:
      return apiError(429, 'insufficient_quota', 'insufficient_quota', 'You exceeded your current quota.')
    case STUB_OPENAI_KEYS.rateLimited:
      return apiError(429, 'requests', 'rate_limit_exceeded', 'Rate limit reached.')
    case STUB_OPENAI_KEYS.down:
      return apiError(503, 'server_error', null, 'The server is overloaded.')
  }
  return null
}

type Body = Record<string, unknown>
type Input = { role: string; content: unknown }[]

const inputOf = (body: Body) => (Array.isArray(body.input) ? (body.input as Input) : [])

function headersOrModelProblem(request: Request, body: Body): string | null {
  if (request.headers.has('openai-organization') || request.headers.has('openai-project')) return 'org or project'
  if (!GPT_MODELS.includes(String(body.model))) return 'model'
  return null
}

function askProblem(request: Request, body: Body): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (body.stream !== true || body.max_output_tokens !== 16_000) return 'stream or max_output_tokens'
  if (JSON.stringify(body.reasoning) !== '{"effort":"medium"}') return 'reasoning'
  if (body.store !== false) return 'store'
  if (typeof body.instructions !== 'string' || !body.instructions.startsWith('You answer a reader'))
    return 'instructions'
  if ('temperature' in body || 'top_p' in body) return 'sampling'
  if ('tools' in body) {
    const problem = functionsProblem(body)
    if (problem) return problem
  } else if (inputOf(body).some((m) => 'type' in m)) return 'items without tools'
  const kind = requestKind(inputOf(body).at(-1)?.content)
  const format = (body.text as { format?: { type?: string; strict?: boolean; name?: string } } | undefined)?.format
  const study = isStudyRequest(kind)
  if (study !== (format?.type === 'json_schema' && format.strict === true)) return 'text format'
  if (study && format?.name !== kind) return 'schema name'
  const input = inputOf(body)
  const first = input[0]?.content
  if (typeof first !== 'string' || !first.startsWith('<document title="')) return 'documents'
  if (input.some((m) => !('type' in m) && typeof m.content !== 'string')) return 'input content'
  return null
}

type Item = { type?: string; role?: string; content?: unknown; call_id?: string; encrypted_content?: string }

const itemsOf = (body: Body) => inputOf(body) as Item[]

/** The repository question in a request: its last user item written as text. */
const questionOf = (body: Body) =>
  itemsOf(body).findLast((i) => i.role === 'user' && typeof i.content === 'string')?.content

/**
 * Why a request with functions isn't one GPT takes: the one strict read_file function, auto or none, and each round
 * sent back whole: its encrypted reasoning and calls, then an output for every call.
 */
function functionsProblem(body: Body): string | null {
  const tools = body.tools as { type?: string; name?: string; strict?: boolean }[]
  if (tools.length !== 1 || tools[0]?.type !== 'function' || tools[0].name !== 'read_file' || !tools[0].strict)
    return 'tools'
  if (body.tool_choice !== 'auto' && body.tool_choice !== 'none') return 'tool_choice'
  const items = itemsOf(body)
  const calls = items.filter((i) => i.type === 'function_call').map((i) => i.call_id)
  const outputs = items.filter((i) => i.type === 'function_call_output').map((i) => i.call_id)
  if (calls.join() !== outputs.join()) return 'function outputs'
  const reasoning = items.filter((i) => i.type === 'reasoning')
  if (reasoning.some((r) => r.encrypted_content !== 'stub-encrypted')) return 'reasoning not sent back'
  if (reasoning.length !== new Set(calls.map((c) => c?.split('_')[2])).size) return 'reasoning per round'
  return null
}

/** The next group of reads a repository question wants, while the request lets GPT call a function. */
function nextReads(body: Body): string[] | null {
  if (!('tools' in body) || body.tool_choice !== 'auto') return null
  const rounds = itemsOf(body).filter((i) => i.type === 'reasoning').length
  return wantedReads(questionOf(body))[rounds] ?? null
}

/** A question that says "then fail" is refused once a file has been read, as a provider can refuse any round. */
function failsAfterReading(body: Body): boolean {
  return String(questionOf(body)).includes('then fail') && itemsOf(body).some((i) => i.type === 'function_call_output')
}

/** A round that calls read_file for each path, after its reasoning and a line of text. */
function readEvents(body: Body, paths: string[]): StubEvent[] {
  const model = String(body.model)
  const round = itemsOf(body).filter((i) => i.type === 'reasoning').length + 1
  let n = 0
  const at = () => ({ sequence_number: n++ })
  const text = `Reading ${paths.join(' and ')}.`
  const output = [
    { type: 'reasoning', id: `rs_stub_${round}`, summary: [], encrypted_content: 'stub-encrypted' },
    {
      type: 'message',
      id: `msg_stub_${round}`,
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text, annotations: [] }],
    },
    ...paths.map((path, i) => ({
      type: 'function_call',
      id: `fc_stub_${round}_${i}`,
      call_id: `call_stub_${round}_${i}`,
      name: 'read_file',
      arguments: JSON.stringify({ path }),
      status: 'completed',
    })),
  ]
  return [
    { type: 'response.created', response: responseBody(model, 'in_progress'), ...at() },
    {
      type: 'response.output_text.delta',
      item_id: `msg_stub_${round}`,
      output_index: 1,
      content_index: 0,
      delta: text,
      logprobs: [],
      ...at(),
    },
    { type: 'response.completed', response: responseBody(model, 'completed', { output, usage: usage(20) }), ...at() },
  ]
}

function translateProblem(request: Request, body: Body): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (body.stream === true || body.max_output_tokens !== 4_000) return 'stream or max_output_tokens'
  if (JSON.stringify(body.reasoning) !== '{"effort":"low"}') return 'reasoning'
  if (body.store !== false) return 'store'
  const input = inputOf(body)
  if (input.length !== 1 || typeof input[0]?.content !== 'string') return 'input'
  if (!/<text>\n[\s\S]+\n<\/text>/.test(input[0].content)) return 'text'
  return null
}

/** Why an X-Ray request isn't one the stub takes: Luna, not streamed or stored, low reasoning and the strict schema. */
function xrayProblem(request: Request, body: Body): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (body.model !== 'gpt-6-luna') return 'model'
  if (body.stream === true || body.max_output_tokens !== 16_000) return 'stream or max_output_tokens'
  if (JSON.stringify(body.reasoning) !== '{"effort":"low"}') return 'reasoning'
  if (body.store !== false) return 'store'
  const format = (body.text as { format?: { type?: string; strict?: boolean; schema?: unknown } } | undefined)?.format
  if (format?.type !== 'json_schema' || format.strict !== true || typeof format.schema !== 'object') return 'format'
  const input = inputOf(body)
  if (input.length !== 1 || typeof input[0]?.content !== 'string') return 'input'
  return null
}

/** A message's content: `text`, or a refusal when the key's ending asks for one. */
const contentOf = (ending: string, text: string) =>
  ending === STUB_OPENAI_KEYS.refusal
    ? [{ type: 'refusal', refusal: 'I can’t help with that.' }]
    : [{ type: 'output_text', text, annotations: [] }]

/** A whole answer, not streamed: one message of `text` or a refusal, with 1,200 tokens in and `outputTokens` out. */
function wholeResponse(body: Body, ending: string, text: string, outputTokens: number): Response {
  return Response.json(
    responseBody(String(body.model), 'completed', {
      output: [
        { type: 'message', id: 'msg_stub', role: 'assistant', status: 'completed', content: contentOf(ending, text) },
      ],
      usage: usage(outputTokens),
    }),
  )
}

/** The stub's X-Ray answer: its JSON, or a refusal. 1,200 tokens in and 300 out. */
function xray(body: Body, ending: string): Response {
  return wholeResponse(body, ending, xrayJson(inputOf(body)[0]?.content), 300)
}

/** Why a note request isn't one the stub takes: not streamed or stored, one input, the strict schema but for a summary. */
function noteProblem(request: Request, body: Body, kind: NoteKind): string | null {
  const shared = headersOrModelProblem(request, body)
  if (shared) return shared
  if (body.stream === true || typeof body.max_output_tokens !== 'number') return 'stream or max_output_tokens'
  if (body.store !== false) return 'store'
  const format = (body.text as { format?: { type?: string; strict?: boolean; schema?: unknown } } | undefined)?.format
  const schema = format?.type === 'json_schema' && format.strict === true && typeof format.schema === 'object'
  if (schema !== (kind !== 'summary')) return 'format'
  if (inputOf(body).length !== 1) return 'input'
  return null
}

/** The stub's answer to a note request: its text, or a refusal. */
function note(body: Body, kind: NoteKind, ending: string): Response {
  const sent = inputOf(body)[0]?.content
  const parts = (Array.isArray(sent) ? sent : []) as { type?: string; text?: string; image_url?: string }[]
  const image = parts.some((part) => part.type === 'input_image' && part.image_url?.startsWith('data:image/png'))
  const text = typeof sent === 'string' ? sent : parts.map((part) => part.text ?? '').join('')
  return wholeResponse(body, ending, noteAnswer(kind, { image, text }), 20)
}

function seenLine(body: Body): string {
  const input = inputOf(body)
  const first = String(input[0]?.content ?? '')
  const pages = first.match(/(?:^|\n)(Chapter \d+: [^\n]+, page \d+|Page \d+)\n\n/g)?.length ?? 0
  return `GPT can see ${pages} pages of the book${sentBesidesTheBook(input.at(-1)?.content)}`
}

const usage = (output: number) => ({
  input_tokens: 1_200,
  input_tokens_details: { cached_tokens: 1_000, cache_write_tokens: 0 },
  output_tokens: output,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 1_200 + output,
})

function responseBody(model: string, status: string, fields: Record<string, unknown> = {}) {
  return {
    id: 'resp_stub',
    object: 'response',
    created_at: 1_790_000_000,
    model: `${model}-2026-10-01`,
    status,
    error: null,
    incomplete_details: null,
    output: [],
    usage: null,
    ...fields,
  }
}

function answerEvents(body: Body, ending: string): StubEvent[] {
  const model = String(body.model)
  let n = 0
  const at = () => ({ sequence_number: n++ })
  const created = { type: 'response.created', response: responseBody(model, 'in_progress'), ...at() }
  const item = { type: 'message', id: 'msg_stub', role: 'assistant', status: 'in_progress', content: [] }
  const started = [
    { type: 'response.output_item.added', output_index: 0, item, ...at() },
    {
      type: 'response.content_part.added',
      item_id: 'msg_stub',
      output_index: 0,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] },
      ...at(),
    },
  ]
  const delta = (text: string) => ({
    type: 'response.output_text.delta',
    item_id: 'msg_stub',
    output_index: 0,
    content_index: 0,
    delta: text,
    logprobs: [],
    ...at(),
  })
  if (ending === STUB_OPENAI_KEYS.refusal) {
    return [
      created,
      {
        type: 'response.refusal.delta',
        item_id: 'msg_stub',
        output_index: 0,
        content_index: 0,
        delta: 'I can’t help with that.',
        ...at(),
      },
      { type: 'response.completed', response: responseBody(model, 'completed', { usage: usage(8) }), ...at() },
    ]
  }
  const kind = requestKind(inputOf(body).at(-1)?.content)
  if (isStudyRequest(kind)) {
    const json = studyJson(kind, inputOf(body)[0]?.content)
    const half = Math.floor(json.length / 2)
    return [
      created,
      ...started,
      delta(json.slice(0, half)),
      delta(json.slice(half)),
      { type: 'response.completed', response: responseBody(model, 'completed', { usage: usage(64) }), ...at() },
    ]
  }
  const seen = delta(seenLine(body))
  if (ending === STUB_OPENAI_KEYS.midStreamError)
    return [
      created,
      ...started,
      seen,
      { type: 'error', code: 'server_error', message: 'The server had an error', param: null, ...at() },
    ]
  if (ending === STUB_OPENAI_KEYS.failedResponse)
    return [
      created,
      ...started,
      seen,
      {
        type: 'response.failed',
        response: responseBody(model, 'failed', { error: { code: 'invalid_prompt', message: 'stub failure' } }),
        ...at(),
      },
    ]
  const words =
    ending === STUB_OPENAI_KEYS.slow
      ? Array.from({ length: 40 }, (_, i) => delta(`word${i} `))
      : [delta('Your page says so, on chapter 1.\n\nFor example:\n\n```js\nconst answer = 42\n```')]
  return [
    created,
    ...started,
    seen,
    ...words,
    { type: 'response.completed', response: responseBody(model, 'completed', { usage: usage(64) }), ...at() },
  ]
}

function translation(body: Body, ending: string): Response {
  const answer = translated(translationAsk(body.instructions, inputOf(body)[0]?.content))
  return Response.json(
    responseBody(String(body.model), 'completed', {
      output: [
        { type: 'reasoning', id: 'rs_stub', summary: [] },
        { type: 'message', id: 'msg_stub', role: 'assistant', status: 'completed', content: contentOf(ending, answer) },
      ],
      usage:
        ending === STUB_OPENAI_KEYS.cached
          ? usage(12)
          : { ...usage(12), input_tokens: 90, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } },
    }),
  )
}

async function responses(request: Request): Promise<Response> {
  const key = keyOf(request)
  if (!key.startsWith(OPENAI_VALID_PREFIX)) return invalidKey()
  const ending = Object.values(STUB_OPENAI_KEYS).find((e) => key.endsWith(e)) ?? ''
  const body = (await request.json().catch(() => null)) as Body | null
  if (!body) return apiError(400, 'invalid_request_error', null, 'body is not JSON')
  const translating = String(body.instructions).startsWith('You translate text from a book')
  const indexing = isXrayPrompt(body.instructions)
  const noting = noteKind(body.instructions)
  const problem = translating
    ? translateProblem(request, body)
    : indexing
      ? xrayProblem(request, body)
      : noting
        ? noteProblem(request, body, noting)
        : askProblem(request, body)
  if (problem) return apiError(400, 'invalid_request_error', null, `stub: unexpected request shape (${problem})`)
  stats.asked++
  const failure = endingFailure(ending)
  if (failure) return failure
  if (ending === STUB_OPENAI_KEYS.tooLong)
    return apiError(
      400,
      'invalid_request_error',
      'context_length_exceeded',
      'Your input exceeds the context window of this model.',
    )
  if (translating) return translation(body, ending)
  if (indexing) return xray(body, ending)
  if (noting) return note(body, noting, ending)
  if (failsAfterReading(body)) return apiError(429, 'requests', 'rate_limit_exceeded', 'Rate limit reached.')
  const reads = nextReads(body)
  if (reads) return sseResponse(readEvents(body, reads), 0, request.signal, () => stats.aborted++)
  return sseResponse(
    answerEvents(body, ending),
    ending === STUB_OPENAI_KEYS.slow ? 150 : 0,
    request.signal,
    () => stats.aborted++,
  )
}

/**
 * Speaks as /v1/audio/speech does: the stub's MP3, or the failure the key's ending names. It leaves out two of OpenAI's
 * voices, `shimmer` and `verse`, so a test can see a voice OpenAI doesn't have answered as gone.
 */
async function speech(request: Request): Promise<Response> {
  const key = keyOf(request)
  if (!key.startsWith(OPENAI_VALID_PREFIX)) return invalidKey()
  const body = (await request.json().catch(() => null)) as Body | null
  if (!body) return apiError(400, 'invalid_request_error', null, 'body is not JSON')
  speechBodies.push(body)
  const ending = Object.values(STUB_OPENAI_KEYS).find((e) => key.endsWith(e)) ?? ''
  const failure = endingFailure(ending)
  if (failure) return failure
  if (!SPEECH_MODELS.includes(String(body.model)))
    return apiError(404, 'invalid_request_error', 'model_not_found', `The model ${String(body.model)} does not exist`)
  if (!SPEECH_VOICES.includes(String(body.voice)))
    return Response.json(
      { error: { type: 'invalid_request_error', code: null, param: 'voice', message: 'Invalid value for voice' } },
      { status: 400, headers: RETRY_NOW },
    )
  if (body.response_format !== 'mp3' || typeof body.input !== 'string')
    return apiError(400, 'invalid_request_error', null, 'stub: unexpected speech request')
  return new Response(new Uint8Array(STUB_SPEECH_MP3), { headers: { 'content-type': 'audio/mpeg' } })
}

/** What OpenAI answers for the stub's audio, which has no speech in it, unless a test sets another. */
const NO_SPEECH: TranscriptionAnswer = () => ({ body: { text: '', languages: [], usage: { type: 'duration' } } })
const transcriptions = { seen: [] as SeenTranscription[], answer: NO_SPEECH }

/** The transcription requests the stub was sent, oldest first. */
export const stubOpenAiTranscriptions = () => [...transcriptions.seen]

/** Sets what /v1/audio/transcriptions answers to a request it takes, or puts its own answer back; forgets those seen. */
export function answerOpenAiTranscriptions(answer: TranscriptionAnswer = NO_SPEECH): void {
  transcriptions.seen = []
  transcriptions.answer = answer
}

/** Transcribes as /v1/audio/transcriptions does with gpt-transcribe: JSON with no times, and one or more languages. */
async function transcribe(request: Request): Promise<Response> {
  const key = keyOf(request)
  if (!key.startsWith(OPENAI_VALID_PREFIX)) return invalidKey()
  const bytes = new Uint8Array(await request.arrayBuffer())
  const sent = await readTranscription(bytes, request.headers.get('content-type') ?? '')
  if (!sent) return apiError(400, 'invalid_request_error', null, 'stub: not a file and its fields')
  transcriptions.seen.push(sent)
  const failure = endingFailure(Object.values(STUB_OPENAI_KEYS).find((e) => key.endsWith(e)) ?? '')
  if (failure) return failure
  if (sent.fields.model !== 'gpt-transcribe')
    return apiError(404, 'invalid_request_error', 'model_not_found', 'The model does not exist')
  if (sent.fields.response_format !== 'json' || 'language' in sent.fields || 'timestamp_granularities[]' in sent.fields)
    return apiError(400, 'invalid_request_error', null, 'stub: unexpected transcription request')
  const { status = 200, body } = await transcriptions.answer(sent, request.signal)
  return Response.json(body, { status, headers: RETRY_NOW })
}

export async function openAiStub(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  if (path.endsWith('/v1/models') && request.method === 'GET') {
    const key = keyOf(request)
    if (key.endsWith(STUB_OPENAI_KEYS.down)) return apiError(503, 'server_error', null, 'down')
    return key.startsWith(OPENAI_VALID_PREFIX) ? Response.json({ object: 'list', data: [] }) : invalidKey()
  }
  if (path.endsWith('/v1/responses') && request.method === 'POST') return responses(request)
  if (path.endsWith('/v1/audio/speech') && request.method === 'POST') return speech(request)
  if (path.endsWith('/v1/audio/transcriptions') && request.method === 'POST') return transcribe(request)
  if (path.endsWith('/stats')) return Response.json(stats)
  return new Response('not found', { status: 404 })
}

/**
 * A fetch for a test that may send to any hosted AI provider: a request to `openAiBase` reaches the OpenAI stub, one to
 * `geminiBase` (defaulting to Google's host) reaches the Gemini stub, and any other the Anthropic stub. The JSON body
 * of each POST is kept, in order, in `sent`.
 */
export function capturingAi(openAiBase: string, geminiBase = 'https://generativelanguage.googleapis.com') {
  const sent: Record<string, unknown>[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(JSON.parse(await request.clone().text()) as Record<string, unknown>)
    if (request.url.startsWith(openAiBase)) return openAiStub(request)
    if (request.url.startsWith(geminiBase)) return geminiStub(request)
    return anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}
