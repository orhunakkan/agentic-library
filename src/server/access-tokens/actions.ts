import '@tanstack/react-start/server-only'
import type { ApiTokenError } from '../../shared/api/v1.ts'
import { recordEvent } from '../audit.ts'
import { forbidden, noStoreJson, requestIp } from '../auth.ts'
import { getConfig } from '../config.ts'
import { recheckPassword } from '../current-password.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { readJsonOr } from '../json-body.ts'
import { markSucceeded } from '../login-attempts.ts'
import { logError } from '../redact.ts'
import { hashToken, newAccessToken } from '../security.ts'
import { checkSignIn, checkSignInCode, finishSignIn, recordCodeRequired, type SignInRefusal } from '../sign-in.ts'
import { insufficientScope, signedInEndpoints } from '../signed-in.ts'
import { twoStepOn } from '../totp/store.ts'
import { normalizeUsername } from '../users.ts'
import { isTokenId, parseAccountTokenCreate, parseTokenCreate, parseTokenRevoke, scopeCovers } from './input.ts'
import {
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
    let { attempt } = check
    if (await twoStepOn(db, check.user.id)) {
      if (input.code === undefined) {
        await recordCodeRequired(db, { user: check.user, ip, via: 'token' })
        return fail(401, 'code_required')
      }
      const second = await checkSignInCode(db, {
        user: check.user,
        code: input.code,
        passwordAttempt: attempt,
        ip,
        via: 'token',
      })
      if (!second.ok) return refused(second.refusal)
      attempt = second.attempt
    }
    const token = newAccessToken()
    const made = await createAccessToken(db, {
      userId: check.user.id,
      tokenHash: hashToken(token),
      name: input.name,
      days: input.days,
      scope: input.scope,
      ip,
      userAgent: request.headers.get('user-agent') ?? '',
    })
    if (made === 'quota') {
      await markSucceeded(db, attempt)
      return fail(409, 'quota', { max: MAX_ACCESS_TOKENS })
    }
    await finishSignIn(db, { attempt, userId: check.user.id, ip, via: 'token' })
    await recordEvent(db, 'token.created', {
      userId: check.user.id,
      ip,
      detail: { id: made.id, name: made.name, expiresAt: made.expiresAt.toISOString(), scope: made.scope },
    })
    sweepSoon(db)
    return noStoreJson(201, {
      token,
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
      const token = newAccessToken()
      const made = await createAccessToken(db, {
        userId: session.userId,
        tokenHash: hashToken(token),
        name: input.name,
        days: input.days,
        scope: input.scope,
        ip,
        userAgent: request.headers.get('user-agent') ?? '',
      })
      if (made === 'quota') return accountTokens.fail(409, 'quota', { max: MAX_ACCESS_TOKENS })
      const expiresAt = made.expiresAt.toISOString()
      await recordEvent(db, 'token.created', {
        userId: session.userId,
        ip,
        detail: { id: made.id, name: made.name, expiresAt, scope: made.scope, via: 'account page' },
      })
      sweepSoon(db)
      return noStoreJson(201, {
        token,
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
