import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import type { AskErrorCode } from '~/shared/ask/events'
import { BACK_MAX, FRONT_MAX } from '~/shared/flashcards/limits'
import type { AiModelId } from '~/shared/lib/ai-models'
import { codePointCount } from '~/shared/lib/code-point-count'
import { isObject } from '~/shared/lib/json-shape'
import { compatibleClient, compatibleErrorCode, endpointFailure } from '../ai-endpoint/client.ts'
import { readerEndpointFetch } from '../ai-endpoint/guarded-fetch.ts'
import type { AiEndpoint } from '../ai-endpoint/store.ts'
import { anthropicClient } from '../anthropic.ts'
import { CHARS_PER_TOKEN } from '../ask/context.ts'
import { askErrorCode } from '../ask/stream.ts'
import { parseStudyAnswer } from '../ask/study-json.ts'
import { getConfig } from '../config.ts'
import { openAiClient, openAiErrorCode } from '../openai.ts'
import { logError } from '../redact.ts'
import {
  NOTE_CARDS_PROMPT,
  NOTE_CARDS_SCHEMA,
  NOTE_READ_MESSAGE,
  NOTE_READ_PROMPT,
  NOTE_SUMMARY_PROMPT,
  noteCardsMessage,
  noteSummaryMessage,
  PAGE_TEXT_SCHEMA,
} from './ai-prompt.ts'

/** The most characters a page's text keeps, as the table allows. */
export const PAGE_TEXT_MAX = 5_000

/** The most cards one answer offers. */
const CARDS_MAX = 12

/** The share of an endpoint's context a summary's or cards' pages may fill, leaving the rest for the prompt and answer. */
const ENDPOINT_PAGES_SHARE = 0.7

/** Room for a GPT model's reasoning on top of its answer, as both count toward max_output_tokens. */
const GPT_REASONING_TOKENS = 4_000

const TIMEOUT_MS = 5 * 60_000

