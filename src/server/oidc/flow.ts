import '@tanstack/react-start/server-only'
import { timingSafeEqual } from 'node:crypto'
import * as client from 'openid-client'
import { isOneOf } from '../../shared/lib/json-shape.ts'
import { DEFAULT_AFTER_SIGN_IN, safeNext } from '../../shared/lib/safe-next.ts'
import { isPrivileged } from '../../shared/permissions.ts'
import { startSession } from '../account-actions.ts'
import { setRole } from '../admin/store.ts'
import { recordEvent } from '../audit.ts'
import {
  forbidden,
  httpOnlyCookie,
  loginHref,
  loginWith,
  NO_STORE,
  readCookie,
  requestIp,
  sessionForRequest,
} from '../auth.ts'
import { getConfig, type OidcConfig } from '../config.ts'
import { checkCurrentPassword } from '../current-password.ts'
import { getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { parseEmail } from '../email/input.ts'
import { formField, readForm, SIGNED_OUT_FORM_BYTES } from '../json-body.ts'
import { discardAttempt } from '../login-attempts.ts'
import { OIDC_START_LIMIT, overLimit } from '../rate-limit.ts'
import { logError } from '../redact.ts'
import { isSameOrigin } from '../security.ts'
import { markReauthenticated, type SessionUser } from '../sessions.ts'
import { beginPasswordlessSignIn, finishSignIn, recordPasswordlessFailure } from '../sign-in.ts'
import { findUserByUsername, type Role } from '../users.ts'
import { needsUserInfo, type OidcClaims, readClaims } from './claims.ts'
import { type OidcOptions, oidcClient, redirectUri } from './client.ts'
import { inAllowedGroup, roleFromGroups } from './groups.ts'
import {
  accountForEmail,
  createSsoAccount,
  findIdentity,
  type IdentityOwner,
  linkIdentity,
  makeState,
  type StateIntent,
  stateTimes,
  type TakenState,
  takeState,
  touchIdentity,
} from './store.ts'
import { usernameFromClaims } from './username.ts'

/**
 * Signing in, and linking an account, through the OpenID Connect provider. `POST /oidc/start` sends the browser to the
 * provider, and the provider sends it back to `GET /oidc/callback`. Both answer 404 while single sign-on is off.
 */

const STATE_COOKIE_SECONDS = 600
const STARTABLE: readonly StateIntent[] = ['sign-in', 'link', 'confirm']
/** The longest state cookie read back: `openid-client`'s states are 43 characters. */
const MAX_STATE = 128

export type FlowError = 'sso-failed' | 'sso-unlinked' | 'sso-taken' | 'sso-not-allowed' | 'unavailable'

const stateCookieName = (secure: boolean) => (secure ? '__Host-oidc' : 'oidc')

/** Binds a trip to the browser that started it, which stops login CSRF and forced linking. */
export function stateCookie(state: string, secure = getConfig().cookieSecure, maxAge = STATE_COOKIE_SECONDS): string {
  return httpOnlyCookie(stateCookieName(secure), state, maxAge, secure)
}

export const clearStateCookie = (secure = getConfig().cookieSecure) => stateCookie('', secure, 0)

export function readStateCookie(headers: Headers, secure = getConfig().cookieSecure): string | undefined {
  const value = readCookie(headers, stateCookieName(secure))
  return value && value.length <= MAX_STATE ? value : undefined
}

/** The authorization request: the code flow, with PKCE by S256, the state and the nonce. */
export function authorizationParams({
  redirectUri: redirectTo,
  codeChallenge,
  state,
  nonce,
  confirm = false,
}: {
  redirectUri: string
  codeChallenge: string
  state: string
  nonce: string
  /** To confirm an action: the provider asks the reader to sign in again, whatever session it has. */
  confirm?: boolean
}): Record<string, string> {
  return {
    redirect_uri: redirectTo,
    scope: 'openid email profile',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    nonce,
    ...(confirm ? { prompt: 'login', max_age: '0' } : {}),
  }
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': NO_STORE })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(null, { status: 303, headers })
}

const notFound = () =>
  new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': NO_STORE } })

/** Where a failure goes: back to sign in, or to the account page's single sign-on section. */
const failedAt = (intent: StateIntent, error: FlowError, next: string) =>
  intent === 'sign-in' ? loginWith(error, next) : `/account?error=${error}#sso`

/** Where the reader goes back to: the page they signed in from, the account page, or the form that asked to confirm. */
function startNext(intent: StateIntent, next: string): string {
  if (intent === 'link') return '/account'
  if (intent === 'confirm' && !next) return '/account'
  return safeNext(next)
}

async function startRateLimited(db: Pool, ip: string | null): Promise<boolean> {
  if (!ip) return false
  const now = new Date()
  const times = await stateTimes(db, ip, new Date(now.getTime() - OIDC_START_LIMIT.windowMs))
  return overLimit(times, OIDC_START_LIMIT, now)
}

export async function handleOidcStart(request: Request, options: OidcOptions = {}): Promise<Response> {
  const { oidc, appOrigin } = getConfig()
  if (!oidc) return notFound()
  if (!isSameOrigin(request.headers, appOrigin)) return forbidden()
  const form = await readForm(request, SIGNED_OUT_FORM_BYTES)
  const intent = form ? formField(form, 'intent') : ''
  if (!form || !isOneOf(intent, STARTABLE)) return redirect(loginWith('sso-failed', DEFAULT_AFTER_SIGN_IN))
  const next = startNext(intent, formField(form, 'next'))
  const unavailable = () => redirect(failedAt(intent, 'unavailable', next))
  if (!isDatabaseConfigured()) return unavailable()
  const session = await sessionForRequest(request)
  if (intent !== 'sign-in' && !session) return redirect(loginHref('/account'))
  const ip = requestIp(request)
  try {
    const db = getDb()
    if (await startRateLimited(db, ip)) return unavailable()
    /** Linking adds a way in, so like adding a passkey it asks for the password again first. */
    if (
      intent === 'link' &&
      session &&
      !(await checkCurrentPassword(db, session, formField(form, 'current'), ip, 'sso link'))
    )
      return redirect('/account?error=sso-current#sso')
    const found = await oidcClient(oidc, options)
    if (!found.ok) return unavailable()
    const made = await makeState(db, {
      intent,
      userId: intent === 'sign-in' ? null : (session?.userId ?? null),
      next,
      ip,
    })
    const url = client.buildAuthorizationUrl(
      found.configuration,
      authorizationParams({
        redirectUri: redirectUri(appOrigin),
        codeChallenge: await client.calculatePKCECodeChallenge(made.codeVerifier),
        state: made.state,
        nonce: made.nonce,
        confirm: intent === 'confirm',
      }),
    )
    return redirect(url.href, [stateCookie(made.state)])
  } catch (error) {
    logError('oidc start', error)
    return unavailable()
  }
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** A fetch that never reached the provider, or timed out: a `TypeError` from `fetch` itself, or an abort. */
const isNetworkFailure = (error: unknown) =>
  (error instanceof TypeError && !('code' in error)) ||
  (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError'))

/** One line about a failed exchange: never its cause, which can hold the provider's answer. */
function describeOidcError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  const code = 'code' in error && typeof error.code === 'string' ? ` ${error.code}` : ''
  return `${error.name}${code}: ${error.message}`
}

type Exchange = { ok: true; claims: OidcClaims; issuer: string } | { ok: false; problem: 'sso-failed' | 'unavailable' }

/**
 * Trades the code for tokens, which `openid-client` checks: the state, the PKCE verifier, and the ID token's issuer,
 * audience, expiry, nonce and signature. Reads UserInfo only when the ID token has no email. Nothing it returns is
 * kept but the claims.
 */
async function exchange(
  oidc: OidcConfig,
  options: OidcOptions,
  callbackUrl: URL,
  taken: TakenState,
  state: string,
): Promise<Exchange> {
  const found = await oidcClient(oidc, options)
  if (!found.ok) return { ok: false, problem: 'unavailable' }
  const configuration = found.configuration
  try {
    const tokens = await client.authorizationCodeGrant(configuration, callbackUrl, {
      pkceCodeVerifier: taken.codeVerifier,
      expectedState: state,
      expectedNonce: taken.nonce,
      idTokenExpected: true,
    })
    const idClaims: unknown = tokens.claims()
    const subject = readClaims(idClaims, null)?.subject
    const wantsGroups = oidc.adminGroups.length > 0 || oidc.allowedGroups.length > 0
    const userinfo =
      subject &&
      needsUserInfo(idClaims, wantsGroups ? oidc.groupsClaim : null) &&
      configuration.serverMetadata().userinfo_endpoint
        ? await client.fetchUserInfo(configuration, tokens.access_token, subject)
        : null
    const claims = readClaims(idClaims, userinfo, oidc.groupsClaim)
    if (!claims) return { ok: false, problem: 'sso-failed' }
    return { ok: true, claims, issuer: configuration.serverMetadata().issuer }
  } catch (error) {
    logError('oidc callback', describeOidcError(error))
    return { ok: false, problem: isNetworkFailure(error) ? 'unavailable' : 'sso-failed' }
  }
}

interface Trip {
  db: Pool
  request: Request
  ip: string | null
  taken: TakenState
  clear: string
  finish: () => Promise<Exchange>
}

async function signInBack({ db, request, ip, taken, clear, finish }: Trip, oidc: OidcConfig): Promise<Response> {
  const back = (error: FlowError) => redirect(loginWith(error, taken.next), [clear])
  const attempt = await beginPasswordlessSignIn(db, ip, 'oidc')
  if (!attempt) return back('unavailable')
  const refuse = async (reason: string, error: FlowError, user?: { userId: number; username: string }) => {
    await recordPasswordlessFailure(db, { ip, via: 'oidc', reason, user })
    return back(error)
  }
  const exchanged = await finish()
  if (!exchanged.ok) {
    if (exchanged.problem === 'unavailable') {
      await discardAttempt(db, attempt)
      return back('unavailable')
    }
    return refuse('exchange', 'sso-failed')
  }
  const { issuer, claims } = exchanged
  const linked = await findIdentity(db, issuer, claims.subject)
  if (!inAllowedGroup(oidc.allowedGroups, claims.groups)) return refuse('group', 'sso-not-allowed', linked ?? undefined)
  const first = linked ? null : await firstSignIn(db, oidc, exchanged, ip)
  const identity = first ? await findIdentity(db, issuer, claims.subject) : linked
  if (!identity) return refuse('unlinked', 'sso-unlinked')
  /**
   * A link made by email serves only a member: an account made an admin or auditor since then signs in with single
   * sign-on again only once it links from the account page, with its password.
   */
  if (identity.via === 'email' && isPrivileged(identity.role)) {
    await recordLinkRefused(db, identity.userId, issuer, claims.email, ip)
    return refuse('privileged', 'sso-unlinked', identity)
  }
  if (identity.disabled) return refuse('disabled', 'sso-failed', identity)
  await followGroups(db, identity, roleFromGroups(oidc.adminGroups, claims.groups, identity.role), ip)
  const cookie = await startSession(db, request, identity.userId)
  await finishSignIn(db, { attempt, userId: identity.userId, ip, via: 'oidc' })
  await touchIdentity(db, identity.id)
  return redirect(first === 'created' ? '/account?status=welcome' : safeNext(taken.next), [clear, cookie])
}

/**
 * Gives the reader the role their groups say, while OIDC_ADMIN_GROUPS is set, recording a change. Never demotes the
 * last enabled admin, which would leave Folio with none: that is logged instead.
 */
async function followGroups(db: Pool, owner: IdentityOwner, role: Role | null, ip: string | null): Promise<void> {
  if (!role || owner.role === role) return
  const result = await setRole(db, owner.userId, role)
  if (result === 'last_admin') {
    logError('oidc roles', `kept the last enabled admin (user ${owner.userId}) an admin, though not in an admin group`)
    return
  }
  if (result === 'missing' || result.from === result.to) return
  await recordEvent(db, 'user.role_changed', {
    userId: owner.userId,
    ip,
    detail: { username: owner.username, from: result.from, to: result.to, via: 'oidc' },
  })
}

/** Tries to make a new account's username unique this many times before giving up, if others keep taking it. */
const USERNAME_TRIES = 3

/** Records that an email-based link was refused because the account holds a privileged role. */
const recordLinkRefused = (
  db: Pool,
  userId: number,
  issuer: string,
  email: string | null,
  ip: string | null,
): Promise<void> =>
  recordEvent(db, 'identity.link_refused', {
    userId,
    ip,
    detail: { issuer, email, reason: 'role' },
  })

/**
 * Tries to link a verified email to the one matching account. Refuses privileged accounts (recording the refusal) so
 * `firstSignIn` never falls through to creating a second account for their address.
 */
async function tryLinkByEmail(
  db: Pool,
  verifiedEmail: string,
  { issuer, claims }: { issuer: string; claims: OidcClaims },
  ip: string | null,
): Promise<'linked' | 'refused' | null> {
  const match = await accountForEmail(db, verifiedEmail, issuer)
  if (!match) return null
  if (isPrivileged(match.role)) {
    await recordLinkRefused(db, match.userId, issuer, claims.email, ip)
    return 'refused'
  }
  const linked = await linkIdentity(db, {
    userId: match.userId,
    issuer,
    subject: claims.subject,
    email: claims.email,
    via: 'email',
  })
  if (linked !== 'linked') return null
  await recordEvent(db, 'identity.linked', {
    userId: match.userId,
    ip,
    detail: { issuer, email: claims.email, via: 'email' },
  })
  return 'linked'
}

/**
 * A first sign-in with an identity no account is linked to. With OIDC_LINK_BY_EMAIL, a verified email links the one
 * account it matches, unless that account may do more than a member: an admin or auditor links only from the account
 * page, with their password, so a provider that lets someone claim their address can't sign in as them. That refusal
 * is recorded, and refuses the sign-in even with OIDC_NEW_ACCOUNTS, so no second account takes the address. With
 * OIDC_NEW_ACCOUNTS, a new member is made. Null when neither applies, so the sign-in is refused.
 */
async function firstSignIn(
  db: Pool,
  oidc: OidcConfig,
  exchanged: { issuer: string; claims: OidcClaims },
  ip: string | null,
): Promise<'linked' | 'created' | null> {
  const { issuer, claims } = exchanged
  const verifiedEmail = claims.emailVerified ? parseEmail(claims.email) : null
  if (oidc.linkByEmail && verifiedEmail) {
    const linked = await tryLinkByEmail(db, verifiedEmail, exchanged, ip)
    if (linked === 'refused') return null
    if (linked === 'linked') return 'linked'
  }
  if (!oidc.newAccounts) return null
  for (let i = 0; i < USERNAME_TRIES; i++) {
    const username = await usernameFromClaims(claims, async (name) => (await findUserByUsername(db, name)) !== null)
    const created = await createSsoAccount(db, {
      username,
      email: verifiedEmail,
      issuer,
      subject: claims.subject,
      shownEmail: claims.email,
      ip,
    })
    if (created === 'identity-taken') return null
    if (created !== 'username-taken') return 'created'
  }
  return null
}

const accountError = (error: FlowError, clear: string) => redirect(`/account?error=${error}#sso`, [clear])

/** Finishes the code exchange for a signed-in account flow (link or confirm) and checks group membership. */
async function exchangeForAccount(
  finish: Trip['finish'],
  oidc: OidcConfig,
  clear: string,
): Promise<{ ok: true; issuer: string; claims: OidcClaims } | { ok: false; response: Response }> {
  const exchanged = await finish()
  if (!exchanged.ok) return { ok: false, response: accountError(exchanged.problem, clear) }
  /** An identity that couldn't sign in is no use linked or confirming. */
  if (!inAllowedGroup(oidc.allowedGroups, exchanged.claims.groups))
    return { ok: false, response: accountError('sso-not-allowed', clear) }
  return { ok: true, issuer: exchanged.issuer, claims: exchanged.claims }
}

async function linkBack({ db, ip, clear, finish }: Trip, session: SessionUser, oidc: OidcConfig): Promise<Response> {
  const exchanged = await exchangeForAccount(finish, oidc, clear)
  if (!exchanged.ok) return exchanged.response
  const { issuer, claims } = exchanged
  const linked = await linkIdentity(db, {
    userId: session.userId,
    issuer,
    subject: claims.subject,
    email: claims.email,
    via: 'account',
  })
  if (linked === 'taken') return accountError('sso-taken', clear)
  if (linked === 'already') return accountError('sso-failed', clear)
  await recordEvent(db, 'identity.linked', {
    userId: session.userId,
    ip,
    detail: { issuer, email: claims.email, via: 'account' },
  })
  return redirect('/account?status=sso-linked#sso', [clear])
}

/** How long ago, at most, the reader signed in at the provider for it to confirm a change. */
const CONFIRM_SECONDS = 5 * 60
/** How far ahead of Folio's clock the provider's may run. */
const CLOCK_SKEW_SECONDS = 60

/**
 * The reader signed in again at the provider to confirm a change: as the identity linked to this account, in the last
 * 5 minutes, and in an allowed group, as a sign-in would need to be. The session may then pass one password check
 * without the password.
 */
async function confirmBack(
  { db, taken, clear, finish }: Trip,
  session: SessionUser,
  oidc: OidcConfig,
): Promise<Response> {
  const exchanged = await exchangeForAccount(finish, oidc, clear)
  if (!exchanged.ok) return exchanged.response
  const { issuer, claims } = exchanged
  const identity = await findIdentity(db, issuer, claims.subject)
  const now = Date.now() / 1000
  const fresh =
    claims.authTime !== null && claims.authTime > now - CONFIRM_SECONDS && claims.authTime < now + CLOCK_SKEW_SECONDS
  if (identity?.userId !== session.userId || !fresh || !session.sessionTokenHash)
    return accountError('sso-failed', clear)
  await markReauthenticated(db, session.sessionTokenHash)
  return redirect(taken.next, [clear])
}

export async function handleOidcCallback(request: Request, options: OidcOptions = {}): Promise<Response> {
  const { oidc, appOrigin } = getConfig()
  if (!oidc) return notFound()
  const url = new URL(request.url)
  const state = url.searchParams.get('state')
  const cookieState = readStateCookie(request.headers)
  const clear = clearStateCookie()
  if (!isDatabaseConfigured()) return redirect(loginWith('unavailable', DEFAULT_AFTER_SIGN_IN), [clear])
  const session = await sessionForRequest(request)
  const early = (error: FlowError) =>
    redirect(session ? `/account?error=${error}#sso` : loginWith(error, DEFAULT_AFTER_SIGN_IN), [clear])
  if (!state || !cookieState || !sameText(state, cookieState)) return early('sso-failed')
  const ip = requestIp(request)
  try {
    const db = getDb()
    const taken = await takeState(db, state, session?.userId ?? null)
    if (!taken) return early('sso-failed')
    /** The provider's answer, checked against the redirect URI the provider was given, whatever host served this. */
    const callbackUrl = new URL(`${redirectUri(appOrigin)}${url.search}`)
    const trip: Trip = {
      db,
      request,
      ip,
      taken,
      clear,
      finish: () => exchange(oidc, options, callbackUrl, taken, state),
    }
    if (taken.intent === 'sign-in') return await signInBack(trip, oidc)
    if (!session) return early('sso-failed')
    if (taken.intent === 'confirm') return await confirmBack(trip, session, oidc)
    return await linkBack(trip, session, oidc)
  } catch (error) {
    logError('oidc callback', error)
    return early('unavailable')
  }
}
