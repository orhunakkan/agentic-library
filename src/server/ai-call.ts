import '@tanstack/react-start/server-only'
import type OpenAI from 'openai'
import type { AskErrorCode } from '~/shared/ask/events'
import { type AiChoice, type AiModelId, providerOf } from '~/shared/lib/ai-models'
import {
  compatibleClient,
  compatibleErrorCode,
  completionAnswer,
  endpointFailure,
  refusesResponseFormat,
  schemaInstruction,
} from './ai-endpoint/client.ts'
import { readerEndpointFetch } from './ai-endpoint/guarded-fetch.ts'
import { type AiEndpoint, getEndpoint } from './ai-endpoint/store.ts'
import { anthropicClient, messageAnswer } from './anthropic.ts'
import { canUse, withApiKey, withOptionalKey } from './api-keys.ts'
import { askErrorCode } from './ask/stream.ts'
import { getConfig } from './config.ts'
import type { Db } from './db.ts'
import { geminiClient, geminiErrorCode, interactionAnswer } from './gemini.ts'
import { openAiClient, openAiErrorCode, responseAnswer } from './openai.ts'
import { logError } from './redact.ts'
import { getAiModel } from './users.ts'

/** Room for a GPT or Gemini model's reasoning on top of its answer, as both count toward max_output_tokens. */
const GPT_REASONING_TOKENS = 4_000

const TIMEOUT_MS = 5 * 60_000

/** Which model answers: a listed model on the reader's key, or their own endpoint's model. */
export type AiTarget =
  | { provider: 'anthropic' | 'openai' | 'gemini'; model: AiModelId }
  | { provider: 'compatible'; endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'> }

export interface AiCallOptions {
  /** The fetch Claude and GPT are called through; a reader's endpoint is always called through the guarded fetch. */
  fetch?: typeof fetch
  signal?: AbortSignal
}

export interface AskOnceOptions<E extends string> extends AiCallOptions {
  /** What a failure with no code of its own is logged under. */
  log: string
  /** Names an error of the caller's own, before it is mapped as Ask maps it; null leaves it to that. */
  onError?: (error: unknown) => E | null
}

/** The tokens a call spent. */
export interface Spent {
  inputTokens: number
  outputTokens: number
}

/** One call: the system prompt, the message's text and an image if it has one, and the schema if any. */
export interface AiCall {
  system: string
  text: string
  png?: Uint8Array
  schema?: { name: string; schema: Record<string, unknown> }
  maxTokens: number
}

/** An object in a JSON schema as strict mode wants it: these properties and no others, every one of them required. */
export function strictObject<const P extends Record<string, unknown>>(properties: P) {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } as const
}

/** What one call answered: the model's text, or null when it declined. */
export interface AiAnswer extends Spent {
  text: string | null
}

const dataUrl = (png: Uint8Array) => `data:image/png;base64,${Buffer.from(png).toString('base64')}`

async function askClaude(model: AiModelId, call: AiCall, apiKey: string, options: AiCallOptions): Promise<AiAnswer> {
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
  return messageAnswer(message)
}

async function askGpt(model: AiModelId, call: AiCall, apiKey: string, options: AiCallOptions): Promise<AiAnswer> {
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
  return responseAnswer(response)
}

async function askGemini(model: AiModelId, call: AiCall, apiKey: string, options: AiCallOptions): Promise<AiAnswer> {
  const client = geminiClient({
    apiKey,
    apiBase: getConfig().geminiApiBase,
    timeoutMs: TIMEOUT_MS,
    fetch: options.fetch,
  })
  const input = call.png
    ? [
        { type: 'image' as const, mime_type: 'image/png' as const, data: Buffer.from(call.png).toString('base64') },
        { type: 'text' as const, text: call.text },
      ]
    : call.text
  const interaction = await client.interactions.create(
    {
      model,
      system_instruction: call.system,
      store: false,
      input,
      generation_config: { max_output_tokens: call.maxTokens + GPT_REASONING_TOKENS, thinking_level: 'low' },
      ...(call.schema && {
        response_format: { type: 'text', mime_type: 'application/json', schema: call.schema.schema },
      }),
    },
    { signal: options.signal },
  )
  return interactionAnswer(interaction)
}

type ChatParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming

/**
 * The reader's endpoint, through the guarded fetch, to the strict schema when the call has one. One that can't follow
 * a schema is asked again for any JSON object, with the schema in the message. Its answer gets a quarter of its context.
 */
async function askEndpoint(
  endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'>,
  call: AiCall,
  apiKey: string | null,
  options: AiCallOptions,
): Promise<AiAnswer> {
  const client = compatibleClient({ endpoint, apiKey, fetch: readerEndpointFetch() })
  /** The system prompt, and the message with `text` and the image if the call has one. */
  const messagesWith = (text: string): ChatParams['messages'] => [
    { role: 'system', content: call.system },
    {
      role: 'user',
      content: call.png
        ? [
            { type: 'image_url', image_url: { url: dataUrl(call.png) } },
            { type: 'text', text },
          ]
        : text,
    },
  ]
  const params: ChatParams = {
    model: endpoint.model,
    max_tokens: Math.min(call.maxTokens, Math.floor(endpoint.contextTokens / 4)),
    messages: messagesWith(call.text),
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
    const schema = schemaInstruction(call.schema.schema)
    completion = await create({
      ...params,
      messages: messagesWith(`${call.text}\n\n${schema}`),
      response_format: { type: 'json_object' },
    })
  }
  return completionAnswer(completion)
}

const ERROR_CODES = {
  anthropic: askErrorCode,
  openai: openAiErrorCode,
  gemini: geminiErrorCode,
  compatible: compatibleErrorCode,
}

/** The model a target names: a listed model's id, or the endpoint's model name. */
export const modelOf = (target: AiTarget) => (target.provider === 'compatible' ? target.endpoint.model : target.model)

/** Makes one call, mapping a provider's error as Ask does unless the caller's `onError` names it first. */
export async function askOnce<E extends string = never>(
  target: AiTarget,
  call: AiCall,
  apiKey: string | null,
  options: AskOnceOptions<E>,
): Promise<AiAnswer | { error: AskErrorCode | E }> {
  try {
    if (target.provider === 'compatible') return await askEndpoint(target.endpoint, call, apiKey, options)
    if (apiKey === null) throw new Error(`No ${target.provider} key for the call`)
    if (target.provider === 'anthropic') return await askClaude(target.model, call, apiKey, options)
    if (target.provider === 'gemini') return await askGemini(target.model, call, apiKey, options)
    return await askGpt(target.model, call, apiKey, options)
  } catch (error) {
    const named = options.onError?.(error)
    if (named) return { error: named }
    const code = ERROR_CODES[target.provider](error) ?? 'failed'
    if (code === 'failed' && !options.signal?.aborted)
      logError(options.log, target.provider === 'compatible' ? endpointFailure(error) : error)
    return { error: code }
  }
}

/** The model that answers for `choice` on the reader's key or endpoint; null when it is missing. */
export async function resolveAiTarget(db: Db, userId: number, choice: AiChoice): Promise<AiTarget | null> {
  const provider = providerOf(choice)
  if (provider === 'compatible') {
    const endpoint = await getEndpoint(db, userId)
    return endpoint && { provider, endpoint }
  }
  return (await canUse(db, userId, provider)) ? { provider, model: choice as AiModelId } : null
}

/** The model that answers the reader: their Ask choice on their key, or their endpoint; null when they have neither. */
export async function readerAiTarget(db: Db, userId: number): Promise<AiTarget | null> {
  return resolveAiTarget(db, userId, await getAiModel(db, userId))
}

/** Runs `fn` with the reader's key for a target: their provider's, or their endpoint's, null when it has none. */
export const withTargetKey = <T>(
  db: Db,
  userId: number,
  target: Pick<AiTarget, 'provider'>,
  fn: (apiKey: string | null) => Promise<T>,
): Promise<T> =>
  target.provider === 'compatible'
    ? withOptionalKey(userId, 'compatible', fn, db)
    : withApiKey(userId, target.provider, fn, db)
