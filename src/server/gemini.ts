import '@tanstack/react-start/server-only'
import { GoogleGenAI, type Interactions } from '@google/genai'
import type { AskErrorCode } from '../shared/ask/events.ts'
import { isObject } from '../shared/lib/json-shape.ts'
import type { KeyCheck } from './anthropic.ts'
import { countedFetch } from './metrics.ts'

const CHECK_TIMEOUT_MS = 10_000
const INVALID_KEY = /API_KEY_INVALID|API key not valid/i

/**
 * Asks Gemini's model list whether it accepts `key`: 200 is valid, 401/403 (or a 400 naming an invalid key) rejected,
 * anything else unavailable.
 */
export async function checkGeminiKey(
  key: string,
  apiBase: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ result: KeyCheck; status?: number }> {
  try {
    const response = await fetchFn(`${apiBase}/v1/models?pageSize=1`, {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      redirect: 'error',
    })
    if (response.status === 200) {
      await response.body?.cancel().catch(() => {})
      return { result: 'valid', status: 200 }
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {})
      return { result: 'rejected', status: response.status }
    }
    if (response.status === 400) {
      const text = await response
        .text()
        .then((body) => body.slice(0, 4096))
        .catch(() => '')
      return { result: INVALID_KEY.test(text) ? 'rejected' : 'unavailable', status: 400 }
    }
    await response.body?.cancel().catch(() => {})
    return { result: 'unavailable', status: response.status }
  } catch {
    return { result: 'unavailable' }
  }
}

/** Accepts Google AI Studio auth keys (`AQ.…`) and legacy standard keys (`AIza…`), 20–300 chars with no whitespace. */
export function isGeminiKeyShape(key: string): boolean {
  return (key.startsWith('AQ.') || key.startsWith('AIza')) && key.length >= 20 && key.length <= 300 && !/\s/.test(key)
}

export interface GeminiClientOptions {
  apiKey: string
  apiBase: string
  timeoutMs: number
  fetch?: typeof fetch
}

/**
 * A client that sends the reader's key only to the configured API base, reads nothing from the environment, and counts
 * each call in the metrics.
 */
export function geminiClient({ apiKey, apiBase, timeoutMs, fetch: doFetch }: GeminiClientOptions): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      baseUrl: apiBase,
      timeout: timeoutMs,
      fetch: countedFetch('gemini', doFetch),
    },
  })
}

/**
 * An interaction's text, its trailing model_output text parts joined, or null when the interaction failed, was cancelled,
 * or refused; and the tokens it spent.
 */
export function interactionAnswer(
  interaction: Pick<Interactions.Interaction, 'status' | 'steps' | 'usage'> & { output_text?: string | null },
) {
  const outputs = (interaction.steps ?? []).filter(
    (step): step is Interactions.ModelOutputStep => step.type === 'model_output',
  )
  const stepText = outputs
    .flatMap((step) => step.content ?? [])
    .flatMap((part) => (part.type === 'text' && part.text ? [part.text] : []))
    .join('')
  const text = stepText || interaction.output_text || ''
  const failed =
    interaction.status === 'cancelled' ||
    interaction.status === 'failed' ||
    (!text && outputs.some((step) => step.error !== undefined))
  return {
    text: failed ? null : text,
    inputTokens: interaction.usage?.total_input_tokens ?? 0,
    outputTokens: interaction.usage?.total_output_tokens ?? 0,
  }
}

/** The error a failed Interactions stream reports in its `error` event. */
export class GeminiResponseError extends Error {
  readonly code: string | null

  constructor(code: string | null, message?: string) {
    super(message || `Gemini response failed${code ? ` (${code})` : ''}`)
    this.name = 'GeminiResponseError'
    this.code = code
  }
}

const TOO_LONG =
  /context[ _]length|context window|maximum (?:context|number of tokens)|too many tokens|input.*too long/i
const BILLING = /billing|insufficient[_ ]quota|credits|payment|billing_not_active|billing_hard_limit/i
const BUSY_CODES = new Set([
  'resource_exhausted',
  'rate_limit_exceeded',
  'unavailable',
  'internal',
  'deadline_exceeded',
  'gateway_timeout',
  'overloaded',
])
const AUTH_CODES = new Set(['unauthenticated', 'permission_denied', 'invalid_api_key'])

function codeOf(code: string | null | undefined, message: string): Exclude<AskErrorCode, 'bad_format'> | null {
  const normalized = code?.toLowerCase() ?? ''
  if (AUTH_CODES.has(normalized) || INVALID_KEY.test(message)) return 'key_rejected'
  if (BILLING.test(normalized) || BILLING.test(message)) return 'billing'
  if (TOO_LONG.test(normalized) || TOO_LONG.test(message)) return 'too_long'
  if (BUSY_CODES.has(normalized)) return 'busy'
  return null
}

function statusOf(error: unknown): number | undefined {
  if (!isObject(error)) return undefined
  if (typeof error.status === 'number') return error.status
  if (typeof error.statusCode === 'number') return error.statusCode
  return undefined
}

export function geminiErrorCode(error: unknown): Exclude<AskErrorCode, 'bad_format'> | null {
  if (error instanceof Error && (error.name === 'APIUserAbortError' || error.name === 'AbortError')) return null
  if (error instanceof GeminiResponseError) return codeOf(error.code, error.message) ?? 'failed'
  const status = statusOf(error)
  const message = error instanceof Error ? error.message : ''
  if (status === 401 || status === 403) return 'key_rejected'
  if (status === 402) return 'billing'
  if (status === 413) return 'too_long'
  const known = codeOf(null, message)
  if (status === 429) return known === 'billing' ? 'billing' : 'busy'
  if (status === 400) return known === 'key_rejected' || known === 'too_long' ? known : 'failed'
  if (status !== undefined && status >= 500) return 'busy'
  return 'failed'
}
