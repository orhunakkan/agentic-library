import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  isXrayPrompt,
  NOTE_SCHEMAS,
  type NoteKind,
  noteAnswer,
  noteKind,
  requestKind,
  sentBesidesTheBook,
  studyJson,
  translated,
  translationAsk,
  xrayJson,
} from './prompt-stub.ts'
import { readTranscription, type TranscriptionAnswer, WHISPER_ANSWER } from './transcription.ts'

/** The key the stub's keyed paths take. Its other paths need none, as a local Ollama doesn't. */
export const STUB_ENDPOINT_KEY = 'sk-stub-endpoint-key-0042'

/** The models the stub lists at /models. */
export const STUB_ENDPOINT_MODELS = ['stub-llama', 'stub-qwen'] as const

/**
 * Model names that make /chat/completions answer in a given way; any other name answers normally. `long` stops at
 * max_tokens, `filtered` is stopped by a content filter, `quiet` leaves usage out, `down` answers 503, `slow` streams
 * 40 words 150 ms apart, and `cut` ends the stream without saying why it stopped.
 */
export const STUB_ENDPOINT_BEHAVIOURS = {
  long: 'stub-long',
  filtered: 'stub-filtered',
  quiet: 'stub-quiet',
  down: 'stub-down',
  slow: 'stub-slow',
  cut: 'stub-cut',
  /** Answers 400 to a JSON schema, as servers that can't follow one do, and a quiz to any JSON object, fenced. */
  objectOnly: 'stub-object-only',
  /** Answers a quiz that is valid JSON, padded with 300 KB of spaces. */
  padded: 'stub-padded',
  /** Answers 422 with the messages it was sent in its body, as FastAPI servers do. */
  echo: 'stub-echo',
  /** Answers 400 to a message with an image, as a model that can't read images does. */
  noImages: 'stub-no-images',
  /** Drops any image it is sent and answers as if none came, as some servers do for a text-only model. */
  blind: 'stub-blind',
} as const

/** The voices the stub lists at /audio/voices and speaks in, as Kokoro-FastAPI names them. */
export const STUB_ENDPOINT_VOICES = ['af_heart', 'am_michael'] as const

const MP3 = readFileSync(new URL('../fixtures/audio/chapter-1.mp3', import.meta.url))

export interface SeenRequest {
  method: string
  path: string
  authorization: string | null
  body: unknown
}

/**
 * An OpenAI-compatible server on 127.0.0.1, which a reader's endpoint is called through the guarded fetch, as a real
 * one would be. Its paths choose how it behaves: `/v1` needs no key, `/keyed/v1` needs STUB_ENDPOINT_KEY, `/redirect/v1`
 * answers 302, `/broken/v1` answers 500, and `/silent/v1` has no voice list, as a server other than Kokoro-FastAPI.
 */
