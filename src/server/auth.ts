import '@tanstack/react-start/server-only'
import { DEFAULT_AFTER_SIGN_IN } from '../shared/lib/safe-next.ts'
import { parseAuthorization, type TokenScope } from './access-tokens/input.ts'
import { findAccessToken, type TokenUser } from './access-tokens/store.ts'
import { getConfig } from './config.ts'
import { type Db, getDb, isDatabaseConfigured } from './db.ts'
import { findAppToken } from './oauth/store.ts'
import { logError } from './redact.ts'
import { noteRequestUser } from './request-context.ts'
import { clientIp, hashToken, isSameOrigin, isWellFormedToken } from './security.ts'
import { findSession, type SessionUser } from './sessions.ts'
import { signedInEndpoints } from './signed-in.ts'
import type { Role } from './users.ts'

export interface Viewer {
  username: string
  role: Role
}

export const NO_STORE = 'private, no-store'

export function sessionCookieName(secure = getConfig().cookieSecure): string {
  return secure ? '__Host-session' : 'session'
}

export function readCookie(headers: Headers, name: string): string | undefined {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return undefined
}

export function readSessionToken(headers: Headers): string | undefined {
  const token = readCookie(headers, sessionCookieName())
  return isWellFormedToken(token) ? token : undefined
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return httpOnlyCookie(sessionCookieName(), token, maxAgeSeconds)
}

/** A cookie for the whole site that scripts can't read, and that other sites' forms don't send. */
export function httpOnlyCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure = getConfig().cookieSecure,
): string {
  return [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

export function clearSessionCookie(): string {
  return sessionCookie('', 0)
}

export function requestIp(request: Request): string | null {
  return clientIp(request.headers, (request as Request & { ip?: string }).ip, getConfig().trustedProxies)
}

/**
 * The session lookup for each request, so one request looks it up once. Two processes: safe, as a request reaches one
 * process.
 */
const lookups = new WeakMap<Request, Promise<SessionUser | null>>()

export function sessionForRequest(request: Request): Promise<SessionUser | null> {
  let lookup = lookups.get(request)
  if (!lookup) {
    const token = readSessionToken(request.headers)
    lookup =
      !token || !isDatabaseConfigured()
        ? Promise.resolve(null)
        : findSession(getDb(), hashToken(token)).then(
            (session) => {
              if (session) noteRequestUser(session.userId)
              return session
            },
            (error: unknown) => {
              logError('session lookup', error)
              return null
            },
          )
    lookups.set(request, lookup)
  }
  return lookup
}

/** Who reads a book on this request, for `openBook`: the database and the signed-in user's id, or null for each when there is no database or nobody is signed in. */
export async function readerOf(request: Request): Promise<{ db: Db | null; userId: number | null }> {
  if (!isDatabaseConfigured()) return { db: null, userId: null }
  const session = await sessionForRequest(request)
  return { db: getDb(), userId: session?.userId ?? null }
}

export type Caller = { ok: true; session: SessionUser } | { ok: false; response: Response }

export async function signedInCaller(request: Request, signedOut: () => Response): Promise<Caller> {
  if (!isSameOrigin(request.headers, getConfig().appOrigin)) return { ok: false, response: forbidden() }
  const session = await sessionForRequest(request)
  return session ? { ok: true, session } : { ok: false, response: signedOut() }
}

/** The access token lookup for each request. Two processes: safe, as a request reaches one process. */
const tokenLookups = new WeakMap<Request, Promise<BearerUser | null>>()

/** Who a bearer token acts for: an access token's owner, or the reader who connected the app. */
type BearerUser = Omit<TokenUser, 'tokenId'> & { tokenId: string | null; appId: string | null }

/** Looks a token up by its hash, as the kind it says it is. */
async function bearerUser(kind: 'bearer' | 'app', tokenHash: Buffer): Promise<BearerUser | null> {
  if (kind === 'app') {
    const user = await findAppToken(getDb(), tokenHash)
    return user && { ...user, tokenId: null }
  }
  const user = await findAccessToken(getDb(), tokenHash)
  return user && { ...user, appId: null }
}

function tokenForRequest(request: Request, kind: 'bearer' | 'app', token: string): Promise<BearerUser | null> {
  let lookup = tokenLookups.get(request)
  if (!lookup) {
    lookup = !isDatabaseConfigured()
      ? Promise.resolve(null)
      : bearerUser(kind, hashToken(token)).catch((error) => {
          logError('access token lookup', error)
          return null
        })
    tokenLookups.set(request, lookup)
  }
  return lookup
}

/** A caller the API let in: by the cookie (no scope, it reaches everything) or by a token, with that token's scope. */
export type ApiCaller =
  | {
      ok: true
      session: SessionUser
      via: 'cookie' | 'token'
      tokenId: string | null
      /** The connected app whose token it is, when it isn't an access token. */
      appId: string | null
      scope: TokenScope | null
    }
  | { ok: false; response: Response }

function challenged(response: Response, invalidToken: boolean): Response {
  response.headers.set('www-authenticate', invalidToken ? 'Bearer error="invalid_token"' : 'Bearer')
  return response
}

/**
 * Who is calling an API endpoint. `apps` says the endpoint takes connected apps' tokens too and has checked the
 * `Origin` for itself, as the MCP server does; anywhere else an app's token is no good, and a token from another site's
 * page is refused.
 */
export async function apiCaller(request: Request, signedOut: () => Response, apps = false): Promise<ApiCaller> {
  const auth = parseAuthorization(request.headers.get('authorization'))
  const appOrigin = getConfig().appOrigin
  if (auth.kind === 'none') {
    if (request.method !== 'GET' && !isSameOrigin(request.headers, appOrigin))
      return { ok: false, response: forbidden() }
    const session = await sessionForRequest(request)
    return session
      ? { ok: true, session, via: 'cookie', tokenId: null, appId: null, scope: null }
      : { ok: false, response: challenged(signedOut(), false) }
  }
  const origin = request.headers.get('origin')
  if (!apps && origin !== null && origin !== appOrigin) return { ok: false, response: forbidden() }
  if (auth.kind === 'invalid') return { ok: false, response: challenged(signedOut(), auth.bearer) }
  const user = auth.kind === 'app' && !apps ? null : await tokenForRequest(request, auth.kind, auth.token)
  if (!user) return { ok: false, response: challenged(signedOut(), true) }
  const { tokenId, appId, scope, ...session } = user
  noteRequestUser(session.userId)
  return { ok: true, session, via: 'token', tokenId, appId, scope }
}

export function handleMe(request: Request): Promise<Response> {
  return signedInEndpoints({ via: 'api', scope: 'read', maxBytes: 0 }).post(
    request,
    { log: 'me', body: 'none' },
    async ({ session: { username, role }, via }) => noStoreJson(200, { username, role, via }),
  )
}

export function seeOther(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { location, 'cache-control': NO_STORE, ...headers } })
}

