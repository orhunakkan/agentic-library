import { isWellFormedOpdsKey } from '../security.ts'
import { normalizeUsername } from '../users.ts'

/** Longer than any username and key could make it: a header past this isn't decoded. */
const MAX_HEADER = 512

/** Standard base64 with its padding, as RFC 7617 sends the pair. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * Reads an `Authorization: Basic` header as an e-reader sends it: the username and an e-reader key, decoded as UTF-8
 * and split at the first colon. The username is trimmed and lowercased, as sign-in does, and the key is trimmed of
 * whitespace pasted around it. Null for any other scheme, bad base64 or UTF-8, an empty username, or a key that isn't
 * well formed.
 */
export function parseBasic(header: string | null): { username: string; key: string } | null {
  if (header === null || header.length > MAX_HEADER) return null
  const match = /^basic +(\S+)$/i.exec(header.trim())
  const encoded = match?.[1]
  if (!encoded || !BASE64.test(encoded)) return null
  let pair: string
  try {
    pair = utf8.decode(Buffer.from(encoded, 'base64'))
  } catch {
    return null
  }
  const colon = pair.indexOf(':')
  if (colon < 0) return null
  const username = normalizeUsername(pair.slice(0, colon))
  const key = pair.slice(colon + 1).trim()
  return username && isWellFormedOpdsKey(key) ? { username, key } : null
}