export interface CompatibleStub {
  /** The base URL that needs no key, as a reader would save it. */
  base: string
  keyed: string
  redirecting: string
  broken: string
  silent: string
  /** Every request the stub was sent, oldest first. A transcription's `body` is a `SeenTranscription`. */
  seen: SeenRequest[]
  /** What /audio/transcriptions answers: WHISPER_ANSWER, as whisper.cpp would, unless a test sets another. */
  transcribe: TranscriptionAnswer
  close: () => Promise<void>
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const bytes = Buffer.concat(chunks)
  const type = req.headers['content-type'] ?? ''
  if (type.startsWith('multipart/form-data')) return readTranscription(bytes, type)
  const text = bytes.toString('utf8')
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

const refused = (res: ServerResponse) =>
  json(res, 401, { error: { message: 'Invalid API key', type: 'invalid_request_error', code: 'invalid_api_key' } })

const badRequest = (res: ServerResponse, message: string) =>
  json(res, 400, { error: { message, type: 'invalid_request_error' } })

type Message = { role: string; content: unknown }
type Body = {
  model?: unknown
  messages?: Message[]
  stream?: unknown
  response_format?: { type?: string; json_schema?: { name?: string; strict?: boolean } }
}

const textOf = (content: unknown) => (typeof content === 'string' ? content : '')

/** JSON as the model writes it: fenced when the request asked for a JSON object rather than a schema. */
const asWritten = (chat: Body, answer: string) =>
  chat.response_format?.type === 'json_object' ? `\`\`\`json\n${answer}\n\`\`\`` : answer

/** What the model was sent of the book: how many pages, and whether earlier ones were left out. */
function seenLine(messages: Message[]): string {
  const book = textOf(messages.find((m) => m.role === 'user')?.content)
  const pages = book.match(/(?:^|\n)(Chapter \d+: [^\n]+, page \d+|Page \d+)\n\n/g)?.length ?? 0
  const leftOut = book.includes('(earlier pages left out)') ? 'Earlier pages left out. ' : ''
  return `Your model can see ${pages} pages of the book${sentBesidesTheBook(messages.at(-1)?.content)}${leftOut}`
}

const chunk = (model: string, delta: object, finish: string | null) => ({
  id: 'chatcmpl-stub',
  object: 'chat.completion.chunk',
  created: 1_790_000_000,
  model,
  choices: [{ index: 0, delta, finish_reason: finish }],
})

const USAGE = { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 }

async function streamAnswer(req: IncomingMessage, res: ServerResponse, body: Body): Promise<void> {
  const model = String(body.model)
  const messages = body.messages ?? []
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  let open = true
  req.on('close', () => {
    open = false
  })
  const send = (data: unknown) => open && res.write(`data: ${JSON.stringify(data)}\n\n`)
  send(chunk(model, { role: 'assistant', content: '' }, null))
  const kind = requestKind(messages.at(-1)?.content)
  if (kind === 'quiz' || kind === 'flashcards') {
    const json = studyJson(kind, messages.find((m) => m.role === 'user')?.content)
    const padding = model === STUB_ENDPOINT_BEHAVIOURS.padded ? ' '.repeat(300 * 1024) : ''
    send(chunk(model, { content: `${padding}${asWritten(body, json)}` }, 'stop'))
  } else send(chunk(model, { content: seenLine(messages) }, null))
  if (model === STUB_ENDPOINT_BEHAVIOURS.slow)
    for (let i = 0; i < 40 && open; i++) {
      send(chunk(model, { content: `word${i} ` }, null))
      await new Promise((done) => setTimeout(done, 150))
    }
  const finish =
    model === STUB_ENDPOINT_BEHAVIOURS.long
      ? 'length'
      : model === STUB_ENDPOINT_BEHAVIOURS.filtered
        ? 'content_filter'
        : 'stop'
  if (model !== STUB_ENDPOINT_BEHAVIOURS.cut && !kind?.match(/^(quiz|flashcards)$/))
    send(chunk(model, { content: 'From your own model.' }, finish))
  const usage = (body as { stream_options?: { include_usage?: unknown } }).stream_options?.include_usage
  if (usage === true && model !== STUB_ENDPOINT_BEHAVIOURS.quiet)
    send({ ...chunk(model, {}, null), choices: [], usage: USAGE })
  if (open) res.end('data: [DONE]\n\n')
}

function completion(res: ServerResponse, body: Body): void {
  const model = String(body.model)
  const messages = body.messages ?? []
  const answer = translated(translationAsk(messages[0]?.content, messages.at(-1)?.content))
  const finish = model === STUB_ENDPOINT_BEHAVIOURS.filtered ? 'content_filter' : 'stop'
  json(res, 200, {
    id: 'chatcmpl-stub',
    object: 'chat.completion',
    created: 1_790_000_000,
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: finish === 'stop' ? answer : '' },
        finish_reason: finish,
      },
    ],
    ...(model === STUB_ENDPOINT_BEHAVIOURS.quiet ? {} : { usage: USAGE }),
  })
}

/** A whole answer to a request for JSON, not streamed: `answer`, as the model writes it. */
function jsonCompletion(res: ServerResponse, chat: Body, answer: string): void {
  json(res, 200, {
    id: 'chatcmpl-stub',
    object: 'chat.completion',
    created: 1_790_000_000,
    model: String(chat.model),
    choices: [{ index: 0, message: { role: 'assistant', content: asWritten(chat, answer) }, finish_reason: 'stop' }],
    usage: USAGE,
  })
}

