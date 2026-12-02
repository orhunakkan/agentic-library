import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'

/** Readwise's public API, documented at https://readwise.io/api_deets. */

const CHECK_TIMEOUT_MS = 10_000

export interface ReadwiseOptions {
  fetch?: typeof fetch
  base?: string
}

export const readwiseBase = (options: ReadwiseOptions) => options.base ?? getConfig().readwiseApiBase

/** The `Authorization` header Readwise asks for: `Token <token>`. */
export const readwiseAuth = (key: string) => ({ authorization: `Token ${key}` })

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
    const response = await (options.fetch ?? fetch)(`${readwiseBase(options)}/api/v2/auth/`, {
      headers: readwiseAuth(key),
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      redirect: 'error',
    })
    await response.body?.cancel().catch(() => {})
    if (response.status === 204) return { result: 'valid', status: 204 }
    if (response.status === 401 || response.status === 403) return { result: 'rejected', status: response.status }
    return { result: 'unavailable', status: response.status }
  } catch {
    return { result: 'unavailable' }
  }
}
