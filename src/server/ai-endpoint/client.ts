import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import type { AskErrorCode } from '../../shared/ask/events.ts'
import { countedFetch } from '../metrics.ts'
import { openAiErrorCode } from '../openai.ts'
import { BlockedAddress } from './guarded-fetch.ts'

/** As long as GPT gets: a slow local model may take minutes over a long answer. */
export const COMPATIBLE_TIMEOUT_MS = 10 * 60_000

/** The SDK insists on a key; without one the client sends this, and its fetch drops the header that carries it. */
const NO_KEY = 'no-key'

export interface CompatibleClientOptions {
  endpoint: { baseUrl: string }
  apiKey: string | null
  /** The guarded fetch, so every call is checked as the endpoint was when it was saved. */
  fetch: typeof fetch
  /** How long a call may take, COMPATIBLE_TIMEOUT_MS unless the caller needs an answer sooner. */
  timeoutMs?: number
}

function withoutAuthorization(doFetch: typeof fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers)
    headers.delete('authorization')
    return doFetch(input, { ...init, headers })
  }
}

/**
 * A client for a reader's OpenAI-compatible endpoint, at the base URL they saved. Like openAiClient it reads nothing
 * from the environment and never logs, and it doesn't retry: a reader's own server answers once. Each call counts in
 * the metrics, under `endpoint`.
 */
export function compatibleClient({
  endpoint,
  apiKey,
  fetch: doFetch,
  timeoutMs = COMPATIBLE_TIMEOUT_MS,
}: CompatibleClientOptions): OpenAI {
  return new OpenAI({
    apiKey: apiKey ?? NO_KEY,
    baseURL: endpoint.baseUrl,
    organization: null,
    project: null,
    webhookSecret: null,
    timeout: timeoutMs,
    maxRetries: 0,
    logLevel: 'off',
    fetch: countedFetch('endpoint', apiKey ? doFetch : withoutAuthorization(doFetch)),
  })
}

/** Whether an endpoint answered 400 because it can't follow a JSON schema, as some servers can't. */
export const refusesResponseFormat = (error: unknown) =>
  error instanceof OpenAI.APIError && error.status === 400 && /response_format|json_schema/i.test(error.message)

/** What an endpoint that can't follow a JSON schema is asked instead, at the end of the reader's last message. */
export const schemaInstruction = (schema: unknown) =>
  `Answer with one JSON object, and nothing else, that follows this JSON schema:\n${JSON.stringify(schema)}`

/**
 * An endpoint's failure as Ask reports it: a connection that failed, or an address the guard refused, is unreachable;
 * an answer from the server is read as GPT's are.
 */
export function compatibleErrorCode(error: unknown): Exclude<AskErrorCode, 'bad_format'> | null {
  if (error instanceof BlockedAddress || error instanceof OpenAI.APIConnectionError) return 'unreachable'
  return openAiErrorCode(error)
}

/**
 * An endpoint's failure as the log may say it: its status, or the kind of error. The SDK puts the whole answer in its
 * message, and an endpoint may echo back the book text it was sent, or flood the log.
 */
export function endpointFailure(error: unknown): Error {
  if (error instanceof OpenAI.APIError) return new Error(`The endpoint answered ${error.status ?? 'without a status'}`)
  return new Error(`The endpoint failed (${error instanceof Error ? error.name : typeof error})`)
}

/** A completion's text, or null when the endpoint's content filter stopped it; and the tokens it spent. */
export function completionAnswer(completion: Pick<OpenAI.Chat.Completions.ChatCompletion, 'choices' | 'usage'>) {
  const choice = completion.choices[0]
  return {
    text: choice?.finish_reason === 'content_filter' ? null : (choice?.message.content ?? ''),
    inputTokens: completion.usage?.prompt_tokens ?? 0,
    outputTokens: completion.usage?.completion_tokens ?? 0,
  }
}