export function noStoreJson(status: number, body: object): Response {
  return Response.json(body, { status, headers: { 'cache-control': NO_STORE } })
}

export function noStoreText(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': NO_STORE },
  })
}

/** A 429's `Retry-After` value: the whole seconds from `now` (milliseconds) until `retryAt`, at least 1. */
export function retryAfterHeader(retryAt: Date, now: number): string {
  return String(Math.max(1, Math.ceil((retryAt.getTime() - now) / 1000)))
}

/** A file to download, named `fileName`, of `type`, kept out of every cache. */
export function attachment(body: string, fileName: string, type: string): Response {
  return new Response(body, {
    headers: {
      'content-type': type,
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': NO_STORE,
    },
  })
}

export function toSignIn(next: string): Response {
  return new Response(null, { status: 302, headers: { location: loginHref(next), 'cache-control': NO_STORE } })
}

export function forbidden(): Response {
  return new Response('Forbidden', {
    status: 403,
    headers: { 'content-type': 'text/plain', 'cache-control': NO_STORE },
  })
}

export function loginHref(next: string): string {
  return `/login?next=${encodeURIComponent(next)}`
}

/** The sign-in page saying `error`, with `next` unless it is where signing in goes anyway. */
export function loginWith(error: string, next: string): string {
  const query = new URLSearchParams({ error })
  if (next !== DEFAULT_AFTER_SIGN_IN) query.set('next', next)
  return `/login?${query}`
}
