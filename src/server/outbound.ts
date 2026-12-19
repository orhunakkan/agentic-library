import '@tanstack/react-start/server-only'
import { getConfig } from './config.ts'
import { readCapped } from './json-body.ts'
import { logError } from './redact.ts'

export type OutboundProblem = 'busy' | 'unavailable' | 'not-found' | 'too-large'
export type OutboundResult =
  | { ok: true; status: number; body: Uint8Array<ArrayBuffer>; headers: Headers }
  | { ok: false; problem: OutboundProblem }

export interface OutboundOptions {
  accept: string
  maxBytes: number
  timeoutMs: number
  redirects: number
  allowRedirect: (target: URL) => boolean
  userAgent: string
  headers?: Record<string, string>
  passStatuses?: readonly number[]
  log: { label: string; path: (url: URL) => string }
  fetch?: typeof fetch
  signal?: AbortSignal
}

/** What a site's client read from an answer, or why it has none. */
export type Fetched<T> = { ok: true; value: T } | { ok: false; problem: OutboundProblem }

/** What a site's client may be given: a stand-in for `fetch`, which tests pass, and when to give up. */
export interface SiteOptions {
  fetch?: typeof fetch
  /** Ends what is asked of every site together, and asks nothing more once it has. */
  signal?: AbortSignal
}

/** How Folio names itself to other sites: its origin, and a contact when one is configured. */
export function folioUserAgent(contact: string | null = null): string {
  const { appOrigin } = getConfig()
  return contact ? `Folio (${contact}; +${appOrigin})` : `Folio (+${appOrigin})`
}

/** Answers from another site by URL, each kept for `maxAgeMs`, and at most `max` of them, the oldest dropped first. */
export function answerCache(maxAgeMs: number, max: number) {
  const entries = new Map<string, { at: number; value: unknown }>()
  return {
    get(url: string): { value: unknown } | undefined {
      const hit = entries.get(url)
      if (!hit) return undefined
      if (Date.now() - hit.at > maxAgeMs) {
        entries.delete(url)
        return undefined
      }
      return { value: hit.value }
    },
    set(url: string, value: unknown): void {
      entries.delete(url)
      entries.set(url, { at: Date.now(), value })
      while (entries.size > max) entries.delete(entries.keys().next().value as string)
    },
    clear: () => entries.clear(),
  }
}

class Failure extends Error {
  /** `status` is the HTTP status refused with, for the log, which tells a bad key from a site that is down. */
  constructor(
    readonly problem: OutboundProblem,
    readonly status?: number,
  ) {
    super(problem)
  }
}

/** The successful answer, its body read up to `max` bytes; a longer body is a too-large failure. */
async function okAnswer(response: Response, max: number): Promise<OutboundResult> {
  const bytes = await readCapped(response, max)
  if (!bytes) throw new Failure('too-large')
  return { ok: true, status: response.status, body: new Uint8Array(bytes), headers: response.headers }
}

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {})
}

function nextRedirectUrl(response: Response, current: URL, hop: number, options: OutboundOptions): URL {
  const location = response.headers.get('location')
  const next = location ? new URL(location, current) : null
  if (!next || hop >= options.redirects || !options.allowRedirect(next)) throw new Failure('unavailable')
  return next
}

function failureDetail(timedOut: boolean, status: number | undefined): string {
  if (timedOut) return ' (timed out)'
  if (status) return ` (HTTP ${status})`
  return ''
}

export async function fetchCapped(url: string, options: OutboundOptions): Promise<OutboundResult> {
  const doFetch = options.fetch ?? fetch
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), options.timeoutMs)
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal
  let current = new URL(url)
  try {
    for (let hop = 0; ; hop++) {
      const response = await doFetch(current, {
        headers: { ...options.headers, 'user-agent': options.userAgent, accept: options.accept },
        redirect: 'manual',
        signal,
      })
      if (options.passStatuses?.includes(response.status)) return await okAnswer(response, options.maxBytes)
      if (response.status >= 300 && response.status < 400) {
        await cancelBody(response)
        current = nextRedirectUrl(response, current, hop, options)
        continue
      }
      if (response.status === 404) {
        await cancelBody(response)
        return { ok: false, problem: 'not-found' }
      }
      if (response.status === 429 || response.status === 503) throw new Failure('busy', response.status)
      if (!response.ok) throw new Failure('unavailable', response.status)
      return await okAnswer(response, options.maxBytes)
    }
  } catch (error) {
    const { problem, status } = error instanceof Failure ? error : new Failure('unavailable')
    const why = failureDetail(deadline.signal.aborted, status)
    logError(options.log.label, new Error(`${options.log.path(current)}: ${problem}${why}`))
    return { ok: false, problem }
  } finally {
    clearTimeout(timer)
  }
}
