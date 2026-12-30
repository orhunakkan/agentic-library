import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import type { Interactions } from '@google/genai'
import type OpenAI from 'openai'
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems'
import { type CitationLink, citationMarker, cleanModelText } from '~/shared/ask/events'
import type { ListeningBasis } from '~/shared/audiobooks/listening-place'
import type { BookContent } from '~/shared/content/schema'
import { type AiModelId, type AiProvider, providerOf } from '~/shared/lib/ai-models'
import { type AiTarget, modelOf, resolveAiTarget, withTargetKey } from '../ai-call.ts'
import {
  compatibleClient,
  compatibleErrorCode,
  endpointFailure,
  refusesResponseFormat,
  schemaInstruction,
} from '../ai-endpoint/client.ts'
import { readerEndpointFetch } from '../ai-endpoint/guarded-fetch.ts'
import { anthropicClient, FALLBACK_BETA } from '../anthropic.ts'
import { findPrompt } from '../ask-prompts/store.ts'
import { NO_STORE, requestIp } from '../auth.ts'
import { type Book, openTextBook, type TextBook } from '../books/book.ts'
import { getConfig } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { GeminiResponseError, geminiClient, geminiErrorCode } from '../gemini.ts'
import { resolvedHighlights } from '../highlights/resolve.ts'
import { OpenAiResponseError, openAiClient, openAiErrorCode } from '../openai.ts'
import { databaseTime, saveGuide } from '../quizzes/guides.ts'
import { missedIn, missedInBook } from '../quizzes/missed.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'
import { type BookText, bookText } from './book-text.ts'
import { compatibleEventMapper, compatibleMessages } from './compatible-stream.ts'
import {
  type AskHighlight,
  type AskMessagesInput,
  askMessages,
  type BookContext,
  buildContext,
  CHARS_PER_TOKEN,
  charsBesidesBook,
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
import { geminiEventMapper, geminiInput, geminiUsage } from './gemini-stream.ts'
import { type AskAction, type AskInput, askedAloud, isStudyAction, parseAskInput } from './input.ts'
import { openAiEventMapper, openAiInput, openAiUsage } from './openai-stream.ts'
import { type AskErrorCode, type AskEvent, askErrorCode, encodeEvent, eventMapper, studyEvent } from './stream.ts'
import { readStudy, type StudyKind, type StudyRead } from './study-format.ts'
import { parseStudyAnswer, readStudyJson, STUDY_SCHEMAS } from './study-json.ts'

export const MAX_BODY_BYTES = 128 * 1024
const MAX_TOKENS = 16_000
const OPENAI_TIMEOUT_MS = 10 * 60_000

export type AskRefusal =
  | 'signed_out'
  | 'not_found'
  | 'no_prompt'
  | 'invalid'
  | 'too_little'
  | 'no_key'
  | 'limit'
  | 'too_long'
  | 'failed'

const asks = signedInEndpoints<AskRefusal>({ maxBytes: MAX_BODY_BYTES })
const { fail: refuse } = asks

type AskParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsStreaming, 'stream'>
type OpenAiAskParams = Omit<OpenAI.Responses.ResponseCreateParamsStreaming, 'stream'>
type GeminiAskParams = Omit<Interactions.CreateModelInteractionParamsStreaming, 'stream'>

type CompatibleAskParams = Omit<
  OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
  'stream' | 'stream_options'
>

type AskRequest =
  | { provider: 'anthropic'; params: AskParams }
  | { provider: 'openai'; params: OpenAiAskParams }
  | { provider: 'gemini'; params: GeminiAskParams }
  | { provider: 'compatible'; params: CompatibleAskParams; baseUrl: string }

/** The share of a reader's endpoint's context the book may fill, leaving room for the question and the answer. */
const ENDPOINT_BOOK_SHARE = 0.7

type EndpointTarget = Extract<AiTarget, { provider: 'compatible' }>['endpoint']

/** The system prompts a question is asked with: Claude's, which cites, and the one for models that can't. */
export interface AskPrompts {
  claude: string
  openai: string
}

const BOOK_PROMPTS: AskPrompts = { claude: SYSTEM_PROMPT, openai: OPENAI_SYSTEM_PROMPT }

/**
 * Each provider's request for the same messages: Claude reads the book as cited documents, GPT and the reader's
 * endpoint as plain text. The endpoint's answer is kept to a quarter of its context.
 */
const ASK_REQUESTS = {
  anthropic: (
    model: AiModelId,
    messages: AskMessages,
    _study: StudyKind | null,
    prompts: AskPrompts = BOOK_PROMPTS,
  ): AskRequest => ({
    provider: 'anthropic',
    params: {
      model,
      max_tokens: MAX_TOKENS,
      system: prompts.claude,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      messages,
    },
  }),
  openai: (
    model: AiModelId,
    messages: AskMessages,
    study: StudyKind | null,
    prompts: AskPrompts = BOOK_PROMPTS,
  ): AskRequest => ({
    provider: 'openai',
    params: {
      model,
      max_output_tokens: MAX_TOKENS,
      instructions: prompts.openai,
      reasoning: { effort: 'medium' },
      store: false,
      input: openAiInput(messages),
      ...(study ? { text: { format: { type: 'json_schema', ...STUDY_SCHEMAS[study], strict: true } } } : {}),
    },
  }),
  gemini: (
    model: AiModelId,
    messages: AskMessages,
    study: StudyKind | null,
    prompts: AskPrompts = BOOK_PROMPTS,
  ): AskRequest => ({
    provider: 'gemini',
    params: {
      model,
      system_instruction: prompts.openai,
      store: false,
      input: geminiInput(messages),
      generation_config: { max_output_tokens: MAX_TOKENS, thinking_level: 'medium' },
      ...(study
        ? { response_format: { type: 'text', mime_type: 'application/json', schema: STUDY_SCHEMAS[study].schema } }
        : {}),
    },
  }),
  compatible: (endpoint: EndpointTarget, messages: AskMessages, study: StudyKind | null): AskRequest => ({
    provider: 'compatible',
    baseUrl: endpoint.baseUrl,
    params: {
      model: endpoint.model,
      max_tokens: Math.min(MAX_TOKENS, Math.floor(endpoint.contextTokens / 4)),
      messages: compatibleMessages(messages),
      ...(study
        ? { response_format: { type: 'json_schema', json_schema: { ...STUDY_SCHEMAS[study], strict: true } } }
        : {}),
    },
  }),
}

const NO_BOOK: BookContext = { documents: [], table: [], chars: 0, estimatedTokens: 0 }

/**
 * How much of the book the reader's endpoint is sent: 70% of its context, less what the question sends besides the
 * book (the history, the passage, the highlights and the request), so the whole prompt fits. Its answer gets a quarter.
 */
function endpointBookTokens(endpoint: EndpointTarget, asked: Omit<AskMessagesInput, 'context'>): number {
  const besides = Math.ceil(charsBesidesBook(askMessages({ ...asked, context: NO_BOOK })) / CHARS_PER_TOKEN)
  return Math.floor(endpoint.contextTokens * ENDPOINT_BOOK_SHARE) - besides
}

/** A question to Claude, GPT or Gemini, with its own system prompts and nothing to study: what repository Ask sends. */
export const modelRequest = (
  provider: 'anthropic' | 'openai' | 'gemini',
  model: AiModelId,
  messages: AskMessages,
  prompts: AskPrompts,
): AskRequest => ASK_REQUESTS[provider](model, messages, null, prompts)

const askRequest = (target: AiTarget, messages: AskMessages, study: StudyKind | null) =>
  target.provider === 'compatible'
    ? ASK_REQUESTS.compatible(target.endpoint, messages, study)
    : ASK_REQUESTS[target.provider](target.model, messages, study)

type AskMessages = ReturnType<typeof askMessages>

/**
 * A book's text for Ask, made once per loaded book. Two processes: safe, as it is derived from that book object alone.
 */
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

/** The book a question is about, with its text as Ask reads it: a text book's, or an audiobook's transcript. */
export interface AskBook {
  found: Pick<Book, 'slug' | 'ref' | 'title'>
  text: BookText
  /** The text book itself, whose highlights a question can send; an audiobook has none. */
  textBook?: TextBook
}

export type AskTextBook = AskBook & { textBook: TextBook }

/** Opens a book to ask about: one with text the reader can open, or null. */
export async function openAskBook(db: Db, userId: number, slug: string): Promise<AskTextBook | null> {
  const found = await openTextBook(db, userId, slug)
  return found && { found, text: textOf(await found.content()), textBook: found }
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
  | { refusal: 'no_prompt' | 'invalid' | 'too_little' | 'no_key' | 'too_long'; provider: AiProvider }
  | { refusal: 'limit'; provider: AiProvider; retryAt: Date }

/** A question ready to send: everything `answer` needs but where its events go. */
export type AskJob = Omit<AnswerJob, 'signal' | 'send' | 'fetch'>

export interface AskPrep {
  book: AskBook
  /** The question. Where the reader is comes as `pageIndex`, so its position isn't read. */
  input: Omit<AskInput, 'position'>
  pageIndex: number
  /** Asked in the audiobook player: the listener's place in words, and how it was found. */
  heard?: { where: string; basis: ListeningBasis }
  ip: string | null
  /** Added to the question's `book.asked` audit detail. */
  detail: Record<string, unknown>
}

const REFUSAL_STATUS = {
  no_prompt: 404,
  invalid: 400,
  too_little: 422,
  no_key: 409,
  too_long: 413,
  limit: 429,
} as const satisfies Record<AskPrepRefusal['refusal'], number>

/** Which structured study output the model should return, or null for ordinary prose answers. */
function studyKindOf(action: AskAction | null, mixed: boolean, scope: StudyScope | null): StudyKind | null {
  if (!scope) return null
  if (action !== 'quiz') return 'cards'
  return mixed ? 'mixed' : 'quiz'
}

/** Builds the study-output reader attached to a quiz or flashcards job, or null for prose answers. */
function buildStudyJob(
  studyKind: StudyKind | null,
  scope: StudyScope | null,
  text: BookText,
  studyPage: number,
): AnswerJob['study'] {
  if (!scope || !studyKind) return null
  return {
    scope,
    kind: studyKind,
    sourceOf: (index: number | null) => {
      const at = index ?? studyPage
      return { position: positionAt(text, at), label: text.pages[at]?.label ?? '' }
    },
    readJson: (value: unknown) => readStudyJson(value, studyKind, text, scope, studyPage),
  }
}

interface AskPrerequisites {
  prompt: Awaited<ReturnType<typeof findPrompt>>
  followUp: Awaited<ReturnType<typeof missedIn>>
  writtenAt: Date | null
  guide: Awaited<ReturnType<typeof missedInBook>> | null
  studyPage: number
  scope: StudyScope | null
}

/** Validates saved-prompt, follow-up, study-guide and study-scope prerequisites in refusal-precedence order. */
async function resolvePrerequisites(
  db: Db,
  userId: number,
  { book: { found, text }, input, pageIndex }: Pick<AskPrep, 'book' | 'input' | 'pageIndex'>,
): Promise<{ ok: true; value: AskPrerequisites } | { ok: false; refusal: 'no_prompt' | 'invalid' | 'too_little' }> {
  const prompt = input.prompt ? await findPrompt(db, userId, input.prompt) : null
  if (input.prompt && !prompt) return { ok: false, refusal: 'no_prompt' }
  if (prompt && (prompt.appliesTo === 'passage') !== (input.quote !== null)) return { ok: false, refusal: 'invalid' }
  const followUp = input.followUp ? await missedIn(db, userId, text, found.ref, input.followUp, pageIndex) : null
  if (input.followUp && !followUp) return { ok: false, refusal: 'invalid' }
  const writtenAt = input.action === 'guide' ? await databaseTime(db) : null
  const guide = writtenAt && (await missedInBook(db, userId, text, found.ref, pageIndex))
  if (guide?.length === 0) return { ok: false, refusal: 'invalid' }
  /** A follow-up is drawn from the pages its first quiz covered; the book still goes up to the reader's page. */
  const studyPage = followUp?.pageIndex ?? pageIndex
  const scope = isStudyAction(input.action) ? studyScope(text, studyPage) : null
  if (scope && scope.chars < STUDY_MIN_CHARS) return { ok: false, refusal: 'too_little' }
  return { ok: true, value: { prompt, followUp, writtenAt, guide, studyPage, scope } }
}

/** Assembles the book context and provider request, or null when the book exceeds the model's budget. */
function buildAskRequest(
  target: AiTarget,
  prep: Pick<AskPrep, 'book' | 'input' | 'pageIndex' | 'heard'>,
  prereqs: Pick<AskPrerequisites, 'prompt' | 'followUp' | 'guide' | 'scope'>,
  highlights: AskHighlight[],
  studyKind: StudyKind | null,
): { request: AskRequest; context: BookContext } | null {
  const {
    book: { found, text },
    input,
    pageIndex,
    heard,
  } = prep
  const { prompt, followUp, guide, scope } = prereqs
  const asked = {
    wholeBook: input.wholeBook,
    where: heard?.where ?? describePosition(text, pageIndex),
    heard: heard?.basis,
    question: prompt ? prompt.name : input.question,
    quote: input.quote,
    history: input.history,
    highlights,
    action: input.action,
    scope,
    mixed: input.mixed,
    prompt: prompt && { instruction: prompt.instruction },
    studyFormat: target.provider === 'anthropic' ? ('text' as const) : ('json' as const),
    tutor: input.tutor,
    conversation: input.conversation,
    guide,
    followUp: followUp && { missed: followUp.missed, where: describePosition(text, followUp.pageIndex) },
  }
  const built = buildContext(text, pageIndex, {
    bookTitle: found.title,
    wholeBook: input.wholeBook,
    maxTokens: target.provider === 'compatible' ? endpointBookTokens(target.endpoint, asked) : MAX_BOOK_TOKENS,
  })
  if (!built.ok) return null
  return {
    request: askRequest(target, askMessages({ ...asked, context: built.context }), studyKind),
    context: built.context,
  }
}

/**
 * Readies a question about a book, from the reader's saved prompt to the quota: it checks the model and the key,
 * builds the context up to `pageIndex` (or the whole book), and takes one unit of the reader's Ask quota, recorded as
 * `book.asked`. It answers a refusal, or the job for `answer` to run.
 */
export async function prepareAsk(
  db: Pool,
  userId: number,
  prep: AskPrep,
): Promise<AskPrepRefusal | { refusal: null; job: AskJob }> {
  const {
    book: { found, text, textBook },
    input,
    pageIndex,
    heard,
    ip,
    detail,
  } = prep
  const model = await getAiModel(db, userId)
  const provider = providerOf(model)
  const refused = (refusal: Exclude<AskPrepRefusal['refusal'], 'limit'>) => ({ refusal, provider })

  const prereqs = await resolvePrerequisites(db, userId, prep)
  if (!prereqs.ok) return refused(prereqs.refusal)
  const { prompt, writtenAt, studyPage, scope } = prereqs.value

  const target = await resolveAiTarget(db, userId, model)
  if (!target) return refused('no_key')

  const highlights =
    input.highlights && textBook ? await readerHighlights(db, userId, textBook, text, pageIndex, input.wholeBook) : []
  const studyKind = studyKindOf(input.action, input.mixed, scope)
  const built = buildAskRequest(target, prep, prereqs.value, highlights, studyKind)
  if (!built) return refused('too_long')

  const action = prompt ? 'prompt' : input.action
  const taken = await take(db, userId, 'ask', {
    ip,
    detail: {
      book: found.slug,
      model: modelOf(target),
      provider,
      wholeBook: input.wholeBook,
      highlights: highlights.length,
      action,
      ...(input.tutor ? { tutor: true } : {}),
      ...(input.followUp ? { followUp: input.followUp } : {}),
      ...(heard ? { listening: heard.basis } : {}),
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
      study: buildStudyJob(studyKind, scope, text, studyPage),
      request: built.request,
      context: built.context,
      ...(writtenAt && {
        keep: async (answered: KeptAnswer) => {
          await saveGuide(db, userId, found.ref, { ...answered, position: positionAt(text, pageIndex), writtenAt })
        },
      }),
    },
  }
}

/** Streams the answer to a question that is ready, or says why it was refused. */
export function preparedResponse(
  request: Request,
  prepared: Awaited<ReturnType<typeof prepareAsk>>,
  options: AskOptions,
): Response {
  if (prepared.refusal === 'limit') return refuse(429, 'limit', { retryAt: prepared.retryAt.toISOString() })
  if (prepared.refusal !== null) return refuse(REFUSAL_STATUS[prepared.refusal], prepared.refusal)
  return answerResponse(request, { ...prepared.job, fetch: options.fetch })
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
        detail: askedAloud(input),
      })
      return preparedResponse(request, prepared, options)
    },
  )

