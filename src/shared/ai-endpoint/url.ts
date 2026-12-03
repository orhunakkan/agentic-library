import { ALWAYS_BLOCKED, BLOCKED_RANGES, blockedAddress } from '../articles/ranges.ts'

export const MAX_ENDPOINT_URL_LENGTH = 500

export interface EndpointUrlOptions {
  /** Whether the server lets readers' endpoints reach private and loopback addresses, and plain http with them. */
  allowPrivate: boolean
}

/**
 * The base URL of a reader's OpenAI-compatible endpoint, as their provider documents it (usually ending in /v1), with
 * trailing slashes dropped; or null when it isn't one this server may call. A name is checked again, by its
 * addresses, on every call.
 */
export function parseEndpointUrl(text: string, { allowPrivate }: EndpointUrlOptions): URL | null {
  const input = text.trim()
  if (!input || input.length > MAX_ENDPOINT_URL_LENGTH || /[?#\s]/.test(input)) return null
  const url = URL.parse(input)
  if (!url?.hostname) return null
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) return null
  if (url.username || url.password) return null
  const literal = blockedAddress(url.hostname.replace(/^\[|\]$/g, ''), allowPrivate ? ALWAYS_BLOCKED : BLOCKED_RANGES)
  if (literal === true) return null
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}
