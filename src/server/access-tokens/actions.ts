import '@tanstack/react-start/server-only'
import type { ApiTokenError } from '../../shared/api/v1.ts'
import { recordEvent } from '../audit.ts'
import { forbidden, noStoreJson, requestIp } from '../auth.ts'
import { getConfig } from '../config.ts'
import { recheckPassword } from '../current-password.ts'
import { type Db, getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { readJsonOr } from '../json-body.ts'
import { type Attempt, markSucceeded } from '../login-attempts.ts'
import { logError } from '../redact.ts'
import { hashToken, newAccessToken } from '../security.ts'
import { checkSignIn, checkSignInCode, finishSignIn, recordCodeRequired, type SignInRefusal } from '../sign-in.ts'
import { insufficientScope, signedInEndpoints } from '../signed-in.ts'
import { twoStepOn } from '../totp/store.ts'
import { normalizeUsername, type User } from '../users.ts'
import {
  isTokenId,
  parseAccountTokenCreate,
  parseTokenCreate,
  parseTokenRevoke,
  scopeCovers,
  type TokenCreateInput,
} from './input.ts'
import {
  type AccessTokenRow,
  createAccessToken,
  listAccessTokens,
  MAX_ACCESS_TOKENS,
  revokeAccessToken,
  sweepAccessTokens,
} from './store.ts'
import { toAccessTokenView } from './view.ts'

/** The largest bodies the token endpoints read. */
export const MAX_CREATE_BYTES = 8 * 1024
export const MAX_REVOKE_BYTES = 1024

/** The token endpoints' refusals, as the public API's schema names them. */
export type TokenProblem = ApiTokenError

/** Deletes ended tokens after the answer, logging a failure rather than failing the request. */
function sweepSoon(db: Db): void {
  void sweepAccessTokens(db).catch((error) => logError('access token sweep', error))
}

const tokens = signedInEndpoints<TokenProblem>({ via: 'api', scope: 'read', maxBytes: MAX_REVOKE_BYTES })
const { fail } = tokens

/** A sign-in refused: a blocked address is told so, and any other isn't told why. */
const refused = (refusal: SignInRefusal) =>
  refusal === 'ip blocked' ? fail(429, 'limited') : fail(401, 'invalid_credentials')

/** Makes the reader a token, with the request's address and user agent, or answers 'quota' when they have their most. */
async function makeToken(
  db: Pool,
  request: Request,
  userId: number,
  { name, days, scope }: Pick<TokenCreateInput, 'name' | 'days' | 'scope'>,
): Promise<(AccessTokenRow & { token: string }) | 'quota'> {
  const token = newAccessToken()
  const made = await createAccessToken(db, {
    userId,
    tokenHash: hashToken(token),
    name,
    days,
    scope,
    ip: requestIp(request),
    userAgent: request.headers.get('user-agent') ?? '',
  })
  return made === 'quota' ? made : { ...made, token }
}

/** Verifies the second sign-in step when two-step auth is enabled, returning the updated attempt or a refusal. */
async function verifyTwoStep(
  db: Pool,
  user: User,
  code: string | undefined,
  passwordAttempt: Attempt,
  ip: string | null,
): Promise<{ ok: true; attempt: Attempt } | { ok: false; response: Response }> {
  if (!(await twoStepOn(db, user.id))) return { ok: true, attempt: passwordAttempt }
  if (code === undefined) {
    await recordCodeRequired(db, { user, ip, via: 'token' })
    return { ok: false, response: fail(401, 'code_required') }
  }
  const second = await checkSignInCode(db, { user, code, passwordAttempt, ip, via: 'token' })
  if (!second.ok) return { ok: false, response: refused(second.refusal) }
  return { ok: true, attempt: second.attempt }
}

export async function handleTokenCreate(request: Request): Promise<Response> {
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== getConfig().appOrigin) return forbidden()
  if (!isDatabaseConfigured()) return fail(503, 'unavailable')
  const body = await readJsonOr(request, MAX_CREATE_BYTES, (status) => fail(status, 'invalid'))
  if (!body.ok) return body.response
  const input = parseTokenCreate(body.value)
  if (!input) return fail(400, 'invalid')
  const db = getDb()
  const ip = requestIp(request)
  try {
    const username = normalizeUsername(input.username).slice(0, 64)
    const check = await checkSignIn(db, { username, password: input.password, ip, via: 'token' })
    if (!check.ok) return refused(check.refusal)
    const verified = await verifyTwoStep(db, check.user, input.code, check.attempt, ip)
    if (!verified.ok) return verified.response
    const made = await makeToken(db, request, check.user.id, input)
    if (made === 'quota') {
      await markSucceeded(db, verified.attempt)
      return fail(409, 'quota', { max: MAX_ACCESS_TOKENS })
    }
    await finishSignIn(db, { attempt: verified.attempt, userId: check.user.id, ip, via: 'token' })
    await recordEvent(db, 'token.created', {
      userId: check.user.id,
      ip,
      detail: { id: made.id, name: made.name, expiresAt: made.expiresAt.toISOString(), scope: made.scope },
    })
    sweepSoon(db)
    return noStoreJson(201, {
      token: made.token,
      tokenType: 'Bearer',
      expiresAt: made.expiresAt.toISOString(),
      id: made.id,
      name: made.name,
      scope: made.scope,
    })
  } catch (error) {
    logError('access token create', error)
    return fail(500, 'failed')
  }
}