/** A finished answer to keep: its text, with a marker where each citation goes, as the panel builds it. */
interface KeptAnswer {
  text: string
  citations: CitationLink[]
}

export interface AnswerJob {
  db: Db
  userId: number
  /** Adds the outcome to this question's reservation. */
  settle: (detail: object) => Promise<void>
  action: AskAction | 'prompt' | null
  study: {
    scope: StudyScope
    kind: StudyKind
    sourceOf: Parameters<typeof studyEvent>[2]
    /** Reads a quiz or flashcards from a JSON answer, linking each item to the page its quote is on. */
    readJson: (value: unknown) => StudyRead | null
  } | null
  request: AskRequest
  context: BookContext
  signal: AbortSignal
  fetch: typeof fetch | undefined
  send: (event: AskEvent) => void
  /**
   * Keeps a finished answer in the account, before the reader is told it is done. An answer that was stopped, refused,
   * cut off at its longest, blank or failed isn't kept, and one that can't be kept is still answered.
   */
  keep?: (answer: KeptAnswer) => Promise<void>
  /** Tools the model may call, and how to answer them; null or missing for a book. */
  tools?: AskTools | null
}

/**
 * Tools a question's model may call. Each runner calls the model again with the answers until it stops asking, for
 * at most `maxRounds` calls; the last, and every call once `done`, lets it call no tool, so the question ends in an
 * answer. Answers are plain text, so citations stay on the first message's documents.
 */
