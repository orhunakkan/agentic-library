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
import { sseResponse } from './sse-stub.ts'

/** Key endings that make the stub fail, or answer, in a given way. Valid keys start with GEMINI_VALID_PREFIX. */
export const STUB_GEMINI_KEYS = {
  rejected: 'reject',
  billing: 'nobill',
  rateLimited: 'limit',
  down: 'down',
  tooLong: 'toolong',
  refusal: 'refuse',
  midStreamError: 'break',
  slow: 'slow',
} as const

export const GEMINI_VALID_PREFIX = 'AQ.test-gemini-valid'

export const geminiKey = (ending = '') => `${GEMINI_VALID_PREFIX}-xxxxxxxxxxxxxxxx${ending || '0000'}`

const GEMINI_MODELS = ['gemini-4-carbon', 'gemini-4-neon', 'gemini-helium']

const keyOf = (request: Request) => request.headers.get('x-goog-api-key') ?? ''

const RETRY_NOW = { 'retry-after-ms': '1' }

function apiError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code: status, status: code, message } }, { status, headers: RETRY_NOW })
}

const invalidKey = () => apiError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.')

function endingFailure(ending: string): Response | null {
  switch (ending) {
    case STUB_GEMINI_KEYS.rejected:
      return apiError(403, 'PERMISSION_DENIED', 'API key not valid.')
    case STUB_GEMINI_KEYS.billing:
      return apiError(429, 'RESOURCE_EXHAUSTED', 'Billing account is not active.')
    case STUB_GEMINI_KEYS.rateLimited:
      return apiError(429, 'RESOURCE_EXHAUSTED', 'Rate limit exceeded.')
    case STUB_GEMINI_KEYS.down:
      return apiError(503, 'UNAVAILABLE', 'The service is currently unavailable.')
    case STUB_GEMINI_KEYS.tooLong:
      return apiError(400, 'INVALID_ARGUMENT', 'The input token count exceeds the maximum number of tokens allowed.')
  }
  return null
}

type Body = Record<string, unknown>

interface StepLike {
  type?: string
  content?: unknown
  signature?: string
  id?: string
  call_id?: string
  text?: string
  mime_type?: string
  data?: string
}

const stepsOf = (body: Body): StepLike[] => (Array.isArray(body.input) ? (body.input as StepLike[]) : [])

function textFromStep(step: StepLike | undefined): string {
  if (!step) return ''
  if (typeof step.text === 'string') return step.text
  if (!Array.isArray(step.content)) return ''
  return (step.content as { type?: string; text?: string }[])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .join('')
}

function firstUserText(body: Body): string {
  if (typeof body.input === 'string') return body.input
  const steps = stepsOf(body)
  if (steps[0]?.type === 'user_input') return textFromStep(steps[0])
  return steps
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .join('')
}

function lastUserText(body: Body): string {
  if (typeof body.input === 'string') return body.input
  const last = stepsOf(body).findLast((step) => step.type === 'user_input')
  return textFromStep(last)
}

const usage = (output: number) => ({
  total_input_tokens: 1_200,
  total_cached_tokens: 1_000,
  total_output_tokens: output,
  total_tokens: 1_200 + output,
})

function wholeInteraction(body: Body, ending: string, text: string, outputTokens: number): Response {
  const model = String(body.model)
  if (ending === STUB_GEMINI_KEYS.refusal) {
    return Response.json({
      id: 'int_stub',
      model,
      status: 'cancelled',
      steps: [],
      usage: usage(outputTokens),
    })
  }
  return Response.json({
    id: 'int_stub',
    model,
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
    usage: usage(outputTokens),
  })
}

function geminiSse(events: Record<string, unknown>[], delayMs: number, signal: AbortSignal): Response {
  const streamEvents = events.map((event) => ({ ...event, type: String(event.event_type) }))
  return sseResponse(streamEvents, delayMs, signal, () => {})
}

function seenLine(body: Body): string {
  const first = firstUserText(body)
  const pages = first.match(/(?:^|\n)(Chapter \d+: [^\n]+, page \d+|Page \d+)\n\n/g)?.length ?? 0
  return `Gemini can see ${pages} pages of the book${sentBesidesTheBook(lastUserText(body))}`
}

function nextReads(body: Body): string[] | null {
  const gen = body.generation_config as { tool_choice?: string } | undefined
  if (!Array.isArray(body.tools) || gen?.tool_choice !== 'auto') return null
  const rounds = stepsOf(body).filter((step) => step.type === 'thought').length
  return wantedReads(lastUserText(body))[rounds] ?? null
}

function failsAfterReading(body: Body): boolean {
  return lastUserText(body).includes('then fail') && stepsOf(body).some((step) => step.type === 'function_result')
}