/** Which model reads a note: a listed model on the reader's key, or their own endpoint's model. */
export type NoteAiTarget =
  | { provider: 'anthropic' | 'openai'; model: AiModelId }
  | { provider: 'compatible'; endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'> }

export interface NoteAiOptions {
  /** The fetch Claude and GPT are called through; a reader's endpoint is always called through the guarded fetch. */
  fetch?: typeof fetch
  signal?: AbortSignal
}

/** Why a call stopped: Ask's errors, or a model that didn't read the page's image. */
export type NoteAiError = AskErrorCode | 'no_vision'

interface Spent {
  inputTokens: number
  outputTokens: number
}

/** A call's answer and the model that gave it, or why it stopped; either way, the tokens spent, for the audit. */
export type NoteAiResult<T> = Spent & ((T & { model: string }) | { error: NoteAiError })

export interface NoteCard {
  front: string
  back: string
}

/** One call: the system prompt, the message's text and the page's image if it has one, and the schema if any. */
interface Call {
  system: string
  text: string
  png?: Uint8Array
  schema?: { name: string; schema: Record<string, unknown> }
  maxTokens: number
}

/** What one call answered: the model's text, or null when it declined. */
interface Answer extends Spent {
  text: string | null
}

const dataUrl = (png: Uint8Array) => `data:image/png;base64,${Buffer.from(png).toString('base64')}`

async function askClaude(model: AiModelId, call: Call, apiKey: string, options: NoteAiOptions): Promise<Answer> {
  const client = anthropicClient({ apiKey, apiBase: getConfig().anthropicApiBase, fetch: options.fetch })
  const image = call.png && {
    type: 'image' as const,
    source: {
      type: 'base64' as const,
      media_type: 'image/png' as const,
      data: Buffer.from(call.png).toString('base64'),
    },
  }
  const message = await client.beta.messages.create(
    {
      model,
      max_tokens: call.maxTokens,
      system: call.system,
      ...(call.schema && { output_config: { format: { type: 'json_schema', schema: call.schema.schema } } }),
      messages: [{ role: 'user', content: [...(image ? [image] : []), { type: 'text', text: call.text }] }],
    },
    { signal: options.signal },
  )
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
  return {
    text: message.stop_reason === 'refusal' ? null : text,
    inputTokens: message.usage.input_tokens ?? 0,
    outputTokens: message.usage.output_tokens ?? 0,
  }
}

async function askGpt(model: AiModelId, call: Call, apiKey: string, options: NoteAiOptions): Promise<Answer> {
  const client = openAiClient({
    apiKey,
    apiBase: getConfig().openAiApiBase,
    timeoutMs: TIMEOUT_MS,
    fetch: options.fetch,
  })
  const image = call.png && { type: 'input_image' as const, image_url: dataUrl(call.png), detail: 'high' as const }
  const response = await client.responses.create(
    {
      model,
      max_output_tokens: call.maxTokens + GPT_REASONING_TOKENS,
      instructions: call.system,
      reasoning: { effort: 'low' },
      store: false,
      input: [{ role: 'user', content: [...(image ? [image] : []), { type: 'input_text', text: call.text }] }],
      ...(call.schema && { text: { format: { type: 'json_schema', ...call.schema, strict: true } } }),
    },
    { signal: options.signal },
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
type ChatPart = OpenAI.Chat.Completions.ChatCompletionContentPart

/** Whether an endpoint answered 400 because it can't follow a JSON schema, as some servers can't. */
const refusesResponseFormat = (error: unknown) =>
  error instanceof OpenAI.APIError && error.status === 400 && /response_format|json_schema/i.test(error.message)

/** Whether an endpoint answered 4xx because its model can't take an image. */
const refusesImages = (error: unknown) =>
  error instanceof OpenAI.APIError &&
  error.status !== undefined &&
  error.status >= 400 &&
  error.status < 500 &&
  /image|vision|multimodal/i.test(error.message)

/**
 * The reader's endpoint, through the guarded fetch, to the strict schema when the call has one. One that can't follow
 * a schema is asked again for any JSON object, with the schema in the message. Its answer gets a quarter of its context.
 */
async function askEndpoint(
  endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'>,
  call: Call,
  apiKey: string | null,
  options: NoteAiOptions,
): Promise<Answer> {
  const client = compatibleClient({ endpoint, apiKey, fetch: readerEndpointFetch() })
  const userContent = (text: string): ChatPart[] | string =>
    call.png
      ? [
          { type: 'image_url', image_url: { url: dataUrl(call.png) } },
          { type: 'text', text },
        ]
      : text
  const params: ChatParams = {
    model: endpoint.model,
    max_tokens: Math.min(call.maxTokens, Math.floor(endpoint.contextTokens / 4)),
    messages: [
      { role: 'system', content: call.system },
      { role: 'user', content: userContent(call.text) },
    ],
    ...(call.schema && {
      response_format: { type: 'json_schema', json_schema: { ...call.schema, strict: true } },
    }),
  }
  const create = (sent: ChatParams) => client.chat.completions.create(sent, { signal: options.signal })
  let completion: Awaited<ReturnType<typeof create>>
  try {
    completion = await create(params)
  } catch (error) {
    if (!call.schema || !refusesResponseFormat(error)) throw error
    const schema = `Answer with one JSON object, and nothing else, that follows this JSON schema:\n${JSON.stringify(call.schema.schema)}`
    completion = await create({
      ...params,
      messages: [
        { role: 'system', content: call.system },
        { role: 'user', content: userContent(`${call.text}\n\n${schema}`) },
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

const ERROR_CODES = { anthropic: askErrorCode, openai: openAiErrorCode, compatible: compatibleErrorCode }

/** The model a target names: a listed model's id, or the endpoint's model name. */
export const modelOf = (target: NoteAiTarget) =>
  target.provider === 'compatible' ? target.endpoint.model : target.model

/** Makes one call, mapping a provider's error as Ask does, or to no_vision for an endpoint that refuses images. */
async function ask(
  target: NoteAiTarget,
  call: Call,
  apiKey: string | null,
  options: NoteAiOptions,
): Promise<Answer | { error: NoteAiError }> {
  try {
    if (target.provider === 'compatible') return await askEndpoint(target.endpoint, call, apiKey, options)
    if (apiKey === null) throw new Error(`No ${target.provider} key for notes`)
    return target.provider === 'anthropic'
      ? await askClaude(target.model, call, apiKey, options)
      : await askGpt(target.model, call, apiKey, options)
  } catch (error) {
    if (target.provider === 'compatible' && call.png && refusesImages(error)) return { error: 'no_vision' }
    const code = ERROR_CODES[target.provider](error) ?? 'failed'
    if (code === 'failed' && !options.signal?.aborted)
      logError('note ai', target.provider === 'compatible' ? endpointFailure(error) : error)
    return { error: code }
  }
}

const NONE_SPENT: Spent = { inputTokens: 0, outputTokens: 0 }

/**
 * A page's text as it is kept: line endings as \n, control characters other than line breaks and tabs dropped (the
 * database can't store a NUL), and cut to PAGE_TEXT_MAX characters, at the last line break before the limit when
 * there is one.
 */
function cutText(text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
  const chars = [...clean.trim()]
  if (chars.length <= PAGE_TEXT_MAX) return chars.join('')
  const head = chars.slice(0, PAGE_TEXT_MAX).join('')
  const lineEnd = head.lastIndexOf('\n')
  return (lineEnd > 0 ? head.slice(0, lineEnd) : head).trimEnd()
}

/** A read's answer, or null when it isn't the schema. */
function parsePageText(text: string): { seen: boolean; text: string } | null {
  const answer = parseStudyAnswer(text)
  if (!answer || typeof answer.seen !== 'boolean' || typeof answer.text !== 'string') return null
  return { seen: answer.seen, text: answer.text }
}

/**
 * Reads the handwriting on one page's image. A model that says it saw no handwriting, or an endpoint that refuses
 * images, is no_vision; an answer that isn't the schema is bad_format, and a model that declines is failed.
 */
export async function readPage(
  target: NoteAiTarget,
  png: Uint8Array,
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ text: string }>> {
  const call: Call = {
    system: NOTE_READ_PROMPT,
    text: NOTE_READ_MESSAGE,
    png,
    schema: { name: 'page_text', schema: PAGE_TEXT_SCHEMA },
    maxTokens: 4_000,
  }
  const answer = await ask(target, call, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  if (answer.text === null) return { error: 'failed', ...spent }
  const read = parsePageText(answer.text)
  if (!read) return { error: 'bad_format', ...spent }
  if (!read.seen) return { error: 'no_vision', ...spent }
  return { text: cutText(read.text), model: modelOf(target), ...spent }
}

/** Whether pages this long can't be sent to a reader's endpoint: they must fit seven tenths of its context. */
function tooLongFor(target: NoteAiTarget, message: string): boolean {
  if (target.provider !== 'compatible') return false
  return message.length / CHARS_PER_TOKEN > target.endpoint.contextTokens * ENDPOINT_PAGES_SHARE
}

/** A summary of the note from its pages' text, in plain text, at most 2,000 tokens. */
export async function summariseNote(
  target: NoteAiTarget,
  texts: readonly string[],
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ summary: string }>> {
  const message = noteSummaryMessage(texts)
  if (tooLongFor(target, message)) return { error: 'too_long', ...NONE_SPENT }
  const answer = await ask(target, { system: NOTE_SUMMARY_PROMPT, text: message, maxTokens: 2_000 }, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  const summary = answer.text?.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  return summary ? { summary, model: modelOf(target), ...spent } : { error: 'failed', ...spent }
}

const cardText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && codePointCount(text) <= max ? text : null
}

/** An answer's cards, each with a front and back within the limits, at most 12; null when none is. */
export function parseNoteCards(value: unknown): NoteCard[] | null {
  if (!isObject(value) || !Array.isArray(value.cards)) return null
  const cards: NoteCard[] = []
  for (const card of value.cards) {
    if (!isObject(card)) continue
    const front = cardText(card.front, FRONT_MAX)
    const back = cardText(card.back, BACK_MAX)
    if (front && back) cards.push({ front, back })
  }
  return cards.length ? cards.slice(0, CARDS_MAX) : null
}

/** Flashcards from the note's pages' text, for the book it is attached to. */
export async function noteCards(
  target: NoteAiTarget,
  texts: readonly string[],
  bookTitle: string,
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ cards: NoteCard[] }>> {
  const message = noteCardsMessage(texts, bookTitle)
  if (tooLongFor(target, message)) return { error: 'too_long', ...NONE_SPENT }
  const call: Call = {
    system: NOTE_CARDS_PROMPT,
    text: message,
    schema: { name: 'note_cards', schema: NOTE_CARDS_SCHEMA },
    maxTokens: 4_000,
  }
  const answer = await ask(target, call, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  if (answer.text === null) return { error: 'failed', ...spent }
  const cards = parseNoteCards(parseStudyAnswer(answer.text))
  return cards ? { cards, model: modelOf(target), ...spent } : { error: 'bad_format', ...spent }
}