/** Why a quiz or flashcards request isn't one the stub takes, or null when it is. */
function studyProblem(body: Body): string | null {
  const kind = requestKind(body.messages?.at(-1)?.content)
  if (kind !== 'quiz' && kind !== 'flashcards') return null
  const format = body.response_format
  if (body.model === STUB_ENDPOINT_BEHAVIOURS.objectOnly && format?.type === 'json_schema')
    return 'response_format json_schema is not supported by this model'
  if (format?.type === 'json_object')
    return textOf(body.messages?.at(-1)?.content).includes('follows this JSON schema')
      ? null
      : 'stub: no schema in prompt'
  const named = format?.json_schema?.name === (kind === 'quiz' ? 'quiz' : 'flashcards')
  return format?.type === 'json_schema' && format.json_schema?.strict === true && named ? null : 'stub: no JSON schema'
}

/** Why an X-Ray request isn't one the stub takes, or null when it is. */
function xrayProblem(chat: Body): string | null {
  const format = chat.response_format
  if (chat.stream === true) return 'stub: X-Ray is not streamed'
  if (format?.type === 'json_object')
    return textOf(chat.messages?.at(-1)?.content).includes('follows this JSON schema')
      ? null
      : 'stub: no schema in prompt'
  if (chat.model === STUB_ENDPOINT_BEHAVIOURS.objectOnly)
    return 'response_format json_schema is not supported by this model'
  const named = format?.json_schema?.name === 'xray' && format.json_schema.strict === true
  return format?.type === 'json_schema' && named ? null : 'stub: no JSON schema'
}

/**
 * Answers an X-Ray request, not streamed: the stub's JSON to the strict `xray` schema, or, from `objectOnly`, a 400 to
 * the schema and the JSON fenced to a JSON object request that carries the schema in its message.
 */
function xray(res: ServerResponse, chat: Body): void {
  const problem = xrayProblem(chat)
  if (problem) {
    badRequest(res, problem)
    return
  }
  jsonCompletion(res, chat, xrayJson(textOf(chat.messages?.at(-1)?.content)))
}

/** What a note request's user message holds: its text, and whether an image came with it. */
function noteSent(chat: Body): { image: boolean; text: string } {
  const content = chat.messages?.at(-1)?.content
  if (!Array.isArray(content)) return { image: false, text: textOf(content) }
  const parts = content as { type?: string; text?: string; image_url?: { url?: string } }[]
  return {
    image: parts.some((part) => part.type === 'image_url' && part.image_url?.url?.startsWith('data:image/png')),
    text: parts.map((part) => part.text ?? '').join(''),
  }
}

/** Why a note request isn't one the stub takes: not streamed, and the strict schema, or the schema in the message. */
function noteProblem(chat: Body, kind: NoteKind, text: string): string | null {
  const format = chat.response_format
  if (chat.stream === true) return 'stub: notes are not streamed'
  if (kind === 'summary') return format ? 'stub: a summary has no schema' : null
  if (format?.type === 'json_object')
    return text.includes('follows this JSON schema') ? null : 'stub: no schema in prompt'
  if (chat.model === STUB_ENDPOINT_BEHAVIOURS.objectOnly)
    return 'response_format json_schema is not supported by this model'
  const named = format?.json_schema?.name === NOTE_SCHEMAS[kind]
  return format?.type === 'json_schema' && format.json_schema?.strict === true && named ? null : 'stub: no JSON schema'
}

/**
 * Answers a note request, not streamed: a 400 to an image from `noImages`, a read that saw nothing from `blind`, and
 * from `objectOnly` a 400 to the schema and the answer fenced to a JSON object request.
 */
function note(res: ServerResponse, chat: Body, kind: NoteKind): void {
  const sent = noteSent(chat)
  if (sent.image && chat.model === STUB_ENDPOINT_BEHAVIOURS.noImages) {
    badRequest(res, 'model does not support image input')
    return
  }
  const problem = noteProblem(chat, kind, sent.text)
  if (problem) {
    badRequest(res, problem)
    return
  }
  const answer = noteAnswer(kind, { ...sent, image: sent.image && chat.model !== STUB_ENDPOINT_BEHAVIOURS.blind })
  jsonCompletion(res, chat, answer)
}

/**
 * Speaks as Kokoro-FastAPI does: MP3 in one of its voices, or a mix of them such as `af_heart(2)+am_michael(1)`, and a
 * 400 naming a voice it doesn't have.
 */