export interface AskTools {
  claude: Anthropic.Beta.BetaToolUnion[]
  openai: OpenAI.Responses.Tool[]
  gemini: Interactions.Tool[]
  maxRounds: number
  /** No call can be answered with data any more. */
  readonly done: boolean
  /** What to answer one call, in words. */
  call: (name: string, input: unknown) => Promise<string>
  /** Added to the question's settled audit detail. */
  detail: () => object
}

/** Whether the model may call a tool in round `round` (from 1): none on the last round, or once the tools are done. */
const mayCall = (tools: AskTools, round: number) => !tools.done && round < tools.maxRounds

/**
 * Sends a runner's events on, with a paragraph break before the first text of a round when an earlier round
 * already wrote text, so the reader sees one answer.
 */
function roundsSender(send: (event: AskEvent) => void) {
  let wrote = false
  let newRound = false
  return {
    send(event: AskEvent) {
      if (event.type === 'text') {
        if (newRound && wrote) send({ type: 'text', text: '\n\n' })
        newRound = false
        wrote = true
      }
      send(event)
    },
    nextRound() {
      newRound = true
    },
  }
}

/** Streams the answer to a question as Ask's events, one JSON line each, stopping the provider if the reader leaves. */
export function answerResponse(request: Request, job: Omit<AnswerJob, 'signal' | 'send'>): Response {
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
  /** The quiz or flashcards read from the answer, for a study job; null for any other. */
  read: StudyRead | null
}

