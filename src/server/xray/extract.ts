import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import type { AskErrorCode } from '~/shared/ask/events'
import type { AiModelId } from '~/shared/lib/ai-models'
import { foldText } from '~/shared/lib/search'
import type { XrayChapterEntry } from '~/shared/xray/contract'
import { KNOWN_NAMES_MAX } from '~/shared/xray/limits'
import { compatibleClient, compatibleErrorCode, endpointFailure } from '../ai-endpoint/client.ts'
import { readerEndpointFetch } from '../ai-endpoint/guarded-fetch.ts'
import type { AiEndpoint } from '../ai-endpoint/store.ts'
import { anthropicClient } from '../anthropic.ts'
import { askErrorCode } from '../ask/stream.ts'
import { parseStudyAnswer } from '../ask/study-json.ts'
import { getConfig } from '../config.ts'
import { openAiClient, openAiErrorCode } from '../openai.ts'
import { logError } from '../redact.ts'
import { parseChapterEntries } from './parse.ts'
import { XRAY_SCHEMA, XRAY_SYSTEM_PROMPT, xrayMessages } from './prompt.ts'

const MAX_TOKENS = 16_000
const OPENAI_TIMEOUT_MS = 10 * 60_000

/** Which model indexes a chapter: a listed model on the reader's key, or their own endpoint's model. */
export type XrayTarget =
  | { provider: 'anthropic' | 'openai'; model: AiModelId }
  | { provider: 'compatible'; endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'> }

export interface ExtractJob {
  target: XrayTarget
  bookTitle: string
  chapterTitle: string
  /** The chapter's number, from 1. */
  chapterNumber: number
  /** The names and aliases already in the index, from earlier chapters. */
  knownNames: readonly string[]
  /** The chapter's text in parts, each sent in a call of its own. */
  parts: readonly string[]
  signal?: AbortSignal
}

export interface ExtractOptions {
  /** The fetch Claude and GPT are called through; a reader's endpoint is always called through the guarded fetch. */
  fetch?: typeof fetch
}

/** The chapter's entries, or why it stopped; either way, the tokens spent on the parts sent, for the audit. */
export type Extracted = { inputTokens: number; outputTokens: number } & (
  | { entries: XrayChapterEntry[]; model: string }
  | { error: AskErrorCode }
)

/** What one part's call answered: the model's text, or that it declined. */
interface PartAnswer {
  text: string | null
  inputTokens: number
  outputTokens: number
}

type Messages = ReturnType<typeof xrayMessages>

/** Claude, streamed for its long timeout, with the schema at low effort. No fallbacks: Haiku 5.5 has none. */
async function askClaude(
  model: AiModelId,
  messages: Messages,
  apiKey: string,
  job: ExtractJob,
  options: ExtractOptions,
) {
  const client = anthropicClient({ apiKey, apiBase: getConfig().anthropicApiBase, fetch: options.fetch })
  const message = await client.beta.messages
    .stream(
      {
        model,
        max_tokens: MAX_TOKENS,
        system: XRAY_SYSTEM_PROMPT,
        output_config: { format: { type: 'json_schema', schema: XRAY_SCHEMA }, effort: 'low' },
        messages,
      },
      { signal: job.signal },
    )
    .finalMessage()
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
  return {
    text: message.stop_reason === 'refusal' ? null : text,
    inputTokens: message.usage.input_tokens ?? 0,
    outputTokens: message.usage.output_tokens ?? 0,
  }
}

/** GPT, to the strict schema, with nothing kept at OpenAI. */
async function askGpt(model: AiModelId, messages: Messages, apiKey: string, job: ExtractJob, options: ExtractOptions) {
  const client = openAiClient({
    apiKey,
    apiBase: getConfig().openAiApiBase,
    timeoutMs: OPENAI_TIMEOUT_MS,
    fetch: options.fetch,
  })
  const response = await client.responses.create(
    {
      model,
      max_output_tokens: MAX_TOKENS,
      instructions: XRAY_SYSTEM_PROMPT,
      reasoning: { effort: 'low' },
      store: false,
      input: messages,
      text: { format: { type: 'json_schema', name: 'xray', schema: XRAY_SCHEMA, strict: true } },
    },
    { signal: job.signal },
  )
  const parts = response.output.flatMap((item) => (item.type === 'message' ? item.content : []))
  const text = parts.flatMap((part) => (part.type === 'output_text' ? [part.text] : [])).join('')
  return {
    text: !text && parts.some((part) => part.type === 'refusal') ? null : text,
    inputTokens: response.usage?.input_tokens ?? 0,
    outputTokens: response.usage?.output_tokens ?? 0,
  }
}

type ChatParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming

/** Whether an endpoint answered 400 because it can't follow a JSON schema, as some servers can't. */
const refusesResponseFormat = (error: unknown) =>
  error instanceof OpenAI.APIError && error.status === 400 && /response_format|json_schema/i.test(error.message)

/**
 * The reader's endpoint, to the strict schema, through the guarded fetch. One that can't follow a schema is asked
 * again for any JSON object, with the schema in the message. Its answer gets a quarter of its context.
 */
async function askEndpoint(
  endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'>,
  messages: Messages,
  apiKey: string | null,
  job: ExtractJob,
): Promise<PartAnswer> {
  const client = compatibleClient({ endpoint, apiKey, fetch: readerEndpointFetch() })
  const params: ChatParams = {
    model: endpoint.model,
    max_tokens: Math.min(MAX_TOKENS, Math.floor(endpoint.contextTokens / 4)),
    messages: [{ role: 'system', content: XRAY_SYSTEM_PROMPT }, ...messages],
    response_format: { type: 'json_schema', json_schema: { name: 'xray', schema: XRAY_SCHEMA, strict: true } },
  }
  const create = (sent: ChatParams) => client.chat.completions.create(sent, { signal: job.signal })
  let completion: Awaited<ReturnType<typeof create>>
  try {
    completion = await create(params)
  } catch (error) {
    if (!refusesResponseFormat(error)) throw error
    const schema = `Answer with one JSON object, and nothing else, that follows this JSON schema:\n${JSON.stringify(XRAY_SCHEMA)}`
    const [message] = messages
    completion = await create({
      ...params,
      messages: [
        params.messages[0] as ChatParams['messages'][number],
        { role: 'user', content: `${message?.content}\n\n${schema}` },
      ],
      response_format: { type: 'json_object' },
    })
  }
  const choice = completion.choices[0]
  return {
    text: choice?.finish_reason === 'content_filter' ? null : (choice?.message.content ?? ''),
    inputTokens: completion.usage?.prompt_tokens ?? 0,
    outputTokens: completion.usage?.completion_tokens ?? 0,
  }
}

function askPart(job: ExtractJob, messages: Messages, apiKey: string | null, options: ExtractOptions) {
  const { target } = job
  if (target.provider === 'compatible') return askEndpoint(target.endpoint, messages, apiKey, job)
  if (apiKey === null) throw new Error(`No ${target.provider} key for X-Ray`)
  return target.provider === 'anthropic'
    ? askClaude(target.model, messages, apiKey, job, options)
    : askGpt(target.model, messages, apiKey, job, options)
}

const ERROR_CODES = { anthropic: askErrorCode, openai: openAiErrorCode, compatible: compatibleErrorCode }

/** The known names with these entries' names and aliases added, each once, case folded, at most KNOWN_NAMES_MAX. */
function withNames(known: readonly string[], entries: readonly XrayChapterEntry[]): string[] {
  const seen = new Set(known.map(foldText))
  const names = [...known]
  for (const name of entries.flatMap((entry) => [entry.name, ...entry.aliases])) {
    const folded = foldText(name)
    if (seen.has(folded)) continue
    seen.add(folded)
    names.push(name)
  }
  return names.slice(0, KNOWN_NAMES_MAX)
}

/**
 * Indexes one chapter on the reader's key: each part in turn, each sent with the names known so far, including those
 * the parts before it found. The parts' entries are joined as parseChapterEntries joins one answer's, the first of
 * each name kept. It stops at the first part that fails: an answer that isn't the schema is bad_format, a model that
 * declines is failed, and a provider's error is mapped as Ask maps it. No call is made for a chapter with no parts.
 */
export async function extractChapter(
  job: ExtractJob,
  apiKey: string | null,
  options: ExtractOptions = {},
): Promise<Extracted> {
  const model = job.target.provider === 'compatible' ? job.target.endpoint.model : job.target.model
  const found: XrayChapterEntry[] = []
  let known = [...job.knownNames]
  let inputTokens = 0
  let outputTokens = 0
  for (const part of job.parts) {
    const messages = xrayMessages({
      bookTitle: job.bookTitle,
      chapterTitle: job.chapterTitle,
      chapterNumber: job.chapterNumber,
      knownNames: known,
      text: part,
    })
    let answer: PartAnswer
    try {
      answer = await askPart(job, messages, apiKey, options)
    } catch (error) {
      const code = ERROR_CODES[job.target.provider](error) ?? 'failed'
      if (code === 'failed' && !job.signal?.aborted)
        logError('xray', job.target.provider === 'compatible' ? endpointFailure(error) : error)
      return { error: code, inputTokens, outputTokens }
    }
    inputTokens += answer.inputTokens
    outputTokens += answer.outputTokens
    if (answer.text === null) return { error: 'failed', inputTokens, outputTokens }
    const entries = parseChapterEntries(parseStudyAnswer(answer.text))
    if (!entries) return { error: 'bad_format', inputTokens, outputTokens }
    found.push(...entries)
    known = withNames(known, entries)
  }
  return { entries: parseChapterEntries({ entries: found }) ?? [], model, inputTokens, outputTokens }
}
