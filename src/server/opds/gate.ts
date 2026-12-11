import '@tanstack/react-start/server-only'
import { NO_STORE, noStoreText, retryAfterHeader } from '../auth.ts'
import { getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { takePace } from '../pace.ts'
import { logError } from '../redact.ts'
import { hashToken } from '../security.ts'
import { parseBasic } from './basic.ts'
import { findOpdsKey, type OpdsKeyOwner } from './keys.ts'

/** What a catalogue request's work gets: the database, the key's owner and the request's URL. */
export interface OpdsContext {
  db: Pool
  owner: OpdsKeyOwner
  url: URL
}

const SIGN_IN = 'Sign in with your username and an e-reader key from your account page.'

/** The one answer for every way sign-in can fail, so it doesn't say which part was wrong. */
function challenge(): Response {
  const response = noStoreText(401, SIGN_IN)
  response.headers.set('www-authenticate', 'Basic realm="Folio", charset="UTF-8"')
  return response
}

function limited(retryAt: Date): Response {
  const response = noStoreText(429, 'Too many requests. Try again later.')
  response.headers.set('retry-after', retryAfterHeader(retryAt, Date.now()))
  return response
}

export const opdsNotFound = () => noStoreText(404, 'Not found')

/**
 * Serves one OPDS catalogue request. The e-reader signs in with HTTP Basic: the username, and an e-reader key as the
 * password. The session cookie isn't read, so a browser that opens the catalogue gets its own sign-in prompt. Each
 * request counts toward the reader's public API reads. Every answer is kept out of caches.
 */
export async function opdsRequest(
  request: Request,
  log: string,
  work: (ctx: OpdsContext) => Promise<Response>,
): Promise<Response> {
  const response = await answer(request, log, work)
  response.headers.set('cache-control', NO_STORE)
  return response
}

async function answer(request: Request, log: string, work: (ctx: OpdsContext) => Promise<Response>) {
  const credentials = parseBasic(request.headers.get('authorization'))
  if (!credentials) return challenge()
  if (!isDatabaseConfigured()) return noStoreText(503, 'The catalogue is unavailable. Try again later.')
  try {
    const db = getDb()
    const owner = await findOpdsKey(db, hashToken(credentials.key))
    if (!owner || owner.username !== credentials.username) return challenge()
    const retryAt = await takePace(db, 'api-read', String(owner.userId))
    if (retryAt) return limited(retryAt)
    return await work({ db, owner, url: new URL(request.url) })
  } catch (error) {
    logError(log, error)
    return noStoreText(500, 'Something went wrong. Try again in a few minutes.')
  }
}