/** The most text a quiz or flashcards answer is collected to: ten cards in JSON are a few kilobytes. */
const MAX_STUDY_TEXT = 256 * 1024

/**
 * Where a runner's events go: to the reader as they come, or, for a quiz or flashcards in JSON, into the answer text
 * that is read once the stream ends.
 */
function collector(job: AnswerJob) {
  let text = ''
  let overflowed = false
  return {
    send: (event: AskEvent) => {
      if (!job.study) job.send(event)
      else if (event.type === 'text' && !overflowed) {
        text += event.text
        overflowed = text.length > MAX_STUDY_TEXT
      }
    },
    read: () => (job.study && !overflowed ? job.study.readJson(parseStudyAnswer(text)) : null),
  }
}

/** The key a runner is given: the reader's endpoint may have none. */
type KeyFor<R extends AskRequest> = R extends { provider: 'compatible' } ? string | null : string

interface Runner<R extends AskRequest> {
  run: (job: AnswerJob, request: R, apiKey: KeyFor<R>, meter: Meter) => Promise<Answered>
  errorCode: (error: unknown) => Exclude<AskErrorCode, 'bad_format'> | null
}

const emptyMeter = (): Meter => ({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })

/** Adds one round's usage to the question's: a question with tools calls the model more than once. */
function addRound(meter: Meter, round: Meter) {
  if (round.servedBy) meter.servedBy = round.servedBy
  meter.inputTokens += round.inputTokens
  meter.cacheReadTokens += round.cacheReadTokens
  meter.cacheWriteTokens += round.cacheWriteTokens
  meter.outputTokens += round.outputTokens
}