function speech(res: ServerResponse, body: unknown): void {
  const asked = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const voices = String(asked.voice)
    .split('+')
    .map((v) => v.replace(/\(\d+\)$/, ''))
  const unknown = voices.find((v) => !(STUB_ENDPOINT_VOICES as readonly string[]).includes(v))
  if (asked.model === STUB_ENDPOINT_BEHAVIOURS.down)
    json(res, 503, { error: { message: 'The model is loading', type: 'server_error', code: null } })
  else if (unknown !== undefined)
    json(res, 400, { detail: { error: 'validation_error', message: `Voice '${unknown}' not found` } })
  else if (asked.response_format !== 'mp3' || typeof asked.input !== 'string')
    json(res, 400, { error: { message: 'stub: unexpected speech request' } })
  else {
    res.writeHead(200, { 'content-type': 'audio/mpeg' })
    res.end(MP3)
  }
}

/** Transcribes as `stub.transcribe` says, and a body that isn't a file and its fields is a 400, as whisper.cpp's is. */
async function transcribe(stub: CompatibleStub, res: ServerResponse, body: unknown): Promise<void> {
  if (typeof body !== 'object' || body === null || !('file' in body)) {
    json(res, 400, { error: "no 'file' field in the request" })
    return
  }
  const hungUp = new AbortController()
  res.on('close', () => hungUp.abort())
  const { status = 200, body: answer } = await stub.transcribe(
    body as Parameters<TranscriptionAnswer>[0],
    hungUp.signal,
  )
  if (!res.destroyed) json(res, status, answer)
}

async function handle(req: IncomingMessage, res: ServerResponse, rest: string, body: unknown): Promise<void> {
  if (rest === '/audio/speech' && req.method === 'POST') speech(res, body)
  else if (rest === '/audio/voices' && req.method === 'GET') json(res, 200, { voices: STUB_ENDPOINT_VOICES })
  else if (rest === '/models' && req.method === 'GET')
    json(res, 200, { object: 'list', data: STUB_ENDPOINT_MODELS.map((id) => ({ id, object: 'model' })) })
  else if (rest === '/chat/completions' && req.method === 'POST') {
    const chat = (typeof body === 'object' && body !== null ? body : {}) as Body
    const noteRequest = noteKind(chat.messages?.[0]?.content)
    if (chat.model === STUB_ENDPOINT_BEHAVIOURS.down)
      json(res, 503, { error: { message: 'The model is loading', type: 'server_error', code: null } })
    else if (chat.model === STUB_ENDPOINT_BEHAVIOURS.echo)
      json(res, 422, { detail: [{ type: 'value_error', msg: 'unprocessable', input: chat.messages }] })
    else if (noteRequest) note(res, chat, noteRequest)
    else if (isXrayPrompt(chat.messages?.[0]?.content)) xray(res, chat)
    else if (studyProblem(chat))
      json(res, 400, { error: { message: studyProblem(chat), type: 'invalid_request_error' } })
    else if (chat.stream === true) await streamAnswer(req, res, chat)
    else completion(res, chat)
  } else json(res, 404, { error: { message: 'not found' } })
}

export async function startCompatibleStub(): Promise<CompatibleStub> {
  const seen: SeenRequest[] = []
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://stub').pathname
    const body = await bodyOf(req)
    seen.push({ method: req.method ?? '', path, authorization: req.headers.authorization ?? null, body })
    const [, prefix = '', rest = ''] = /^(\/[a-z]+)?\/v1(\/.*)$/.exec(path) ?? []
    if (prefix === '/redirect') {
      res.writeHead(302, { location: `/v1${rest}` })
      res.end()
    } else if (prefix === '/broken') json(res, 500, { error: { message: 'stub is broken' } })
    else if (prefix === '/keyed' && req.headers.authorization !== `Bearer ${STUB_ENDPOINT_KEY}`) refused(res)
    else if (prefix === '/silent' && rest === '/audio/voices') json(res, 404, { detail: 'Not Found' })
    else if (prefix !== '' && prefix !== '/keyed' && prefix !== '/silent')
      json(res, 404, { error: { message: 'not found' } })
    else if (rest === '/audio/transcriptions' && req.method === 'POST') await transcribe(stub, res, body)
    else await handle(req, res, rest, body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const stub: CompatibleStub = {
    base: `${origin}/v1`,
    keyed: `${origin}/keyed/v1`,
    redirecting: `${origin}/redirect/v1`,
    broken: `${origin}/broken/v1`,
    silent: `${origin}/silent/v1`,
    seen,
    transcribe: () => ({ body: WHISPER_ANSWER }),
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
  return stub
}