function readEvents(body: Body, paths: string[]): Record<string, unknown>[] {
  const model = String(body.model)
  const round = stepsOf(body).filter((step) => step.type === 'thought').length + 1
  const text = `Reading ${paths.join(' and ')}.`
  const events: Record<string, unknown>[] = [
    { event_type: 'interaction.created', interaction: { id: `int_${round}`, status: 'in_progress', model } },
    { event_type: 'step.start', index: 0, step: { type: 'thought' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: `sig_stub_${round}` } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text } },
    { event_type: 'step.stop', index: 1 },
  ]
  paths.forEach((path, i) => {
    const index = i + 2
    events.push(
      {
        event_type: 'step.start',
        index,
        step: { type: 'function_call', id: `call_stub_${round}_${i}`, name: 'read_file', arguments: {} },
      },
      {
        event_type: 'step.delta',
        index,
        delta: { type: 'arguments_delta', arguments: JSON.stringify({ path }) },
      },
      { event_type: 'step.stop', index },
    )
  })
  events.push({
    event_type: 'interaction.completed',
    interaction: { id: `int_${round}`, status: 'requires_action', model, usage: usage(20) },
  })
  return events
}

function answerEvents(body: Body, ending: string): Record<string, unknown>[] {
  const model = String(body.model)
  const created = { event_type: 'interaction.created', interaction: { id: 'int_stub', status: 'in_progress', model } }
  if (ending === STUB_GEMINI_KEYS.refusal) {
    return [
      created,
      {
        event_type: 'interaction.completed',
        interaction: { id: 'int_stub', status: 'cancelled', model, usage: usage(8) },
      },
    ]
  }
  const kind = requestKind(lastUserText(body))
  if (isStudyRequest(kind)) {
    const json = studyJson(kind, firstUserText(body))
    const half = Math.floor(json.length / 2)
    return [
      created,
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: json.slice(0, half) } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: json.slice(half) } },
      { event_type: 'step.stop', index: 0 },
      {
        event_type: 'interaction.completed',
        interaction: { id: 'int_stub', status: 'completed', model, usage: usage(64) },
      },
    ]
  }
  const seen = { event_type: 'step.delta', index: 0, delta: { type: 'text', text: seenLine(body) } }
  if (ending === STUB_GEMINI_KEYS.midStreamError) {
    return [
      created,
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      seen,
      { event_type: 'error', error: { code: 'internal', message: 'The server had an error' } },
    ]
  }
  const words =
    ending === STUB_GEMINI_KEYS.slow
      ? Array.from({ length: 40 }, (_, i) => ({
          event_type: 'step.delta',
          index: 0,
          delta: { type: 'text', text: `word${i} ` },
        }))
      : [
          {
            event_type: 'step.delta',
            index: 0,
            delta: {
              type: 'text',
              text: 'Your page says so, on chapter 1.\n\nFor example:\n\n```js\nconst answer = 42\n```',
            },
          },
        ]
  return [
    created,
    { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
    seen,
    ...words,
    { event_type: 'step.stop', index: 0 },
    {
      event_type: 'interaction.completed',
      interaction: { id: 'int_stub', status: 'completed', model, usage: usage(64) },
    },
  ]
}

async function interactions(request: Request): Promise<Response> {
  const key = keyOf(request)
  if (!key.startsWith(GEMINI_VALID_PREFIX)) return invalidKey()
  const ending = Object.values(STUB_GEMINI_KEYS).find((e) => key.endsWith(e)) ?? ''
  const body = (await request.json().catch(() => null)) as Body | null
  if (!body) return apiError(400, 'INVALID_ARGUMENT', 'body is not JSON')
  if (!GEMINI_MODELS.includes(String(body.model))) return apiError(400, 'INVALID_ARGUMENT', 'unknown model')
  if (body.store !== false) return apiError(400, 'INVALID_ARGUMENT', 'expected store: false')
  const failure = endingFailure(ending)
  if (failure) return failure

  const system = String(body.system_instruction ?? '')
  if (system.startsWith('You translate text from a book')) {
    const answer = translated(translationAsk(system, firstUserText(body)))
    return wholeInteraction(body, ending, answer, 12)
  }
  if (isXrayPrompt(system)) {
    return wholeInteraction(body, ending, xrayJson(firstUserText(body)), 300)
  }
  const noting: NoteKind | null = noteKind(system)
  if (noting) {
    const parts = stepsOf(body)
    const image = parts.some((part) => part.type === 'image' && part.mime_type === 'image/png' && Boolean(part.data))
    const text = firstUserText(body)
    return wholeInteraction(body, ending, noteAnswer(noting, { image, text }), 20)
  }
  if (failsAfterReading(body)) return apiError(429, 'RESOURCE_EXHAUSTED', 'Rate limit exceeded.')
  const reads = nextReads(body)
  if (reads) return geminiSse(readEvents(body, reads), 0, request.signal)
  return geminiSse(answerEvents(body, ending), ending === STUB_GEMINI_KEYS.slow ? 150 : 0, request.signal)
}

export async function geminiStub(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  if (path.endsWith('/v1/models') && request.method === 'GET') {
    const key = keyOf(request)
    if (key.endsWith(STUB_GEMINI_KEYS.down)) return apiError(503, 'UNAVAILABLE', 'down')
    return key.startsWith(GEMINI_VALID_PREFIX) ? Response.json({ models: [] }) : invalidKey()
  }
  if (path.endsWith('/v1/interactions') && request.method === 'POST') return interactions(request)
  return new Response('not found', { status: 404 })
}