function meterClaude(meter: Meter, message: Anthropic.Beta.BetaMessage | undefined) {
  if (!message) return
  meter.servedBy = message.model
  meter.inputTokens = message.usage.input_tokens ?? 0
  meter.cacheReadTokens = message.usage.cache_read_input_tokens ?? 0
  meter.cacheWriteTokens = message.usage.cache_creation_input_tokens ?? 0
  meter.outputTokens = message.usage.output_tokens ?? 0
}

/** Streams one Claude round and adds its token usage to `meter`, even if the stream ends early. */
async function streamClaudeRound(
  client: Anthropic,
  sent: AskParams,
  signal: AbortSignal,
  mapper: ReturnType<typeof eventMapper>,
  out: ReturnType<typeof roundsSender>,
  meter: Meter,
): Promise<Anthropic.Beta.BetaMessage> {
  const stream = client.beta.messages.stream(sent, { signal })
  const spent = emptyMeter()
  let message: Anthropic.Beta.BetaMessage | undefined
  try {
    for await (const event of stream) {
      for (const mapped of mapper.map(event)) out.send(mapped)
    }
    message = await stream.finalMessage()
    return message
  } finally {
    meterClaude(spent, message ?? stream.currentMessage)
    addRound(meter, spent)
  }
}

/** Runs Claude tool calls sequentially so stateful tool budgets and call ordering are preserved. */
async function callClaudeTools(
  calls: Anthropic.Beta.BetaToolUseBlock[],
  tools: AskTools,
): Promise<Anthropic.Beta.BetaToolResultBlockParam[]> {
  const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
  for (const call of calls) {
    results.push({ type: 'tool_result', tool_use_id: call.id, content: await tools.call(call.name, call.input) })
  }
  return results
}