/** Making a token on the account page: same-origin, with the session cookie alone, so a token can't make tokens. */
const accountTokens = signedInEndpoints<TokenProblem>({ maxBytes: MAX_CREATE_BYTES })

export const handleTokenCreateSignedIn = (request: Request) =>
  accountTokens.post(
    request,
    { log: 'access token create (account page)', parse: parseAccountTokenCreate },
    async ({ session, db, input }) => {
      const ip = requestIp(request)
      const check = await recheckPassword(db, session, input.password, ip, 'token')
      if (check === 'locked') return accountTokens.fail(429, 'limited')
      if (check === 'wrong') return accountTokens.fail(401, 'invalid_credentials')
      const made = await makeToken(db, request, session.userId, input)
      if (made === 'quota') return accountTokens.fail(409, 'quota', { max: MAX_ACCESS_TOKENS })
      const expiresAt = made.expiresAt.toISOString()
      await recordEvent(db, 'token.created', {
        userId: session.userId,
        ip,
        detail: { id: made.id, name: made.name, expiresAt, scope: made.scope, via: 'account page' },
      })
      sweepSoon(db)
      return noStoreJson(201, {
        token: made.token,
        tokenType: 'Bearer',
        id: made.id,
        name: made.name,
        scope: made.scope,
        expiresAt,
      })
    },
  )

export const handleTokenList = (request: Request) =>
  tokens.post(request, { log: 'access token list', body: 'none' }, async ({ session, db, tokenId }) => {
    const rows = await listAccessTokens(db, session.userId)
    return noStoreJson(200, { tokens: rows.map((row) => toAccessTokenView(row, tokenId)) })
  })

export const handleTokenRevoke = (request: Request, id: string) =>
  tokens.post(
    request,
    {
      log: 'access token revoke',
      /** A token may end itself on read scope; ending another token is a change, so it needs write. */
      before: ({ tokenId, scope }) => {
        const target = id === 'current' ? tokenId : id
        if (target === null || !isTokenId(target)) return fail(404, 'not_found')
        if (scope !== null && target !== tokenId && !scopeCovers(scope, 'write')) return insufficientScope('write')
        return target
      },
      parse: (value) => parseTokenRevoke(value) || null,
    },
    async ({ session, db, pre: target }) => {
      if (!(await revokeAccessToken(db, session.userId, target))) return fail(404, 'not_found')
      await recordEvent(db, 'token.revoked', {
        userId: session.userId,
        ip: requestIp(request),
        detail: { id: target, via: 'self' },
      })
      return noStoreJson(200, { revoked: true })
    },
  )
