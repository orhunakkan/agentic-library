import type { TokenScope } from '~/server/access-tokens/input'
import { createAccessToken } from '~/server/access-tokens/store'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { getDb } from '~/server/db'
import { hashToken, newAccessToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import type { User } from '~/server/users'
import { PASSWORD_HASH } from './user-rows'
import { testUser } from './users'

/** The public API's tests' shared setup: a reader with a token and a session, and GET requests made as them. */

export const origin = getConfig().appOrigin
const cookieName = sessionCookieName()

export interface ApiReader {
  user: User
  token: string
  cookie: string
}

let readers = 0

/** A reader with a bearer token of `scope` and a session cookie. */
export async function apiReader(scope: TokenScope = 'read'): Promise<ApiReader> {
  readers += 1
  const user = await testUser(getDb(), `reader${readers}`, PASSWORD_HASH)
  const token = newAccessToken()
  const made = await createAccessToken(getDb(), {
    userId: user.id,
    tokenHash: hashToken(token),
    name: 'api tests',
    days: 1,
    scope,
    ip: null,
    userAgent: 'api tests',
  })
  if (made === 'quota') throw new Error('quota')
  const session = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(session), userId: user.id, ip: null, userAgent: 'api tests' })
  return { user, token, cookie: `${cookieName}=${session}` }
}

/** A GET to `path` on the app, with a bearer token, a cookie, both or neither. */
export function get(path: string, { bearer, cookie }: { bearer?: string; cookie?: string } = {}): Request {
  const headers: Record<string, string> = {}
  if (bearer) headers.authorization = `Bearer ${bearer}`
  if (cookie) headers.cookie = cookie
  return new Request(`${origin}${path}`, { headers })
}

export interface SendOptions {
  bearer?: string
  cookie?: string
  /** The `Origin` a browser would send; none when left out, as a script sends none. */
  from?: string
  /** Sent as JSON; no body at all when left out. */
  body?: unknown
}

/** A write to `path` on the app, with a JSON body when one is given. */
export function send(method: string, path: string, { bearer, cookie, from, body }: SendOptions = {}): Request {
  const headers: Record<string, string> = {}
  if (bearer) headers.authorization = `Bearer ${bearer}`
  if (cookie) headers.cookie = cookie
  if (from) headers.origin = from
  if (body !== undefined) headers['content-type'] = 'application/json'
  return new Request(`${origin}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

/** A JSON-RPC message posted to the MCP endpoint as a client posts it, with whatever headers the test gives. */
export function mcpPost(message: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${origin}/api/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify(message),
  })
}

/** A response's status and JSON body. */
export async function read(response: Response): Promise<[number, unknown]> {
  return [response.status, await response.json()]
}