/**
 * Claude, streamed. With tools, while it stops to use them, it runs each call, adds its turn (thinking included,
 * unchanged) and a tool_result per call, and streams again; text from every round reaches the reader. The first
 * message's documents keep their indices, so citations map as they do without tools.
 */
const claude: Runner<AskRequest & { provider: 'anthropic' }> = {
  async run(job, { params }, apiKey, meter) {
    const mapper = eventMapper(job.context, { collect: job.study !== null })
    const client = anthropicClient({ apiKey, apiBase: getConfig().anthropicApiBase, fetch: job.fetch })
    const out = roundsSender(job.send)
    const { tools } = job
    let messages = params.messages
    for (let round = 1; ; round++) {
      const sent = tools ? { ...params, messages, tools: tools.claude, tool_choice: toolChoice(tools, round) } : params
      const message = await streamClaudeRound(client, sent, job.signal, mapper, out, meter)
      const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      if (!tools || message.stop_reason !== 'tool_use' || !calls.length || round >= tools.maxRounds) {
        const read = job.study ? readStudy(mapper.blocks, job.study.kind) : null
        return { stop: message.stop_reason ?? mapper.stop ?? 'end_turn', read }
      }
      const results = await callClaudeTools(calls, tools)
      messages = [...messages, { role: 'assistant', content: message.content }, { role: 'user', content: results }]
      out.nextRound()
    }
  },
  errorCode: askErrorCode,
}

const toolChoice = (tools: AskTools, round: number): Anthropic.Beta.BetaToolChoice =>
  mayCall(tools, round) ? { type: 'auto' } : { type: 'none' }

/** Streams one OpenAI Responses round and adds its usage to `meter`, even if the stream ends early. */
async function streamGptRound(
  client: OpenAI,
  sent: OpenAiAskParams,
  signal: AbortSignal,
  rounds: ReturnType<typeof roundsSender>,
  meter: Meter,
): Promise<ReturnType<typeof openAiEventMapper>> {
  /** Each round's own: a round refused before it streams must not meter the last one's usage again. */
  const mapper = openAiEventMapper()
  try {
    const stream = await client.responses.create({ ...sent, stream: true }, { signal })
    for await (const event of stream) {
      for (const mapped of mapper.map(event)) rounds.send(mapped)
    }
    return mapper
  } finally {
    const response = mapper.response
    if (response) addRound(meter, { servedBy: response.model, ...openAiUsage(response.usage) })
  }
}

/** Runs OpenAI tool calls sequentially so stateful tool budgets and call ordering are preserved. */
async function callOpenAiTools(
  calls: OpenAI.Responses.ResponseFunctionToolCall[],
  tools: AskTools,
): Promise<OpenAI.Responses.ResponseInputItem[]> {
  const answers: OpenAI.Responses.ResponseInputItem[] = []
  for (const call of calls) {
    answers.push({
      type: 'function_call_output',
      call_id: call.call_id,
      output: await tools.call(call.name, call.arguments),
    })
  }
  return answers
}

/**
 * GPT through the Responses API. With tools, while it calls functions, it appends the response's whole output
 * (reasoning items, which carry their encrypted content when nothing is stored, and the calls) and a
 * function_call_output per call to the input, and calls again, still storing nothing.
 */
