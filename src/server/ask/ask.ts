import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { BookContent } from '~/shared/content/schema'
import { type AiChoice, type AiModelId, type AiProvider, canStudyWith, providerOf } from '~/shared/lib/ai-models'
import { compatibleClient, compatibleErrorCode } from '../ai-endpoint/client.ts'
import { readerEndpointFetch } from '../ai-endpoint/guarded-fetch.ts'
import { type AiEndpoint, getEndpoint } from '../ai-endpoint/store.ts'
import { anthropicClient, FALLBACK_BETA } from '../anthropic.ts'
import { canUse, withApiKey, withOptionalKey } from '../api-keys.ts'
import { findPrompt } from '../ask-prompts/store.ts'
import { NO_STORE, requestIp } from '../auth.ts'
import { openTextBook, type TextBook } from '../books/book.ts'
import { getConfig } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { resolvedHighlights } from '../highlights/resolve.ts'
import { OpenAiResponseError, openAiClient, openAiErrorCode } from '../openai.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'
import { type BookText, bookText } from './book-text.ts'
import { compatibleEventMapper, compatibleMessages } from './compatible-stream.ts'
import {
  type AskHighlight,
  askMessages,
  type BookContext,
  buildContext,
  describePosition,
  highlightsForAsk,
  MAX_BOOK_TOKENS,
  OPENAI_SYSTEM_PROMPT,
  pageIndexAt,
  positionAt,
  STUDY_MIN_CHARS,
  type StudyScope,
  SYSTEM_PROMPT,
  studyScope,
} from './context.ts'
import { type AskAction, type AskInput, isStudyAction, parseAskInput } from './input.ts'
import { openAiEventMapper, openAiInput, openAiUsage } from './openai-stream.ts'
import { type AskErrorCode, type AskEvent, askErrorCode, encodeEvent, eventMapper, studyEvent } from './stream.ts'
import type { StudyBlock } from './study-format.ts'

const MAX_BODY_BYTES = 128 * 1024
const MAX_TOKENS = 16_000
const OPENAI_TIMEOUT_MS = 10 * 60_000

export type AskRefusal =
  | 'signed_out'
  | 'not_found'
  | 'no_prompt'
  | 'invalid'
  | 'too_little'
  | 'no_key'
  | 'needs_claude'
  | 'limit'
  | 'too_long'
  | 'failed'

const asks = signedInEndpoints<AskRefusal>({ maxBytes: MAX_BODY_BYTES })
const { fail: refuse } = asks

type AskParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsStreaming, 'stream'>
type OpenAiAskParams = Omit<OpenAI.Responses.ResponseCreateParamsStreaming, 'stream'>

type CompatibleAskParams = Omit<
  OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
  'stream' | 'stream_options'
>

type AskRequest =
  | { provider: 'anthropic'; params: AskParams }
  | { provider: 'openai'; params: OpenAiAskParams }
  | { provider: 'compatible'; params: CompatibleAskParams; baseUrl: string }

/** The share of a reader's endpoint's context the book may fill, leaving room for the question and the answer. */
const ENDPOINT_BOOK_SHARE = 0.7

/** What answers: a listed model, or the reader's own endpoint, with the model and context size saved with it. */
type AskTarget =
  | { provider: 'anthropic' | 'openai'; model: AiModelId }
  | { provider: 'compatible'; endpoint: AiEndpoint }

/**
 * Each provider's request for the same messages: Claude reads the book as cited documents, GPT and the reader's
 * endpoint as plain text. The endpoint's answer is kept to a quarter of its context.
 */
const ASK_REQUESTS = {
  anthropic: (model: AiModelId, messages: AskMessages): AskRequest => ({
    provider: 'anthropic',
    params: {
      model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      messages,
    },
  }),
  openai: (model: AiModelId, messages: AskMessages): AskRequest => ({
    provider: 'openai',
    params: {
      model,
      max_output_tokens: MAX_TOKENS,
      instructions: OPENAI_SYSTEM_PROMPT,
      reasoning: { effort: 'medium' },
      store: false,
      input: openAiInput(messages),
    },
  }),
  compatible: (endpoint: AiEndpoint, messages: AskMessages): AskRequest => ({
    provider: 'compatible',
    baseUrl: endpoint.baseUrl,
    params: {
      model: endpoint.model,
      max_tokens: Math.min(MAX_TOKENS, Math.floor(endpoint.contextTokens / 4)),
      messages: compatibleMessages(messages),
    },
  }),
}

