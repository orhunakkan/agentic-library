import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'

/** Readwise's public API, documented at https://readwise.io/api_deets. */

const CHECK_TIMEOUT_MS = 10_000

export interface ReadwiseOptions {
  fetch?: typeof fetch
  base?: string
}

const readwiseBase = (options: ReadwiseOptions) => options.base ?? getConfig().readwiseApiBase

/** The `Authorization` header Readwise asks for: `Token <token>`. */
const readwiseAuth = (key: string) => ({ authorization: `Token ${key}` })

/**
 * Calls Readwise at `path` with the reader's token, refusing redirects and giving up after `timeoutMs`. Folio needs
 * only the answer's status and headers, so its body is never read.
 */
export async function callReadwise(
  key: string,
  path: string,
  request: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs: number },
  options: ReadwiseOptions,
): Promise<Response> {
  const { timeoutMs, headers, ...init } = request
  const response = await (options.fetch ?? fetch)(`${readwiseBase(options)}${path}`, {
    ...init,
    headers: { ...readwiseAuth(key), ...headers },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  })
  await response.body?.cancel().catch(() => {})
  return response
}

/**
 * Readwise doesn't document its tokens' format, so this only refuses what can't be one: anything but 20 to 100 letters
 * and digits. Asking Readwise decides the rest.
 */
export const readwiseKeyProblem = (key: string): 'shape' | null => (/^[A-Za-z0-9]{20,100}$/.test(key) ? null : 'shape')

const DEFAULT_RETRY_AFTER = 60
const MAX_RETRY_AFTER = 24 * 60 * 60

/**
 * How long a 429's `Retry-After` asks Folio to wait, in seconds: a number of seconds or an HTTP date. A missing,
 * unreadable or past value waits a minute, and no value waits longer than a day.
 */
export function retryAfterSeconds(header: string | null, nowMs: number): number {
  const text = header?.trim() ?? ''
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - nowMs) / 1000)
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_AFTER
  return Math.min(seconds, MAX_RETRY_AFTER)
}

export type ReadwiseKeyCheck = 'valid' | 'rejected' | 'unavailable'

/** Asks Readwise's auth endpoint about `key`: it answers 204 for a good token. */
export async function checkReadwiseKey(
  key: string,
  options: ReadwiseOptions = {},
): Promise<{ result: ReadwiseKeyCheck; status?: number }> {
  try {
    const response = await callReadwise(key, '/api/v2/auth/', { timeoutMs: CHECK_TIMEOUT_MS }, options)
    if (response.status === 204) return { result: 'valid', status: 204 }
    if (response.status === 401 || response.status === 403) return { result: 'rejected', status: response.status }
    return { result: 'unavailable', status: response.status }
  } catch {
    return { result: 'unavailable' }
  }
}