const gpt: Runner<AskRequest & { provider: 'openai' }> = {
  async run(job, { params }, apiKey, meter) {
    const out = collector(job)
    const rounds = roundsSender(out.send)
    const client = openAiClient({
      apiKey,
      apiBase: getConfig().openAiApiBase,
      timeoutMs: OPENAI_TIMEOUT_MS,
      fetch: job.fetch,
    })
    const { tools } = job
    let input = params.input
    for (let round = 1; ; round++) {
      const sent = tools
        ? {
            ...params,
            input,
            tools: tools.openai,
            tool_choice: mayCall(tools, round) ? ('auto' as const) : ('none' as const),
          }
        : params
      const mapper = await streamGptRound(client, sent, job.signal, rounds, meter)
      const stop = mapper.stop()
      if (stop === null) throw new OpenAiResponseError(null)
      const output = mapper.response?.output ?? []
      const calls = output.filter(
        (item): item is OpenAI.Responses.ResponseFunctionToolCall => item.type === 'function_call',
      )
      if (!tools || stop !== 'end_turn' || !calls.length || round >= tools.maxRounds) return { stop, read: out.read() }
      const answers = await callOpenAiTools(calls, tools)
      input = [
        ...(typeof input === 'string' ? [{ role: 'user' as const, content: input }] : (input ?? [])),
        ...toResponseInputItems(output),
        ...answers,
      ]
      rounds.nextRound()
    }
  },
  errorCode: openAiErrorCode,
}

/** The same request asking for any JSON object, with the schema it should follow in the reader's last message. */
function asJsonObject(params: CompatibleAskParams, kind: StudyKind): CompatibleAskParams {
  const schema = schemaInstruction(STUDY_SCHEMAS[kind].schema)
  const messages = params.messages.map((message, i) =>
    i === params.messages.length - 1 && message.role === 'user' && typeof message.content === 'string'
      ? { ...message, content: `${message.content}\n\n${schema}` }
      : message,
  )
  return { ...params, messages, response_format: { type: 'json_object' } }
}

const endpointRunner: Runner<AskRequest & { provider: 'compatible' }> = {
  async run(job, { params, baseUrl }, apiKey, meter) {
    const mapper = compatibleEventMapper()
    const out = collector(job)
    const client = compatibleClient({ endpoint: { baseUrl }, apiKey, fetch: readerEndpointFetch() })
    const create = (sent: CompatibleAskParams) =>
      client.chat.completions.create(
        { ...sent, stream: true, stream_options: { include_usage: true } },
        { signal: job.signal },
      )
    try {
      let stream: Awaited<ReturnType<typeof create>>
      try {
        stream = await create(params)
      } catch (error) {
        if (!job.study || !refusesResponseFormat(error)) throw error
        stream = await create(asJsonObject(params, job.study.kind))
      }
      for await (const chunk of stream) for (const mapped of mapper.map(chunk)) out.send(mapped)
    } finally {
      Object.assign(meter, mapper.usage(), mapper.servedBy ? { servedBy: mapper.servedBy } : {})
    }
    const stop = mapper.stop()
    if (stop === null) throw new Error('The endpoint’s answer ended without saying why it stopped')
    return { stop, read: out.read() }
  },
  errorCode: compatibleErrorCode,
}

/** Streams one Gemini Interactions round and adds its usage to `meter`, even if the stream ends early. */
async function streamGeminiRound(
  client: ReturnType<typeof geminiClient>,
  sent: GeminiAskParams,
  signal: AbortSignal,
  rounds: ReturnType<typeof roundsSender>,
  meter: Meter,
): Promise<ReturnType<typeof geminiEventMapper>> {
  const mapper = geminiEventMapper()
  try {
    const stream = await client.interactions.create({ ...sent, stream: true }, { signal })
    for await (const event of stream) {
      for (const mapped of mapper.map(event)) rounds.send(mapped)
    }
    return mapper
  } finally {
    const interaction = mapper.interaction
    if (interaction) addRound(meter, { servedBy: interaction.model, ...geminiUsage(interaction.usage) })
  }
}

/** Runs Gemini tool calls sequentially so stateful tool budgets and call ordering are preserved. */
async function callGeminiTools(
  calls: Interactions.FunctionCallStep[],
  tools: AskTools,
): Promise<Interactions.FunctionResultStep[]> {
  const answers: Interactions.FunctionResultStep[] = []
  for (const call of calls) {
    answers.push({
      type: 'function_result',
      call_id: call.id,
      name: call.name,
      result: await tools.call(call.name, call.arguments),
    })
  }
  return answers
}

/**
 * Gemini through the Interactions API. With tools, while it calls functions, it appends the round's steps (thought
 * signatures, text output and function calls) and a function_result per call to the input, and calls again without
 * storing anything at Google.
 */