const askRequest = (target: AskTarget, messages: AskMessages) =>
  target.provider === 'compatible'
    ? ASK_REQUESTS.compatible(target.endpoint, messages)
    : ASK_REQUESTS[target.provider](target.model, messages)

/** The model that answers for the reader's choice; null when they chose their endpoint and none is saved. */
async function askTarget(db: Db, userId: number, choice: AiChoice): Promise<AskTarget | null> {
  if (choice !== 'compatible') return { provider: providerOf(choice) as 'anthropic' | 'openai', model: choice }
  const endpoint = await getEndpoint(db, userId)
  return endpoint && { provider: 'compatible', endpoint }
}

type AskMessages = ReturnType<typeof askMessages>

const texts = new WeakMap<BookContent, BookText>()

function textOf(content: BookContent): BookText {
  let text = texts.get(content)
  if (!text) {
    text = bookText(content)
    texts.set(content, text)
  }
  return text
}

async function readerHighlights(
  db: Db,
  userId: number,
  book: TextBook,
  text: BookText,
  pageIndex: number,
  wholeBook: boolean,
): Promise<AskHighlight[]> {
  const views = await resolvedHighlights(db, userId, book)
  const chapterIndex = text.pages[pageIndex]?.chapterIndex ?? 0
  return highlightsForAsk(views, { chapterIndex, pageIndex }, wholeBook)
}

export interface AskOptions {
  fetch?: typeof fetch
}

/** The book a question is about, with its text as Ask reads it. */
export interface AskBook {
  found: TextBook
  text: BookText
}

/** Opens a book to ask about: one with text the reader can open, or null. */
export async function openAskBook(db: Db, userId: number, slug: string): Promise<AskBook | null> {
  const found = await openTextBook(db, userId, slug)
  return found && { found, text: textOf(await found.content()) }
}

async function askedBook({ session, db }: Gate, slug: string) {
  return (await openAskBook(db, session.userId, slug)) ?? refuse(404, 'not_found')
}

function parseQuestion(value: unknown, book: AskBook) {
  const input = parseAskInput(value)
  if (!input) return null
  const pageIndex = pageIndexAt(book.text, input.position)
  return pageIndex === null ? null : { input, pageIndex }
}

/** Why a question was refused before any call to the provider. */
export type AskPrepRefusal =
  | { refusal: 'no_prompt' | 'invalid' | 'needs_claude' | 'too_little' | 'no_key' | 'too_long'; provider: AiProvider }
  | { refusal: 'limit'; provider: AiProvider; retryAt: Date }

/** A question ready to send: everything `answer` needs but where its events go. */
export type AskJob = Omit<AnswerJob, 'signal' | 'send' | 'fetch'>

export interface AskPrep {
  book: AskBook
  input: AskInput
  pageIndex: number
  ip: string | null
  /** Added to the question's `book.asked` audit detail. */
  detail: Record<string, unknown>
}

const REFUSAL_STATUS = {
  no_prompt: 404,
  invalid: 400,
  needs_claude: 409,
  too_little: 422,
  no_key: 409,
  too_long: 413,
  limit: 429,
} as const satisfies Record<AskPrepRefusal['refusal'], number>

/**
 * Readies a question about a book, from the reader's saved prompt to the quota: it checks the model and the key,
 * builds the context up to `pageIndex` (or the whole book), and takes one unit of the reader's Ask quota, recorded as
 * `book.asked`. It answers a refusal, or the job for `answer` to run.
 */
