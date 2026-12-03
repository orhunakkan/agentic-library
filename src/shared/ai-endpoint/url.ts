import { ALWAYS_BLOCKED, BLOCKED_RANGES, blockedAddress } from '../articles/ranges.ts'

export const MAX_ENDPOINT_URL_LENGTH = 500

export interface EndpointUrlOptions {
  /** Whether the server lets readers' endpoints reach private and loopback addresses, and plain http with them. */
  allowPrivate: boolean
}

/**
 * Why a base URL can't be used: it isn't one (or has a password, a query or a fragment, or is too long), it is plain
 * http on a server that allows only https, or it is an address literal in a blocked range.
 */
export type EndpointUrlProblem = 'url' | 'scheme' | 'address'

export type EndpointUrlResult = { ok: true; url: URL } | { ok: false; problem: EndpointUrlProblem }

/**
 * The base URL of a reader's OpenAI-compatible endpoint, as their provider documents it (usually ending in /v1), with
 * trailing slashes dropped; or why this server may not call it. A name is checked again, by its addresses, on every
 * call.
 */
export function readEndpointUrl(text: string, { allowPrivate }: EndpointUrlOptions): EndpointUrlResult {
  const input = text.trim()
  const url = URL.parse(input)
  if (!url?.hostname || input.length > MAX_ENDPOINT_URL_LENGTH || /[?#\s]/.test(input) || url.username || url.password)
    return { ok: false, problem: 'url' }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, problem: 'url' }
  if (url.protocol === 'http:' && !allowPrivate) return { ok: false, problem: 'scheme' }
  const ranges = allowPrivate ? ALWAYS_BLOCKED : BLOCKED_RANGES
  if (blockedAddress(url.hostname.replace(/^\[|\]$/g, ''), ranges) === true) return { ok: false, problem: 'address' }
  url.pathname = url.pathname.replace(/\/+$/, '')
  return { ok: true, url }
}

/** The base URL, or null when this server may not call it. */
export function parseEndpointUrl(text: string, options: EndpointUrlOptions): URL | null {
  const read = readEndpointUrl(text, options)
  return read.ok ? read.url : null
}

/** The saved form of a base URL: its address without a trailing slash, ready to put a path after. */
export const endpointBase = (url: URL) => url.href.replace(/\/+$/, '')