const geminiRunner: Runner<AskRequest & { provider: 'gemini' }> = {
  async run(job, { params }, apiKey, meter) {
    const out = collector(job)
    const rounds = roundsSender(out.send)
    const client = geminiClient({
      apiKey,
      apiBase: getConfig().geminiApiBase,
      timeoutMs: OPENAI_TIMEOUT_MS,
      fetch: job.fetch,
    })
    const { tools } = job
    let input = Array.isArray(params.input) ? (params.input as Interactions.Step[]) : []
    for (let round = 1; ; round++) {
      const sent: GeminiAskParams = tools
        ? {
            ...params,
            input,
            tools: tools.gemini,
            generation_config: {
              ...params.generation_config,
              tool_choice: mayCall(tools, round) ? 'auto' : 'none',
            },
          }
        : params
      const mapper = await streamGeminiRound(client, sent, job.signal, rounds, meter)
      const stop = mapper.stop()
      if (stop === null) throw new GeminiResponseError(null)
      const calls = mapper.calls
      if (!tools || stop !== 'end_turn' || !calls.length || round >= tools.maxRounds) return { stop, read: out.read() }
      const answers = await callGeminiTools(calls, tools)
      input = [...input, ...mapper.steps, ...answers]
      rounds.nextRound()
    }
  },
  errorCode: geminiErrorCode,
}

const RUNNERS: { [P in AiProvider]: Runner<AskRequest & { provider: P }> } = {
  anthropic: claude,
  openai: gpt,
  gemini: geminiRunner,
  compatible: endpointRunner,
}

/** A job's `send` that also gathers the answer, for a job that keeps it. */
function gathering(send: (event: AskEvent) => void) {
  const answered: KeptAnswer = { text: '', citations: [] }
  return {
    answered,
    send: (event: AskEvent) => {
      if (event.type === 'text') answered.text += cleanModelText(event.text)
      if (event.type === 'citation') {
        answered.text += citationMarker(answered.citations.length)
        answered.citations.push({ pageHref: event.pageHref, label: event.label, citedText: event.citedText })
      }
      send(event)
    },
  }
}

/** Keeps a finished answer for a job that asks for it; a failure is logged, and the answer still ends well. */
async function keepAnswer(job: AnswerJob, { text, citations }: KeptAnswer, stop: string): Promise<void> {
  if (!job.keep || stop !== 'end_turn' || job.signal.aborted || !text.trim()) return
  try {
    await job.keep({ text: text.trim(), citations })
  } catch (error) {
    logError('study guide', error)
  }
}

type AnswerOutcome = { stop: string } | { error: AskErrorCode | 'stopped' } | { stop: string; error: 'bad_format' }

/** Runs the provider for a question, emitting study, done, or error events, and returns its audit outcome. */
async function runQuestion(
  job: AnswerJob,
  runner: Runner<AskRequest>,
  meter: Meter,
): Promise<{ outcome: AnswerOutcome; items: number | null }> {
  let items: number | null = null
  const gathered = job.keep ? gathering(job.send) : null
  const sent = gathered ? { ...job, send: gathered.send } : job
  try {
    const run = (apiKey: string | null) => runner.run(sent, job.request, apiKey, meter)
    const { stop, read: studied } = await withTargetKey(job.db, job.userId, job.request, run)
    if (job.study && stop !== 'refusal') {
      const read = studyEvent(studied, job.study.scope.span, job.study.sourceOf)
      items = read.items
      job.send(read.event)
      if (items === null) return { outcome: { stop, error: 'bad_format' }, items }
    }
    if (gathered) await keepAnswer(job, gathered.answered, stop)
    job.send({ type: 'done', stop })
    return { outcome: { stop }, items }
  } catch (error) {
    const code = job.signal.aborted ? null : runner.errorCode(error)
    if (code === 'failed') logError('ask', job.request.provider === 'compatible' ? endpointFailure(error) : error)
    if (code) job.send({ type: 'error', code })
    return { outcome: { error: code ?? 'stopped' }, items }
  }
}

/** Asks the provider and sends each event of the answer, then settles the question's audit with the outcome. */
export async function answer(job: AnswerJob): Promise<void> {
  const runner = RUNNERS[job.request.provider] as Runner<AskRequest>
  const meter = emptyMeter()
  const { outcome, items } = await runQuestion(job, runner, meter)
  try {
    await job.settle({
      servedBy: meter.servedBy ?? null,
      inputTokens: meter.inputTokens,
      cacheReadTokens: meter.cacheReadTokens,
      cacheWriteTokens: meter.cacheWriteTokens,
      outputTokens: meter.outputTokens,
      items,
      ...job.tools?.detail(),
      ...outcome,
    })
  } catch (error) {
    logError('ask audit', error)
  }
}