export async function prepareAsk(
  db: Pool,
  userId: number,
  { book: { found, text }, input, pageIndex, ip, detail }: AskPrep,
): Promise<AskPrepRefusal | { refusal: null; job: AskJob }> {
  const prompt = input.prompt ? await findPrompt(db, userId, input.prompt) : null
  const model = await getAiModel(db, userId)
  const provider = providerOf(model)
  const refused = (refusal: Exclude<AskPrepRefusal['refusal'], 'limit'>) => ({ refusal, provider })
  if (input.prompt && !prompt) return refused('no_prompt')
  if (prompt && (prompt.appliesTo === 'passage') !== (input.quote !== null)) return refused('invalid')
  if (isStudyAction(input.action) && !canStudyWith(model)) return refused('needs_claude')
  const scope = isStudyAction(input.action) ? studyScope(text, pageIndex) : null
  if (scope && scope.chars < STUDY_MIN_CHARS) return refused('too_little')

  if (!(await canUse(db, userId, provider))) return refused('no_key')
  const target = await askTarget(db, userId, model)
  if (!target) return refused('no_key')

  const built = buildContext(text, pageIndex, {
    bookTitle: found.title,
    wholeBook: input.wholeBook,
    maxTokens:
      target.provider === 'compatible'
        ? Math.floor(target.endpoint.contextTokens * ENDPOINT_BOOK_SHARE)
        : MAX_BOOK_TOKENS,
  })
  if (!built.ok) return refused('too_long')
  const highlights = input.highlights ? await readerHighlights(db, userId, found, text, pageIndex, input.wholeBook) : []

  const ask = askRequest(
    target,
    askMessages({
      context: built.context,
      wholeBook: input.wholeBook,
      where: describePosition(text, pageIndex),
      question: prompt ? prompt.name : input.question,
      quote: input.quote,
      history: input.history,
      highlights,
      action: input.action,
      scope,
      prompt: prompt && { instruction: prompt.instruction },
    }),
  )

  const action = prompt ? 'prompt' : input.action
  const taken = await take(db, userId, 'ask', {
    ip,
    detail: {
      book: found.slug,
      model: target.provider === 'compatible' ? target.endpoint.model : target.model,
      provider,
      wholeBook: input.wholeBook,
      highlights: highlights.length,
      action,
      ...detail,
    },
  })
  if (!taken.ok) return { refusal: 'limit', provider, retryAt: taken.retryAt }

  return {
    refusal: null,
    job: {
      db,
      userId,
      settle: taken.settle,
      action,
      study: scope && {
        scope,
        sourceOf: (index: number | null) => {
          const at = index ?? pageIndex
          return { position: positionAt(text, at), label: text.pages[at]?.label ?? '' }
        },
      },
      request: ask,
      context: built.context,
    },
  }
}

export const handleAsk = (request: Request, slug: string, options: AskOptions = {}) =>
  asks.post(
    request,
    { log: 'ask', before: (gate) => askedBook(gate, slug), parse: parseQuestion },
    async ({ session, db, pre, input: { input, pageIndex } }) => {
      const prepared = await prepareAsk(db, session.userId, {
        book: pre,
        input,
        pageIndex,
        ip: requestIp(request),
        detail: input.spoken ? { spoken: true } : {},
      })
      if (prepared.refusal === 'limit') return refuse(429, 'limit', { retryAt: prepared.retryAt.toISOString() })
      if (prepared.refusal !== null) return refuse(REFUSAL_STATUS[prepared.refusal], prepared.refusal)
      return answerResponse(request, { ...prepared.job, fetch: options.fetch })
    },
  )

export interface AnswerJob {
  db: Db
  userId: number
  /** Adds the outcome to this question's reservation. */
  settle: (detail: object) => Promise<void>
  action: AskAction | 'prompt' | null
  study: { scope: StudyScope; sourceOf: Parameters<typeof studyEvent>[3] } | null
  request: AskRequest
  context: BookContext
  signal: AbortSignal
  fetch: typeof fetch | undefined
  send: (event: AskEvent) => void
}

function answerResponse(request: Request, job: Omit<AnswerJob, 'signal' | 'send'>): Response {
  const upstream = new AbortController()
  request.signal?.addEventListener('abort', () => upstream.abort(), { once: true })
  const encoder = new TextEncoder()
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: AskEvent) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(encodeEvent(event)))
        } catch {
          open = false
        }
      }
      void answer({ ...job, signal: upstream.signal, send }).finally(() => {
        if (!open) return
        open = false
        controller.close()
      })
    },
    cancel() {
      open = false
      upstream.abort()
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': NO_STORE,
      'x-accel-buffering': 'no',
    },
  })
}

interface Meter {
  servedBy?: string
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
}

interface Answered {
  stop: string
  blocks: readonly StudyBlock[]
}

/** The key a runner is given: the reader's endpoint may have none. */
type KeyFor<R extends AskRequest> = R extends { provider: 'compatible' } ? string | null : string

interface Runner<R extends AskRequest> {
  run: (job: AnswerJob, request: R, apiKey: KeyFor<R>, meter: Meter) => Promise<Answered>
  errorCode: (error: unknown) => Exclude<AskErrorCode, 'bad_format'> | null
}

function meterClaude(meter: Meter, message: Anthropic.Beta.BetaMessage | undefined) {
  if (!message) return
  meter.servedBy = message.model
  meter.inputTokens = message.usage.input_tokens ?? 0
  meter.cacheReadTokens = message.usage.cache_read_input_tokens ?? 0
  meter.cacheWriteTokens = message.usage.cache_creation_input_tokens ?? 0
  meter.outputTokens = message.usage.output_tokens ?? 0
}

const claude: Runner<AskRequest & { provider: 'anthropic' }> = {
  async run(job, { params }, apiKey, meter) {
    const mapper = eventMapper(job.context, { collect: job.study !== null })
    const client = anthropicClient({ apiKey, apiBase: getConfig().anthropicApiBase, fetch: job.fetch })
    const stream = client.beta.messages.stream(params, { signal: job.signal })
    let message: Anthropic.Beta.BetaMessage
    try {
      for await (const event of stream) for (const out of mapper.map(event)) job.send(out)
      message = await stream.finalMessage()
    } finally {
      meterClaude(meter, stream.currentMessage)
    }
    meterClaude(meter, message)
    return { stop: message.stop_reason ?? mapper.stop ?? 'end_turn', blocks: mapper.blocks }
  },
  errorCode: askErrorCode,
}

const gpt: Runner<AskRequest & { provider: 'openai' }> = {
  async run(job, { params }, apiKey, meter) {
    const mapper = openAiEventMapper()
    const client = openAiClient({
      apiKey,
      apiBase: getConfig().openAiApiBase,
      timeoutMs: OPENAI_TIMEOUT_MS,
      fetch: job.fetch,
    })
    try {
      const stream = await client.responses.create({ ...params, stream: true }, { signal: job.signal })
      for await (const event of stream) for (const out of mapper.map(event)) job.send(out)
    } finally {
      const response = mapper.response
      if (response) Object.assign(meter, { servedBy: response.model }, openAiUsage(response.usage))
    }
    const stop = mapper.stop()
    if (stop === null) throw new OpenAiResponseError(null)
    return { stop, blocks: [] }
  },
  errorCode: openAiErrorCode,
}

const endpointRunner: Runner<AskRequest & { provider: 'compatible' }> = {
  async run(job, { params, baseUrl }, apiKey, meter) {
    const mapper = compatibleEventMapper()
    const client = compatibleClient({ endpoint: { baseUrl }, apiKey, fetch: readerEndpointFetch() })
    try {
      const stream = await client.chat.completions.create(
        { ...params, stream: true, stream_options: { include_usage: true } },
        { signal: job.signal },
      )
      for await (const chunk of stream) for (const out of mapper.map(chunk)) job.send(out)
    } finally {
      Object.assign(meter, mapper.usage(), mapper.servedBy ? { servedBy: mapper.servedBy } : {})
    }
    const stop = mapper.stop()
    if (stop === null) throw new Error('The endpoint’s answer ended without saying why it stopped')
    return { stop, blocks: [] }
  },
  errorCode: compatibleErrorCode,
}

const RUNNERS: { [P in AiProvider]: Runner<AskRequest & { provider: P }> } = {
  anthropic: claude,
  openai: gpt,
  compatible: endpointRunner,
}

/** Asks the provider and sends each event of the answer, then settles the question's audit with the outcome. */
export async function answer(job: AnswerJob): Promise<void> {
  const runner = RUNNERS[job.request.provider] as Runner<AskRequest>
  const meter: Meter = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  let items: number | null = null
  let outcome: { stop: string } | { error: AskErrorCode | 'stopped' } | { stop: string; error: 'bad_format' }
  try {
    const run = (apiKey: string | null) => runner.run(job, job.request, apiKey, meter)
    const { stop, blocks } =
      job.request.provider === 'compatible'
        ? await withOptionalKey(job.userId, 'compatible', run, job.db)
        : await withApiKey(job.userId, job.request.provider, run, job.db)
    outcome = { stop }
    if (job.study && stop !== 'refusal') {
      const kind = job.action === 'quiz' ? 'quiz' : 'cards'
      const read = studyEvent(blocks, kind, job.study.scope.span, job.study.sourceOf)
      items = read.items
      job.send(read.event)
      if (read.items === null) outcome = { stop, error: 'bad_format' }
    }
    if (!('error' in outcome)) job.send({ type: 'done', stop })
  } catch (error) {
    const code = job.signal.aborted ? null : runner.errorCode(error)
    if (code === 'failed') logError('ask', error)
    if (code) job.send({ type: 'error', code })
    outcome = { error: code ?? 'stopped' }
  }
  try {
    await job.settle({
      servedBy: meter.servedBy ?? null,
      inputTokens: meter.inputTokens,
      cacheReadTokens: meter.cacheReadTokens,
      cacheWriteTokens: meter.cacheWriteTokens,
      outputTokens: meter.outputTokens,
      items,
      ...outcome,
    })
  } catch (error) {
    logError('ask audit', error)
  }
}
