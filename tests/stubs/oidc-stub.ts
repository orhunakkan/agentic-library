import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { OidcConfig } from '~/server/config'

/**
 * A stand-in OpenID Connect provider at https://idp.test, as a `fetch` handler: discovery, a JWKS, the token endpoint
 * and UserInfo. Its ES256 key pair is made at load, and ID tokens are signed with `node:crypto`, so the tests need no
 * JWT library of their own. A test plays the browser's part: it reads the authorization URL Folio redirects to, hands
 * it to `authorize`, which answers with the code the provider would put in the redirect back.
 */

export const STUB_ISSUER = 'https://idp.test'
export const STUB_CLIENT_ID = 'folio-test'

/** Folio's single sign-on set to the stub, as a public client, with every choice left at its default. */
export const STUB_OIDC: OidcConfig = {
  issuer: STUB_ISSUER,
  clientId: STUB_CLIENT_ID,
  clientSecret: null,
  name: 'Stub ID',
  allowHttp: false,
  linkByEmail: false,
  newAccounts: false,
  groupsClaim: 'groups',
  adminGroups: [],
  allowedGroups: [],
}

/** The claims the next sign-in gets, beside the ones the stub sets itself (iss, aud, exp, iat, nonce). */
export interface StubClaims {
  sub: string
  email?: unknown
  email_verified?: unknown
  preferred_username?: unknown
  name?: unknown
  groups?: unknown
  auth_time?: number
}

/** What the token endpoint does wrong on purpose, if anything. */
export type StubFault =
  | 'error'
  | 'wrong-nonce'
  | 'wrong-audience'
  | 'expired'
  | 'bad-signature'
  | 'no-email-in-token'
  | 'userinfo-down'

export interface OidcStubState {
  /** The ID token's claims for the next sign-in. */
  claims: StubClaims
  /** Claims UserInfo adds; it always answers `sub` too. */
  userinfo: Record<string, unknown>
  fault: StubFault | null
  /** The client secret the token endpoint requires with Basic auth, or null for a public client. */
  clientSecret: string | null
  /** Each request's path and method, in order. */
  requests: string[]
}

export const oidcStubState: OidcStubState = {
  claims: { sub: 'sub-1' },
  userinfo: {},
  fault: null,
  clientSecret: null,
  requests: [],
}

export function resetOidcStub(): void {
  oidcStubState.claims = { sub: 'sub-1' }
  oidcStubState.userinfo = {}
  oidcStubState.fault = null
  oidcStubState.clientSecret = null
  oidcStubState.requests = []
}

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
/** A key the JWKS doesn't hold, which signs a token whose signature must not check out. */
const OTHER_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
const KID = 'stub-key'
const JWK = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'ES256', use: 'sig' }

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

/** An ES256 JWT over `payload`, signed with the stub's key. */
export function signIdToken(payload: Record<string, unknown>, key = privateKey): string {
  const input = `${base64url(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' }))}.${base64url(JSON.stringify(payload))}`
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
  return `${input}.${base64url(signature)}`
}

interface Grant {
  challenge: string
  nonce: string
  redirectUri: string
  claims: StubClaims
  state: OidcStubState
}

interface AccessTokenEntry {
  claims: StubClaims
  state: OidcStubState
}

const grants = new Map<string, Grant>()
const accessTokens = new Map<string, AccessTokenEntry>()

function discoveryFor(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    userinfo_endpoint: `${issuer}/userinfo`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['ES256'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'],
  }
}

/**
 * The provider's half of the authorization request: checks what Folio asked for and answers with the code it sends
 * back, for `state.claims`. Throws on a request a real provider would refuse, so a test fails loudly.
 */
export function authorize(
  location: string,
  issuer = STUB_ISSUER,
  state: OidcStubState = oidcStubState,
): { code: string; state: string; params: URLSearchParams } {
  const url = new URL(location)
  const params = url.searchParams
  const authorizationEndpoint = `${issuer.replace(/\/+$/, '')}/authorize`
  if (`${url.origin}${url.pathname}` !== authorizationEndpoint) throw new Error(`not the stub: ${location}`)
  if (params.get('client_id') !== STUB_CLIENT_ID) throw new Error('wrong client_id')
  if (params.get('response_type') !== 'code') throw new Error('wrong response_type')
  if (params.get('code_challenge_method') !== 'S256') throw new Error('no S256 code challenge')
  const scopes = (params.get('scope') ?? '').split(' ')
  if (!scopes.includes('openid')) throw new Error('no openid scope')
  const code = randomBytes(16).toString('base64url')
  grants.set(code, {
    challenge: params.get('code_challenge') ?? '',
    nonce: params.get('nonce') ?? '',
    redirectUri: params.get('redirect_uri') ?? '',
    claims: { ...state.claims },
    state,
  })
  return { code, state: params.get('state') ?? '', params }
}

const tokenError = (error: string, status = 400) => Response.json({ error }, { status })

function clientAuthenticated(request: Request, form: URLSearchParams, state: OidcStubState): boolean {
  const header = request.headers.get('authorization')
  if (state.clientSecret === null) return header === null && form.get('client_id') === STUB_CLIENT_ID
  if (!header?.startsWith('Basic ')) return false
  /** RFC 6749 2.3.1: each half is form-encoded before it is joined and put in base64. */
  const [id = '', secret = ''] = Buffer.from(header.slice('Basic '.length), 'base64')
    .toString()
    .split(':')
    .map((half) => decodeURIComponent(half.replaceAll('+', ' ')))
  return id === STUB_CLIENT_ID && secret === state.clientSecret
}

async function token(request: Request, issuer: string, fallbackState: OidcStubState): Promise<Response> {
  const form = new URLSearchParams(await request.text())
  const code = form.get('code') ?? ''
  const grant = grants.get(code)
  const effectiveState = grant?.state ?? fallbackState
  if (!clientAuthenticated(request, form, effectiveState)) return tokenError('invalid_client', 401)
  if (effectiveState.fault === 'error') {
    grants.delete(code)
    return tokenError('invalid_grant')
  }
  grants.delete(code)
  if (!grant || form.get('grant_type') !== 'authorization_code') return tokenError('invalid_grant')
  if (form.get('redirect_uri') !== grant.redirectUri) return tokenError('invalid_grant')
  const verifier = form.get('code_verifier') ?? ''
  if (createHash('sha256').update(verifier).digest('base64url') !== grant.challenge) return tokenError('invalid_grant')

  const now = Math.floor(Date.now() / 1000)
  const fault = effectiveState.fault
  const claims =
    fault === 'no-email-in-token' ? { ...grant.claims, email: undefined, email_verified: undefined } : grant.claims
  const accessToken = randomBytes(16).toString('base64url')
  accessTokens.set(accessToken, { claims: grant.claims, state: effectiveState })
  const idToken = signIdToken(
    {
      iss: issuer,
      aud: fault === 'wrong-audience' ? 'someone-else' : STUB_CLIENT_ID,
      iat: fault === 'expired' ? now - 7200 : now,
      exp: fault === 'expired' ? now - 3600 : now + 300,
      nonce: fault === 'wrong-nonce' ? 'not-the-nonce' : grant.nonce,
      auth_time: now,
      ...claims,
    },
    fault === 'bad-signature' ? OTHER_KEY : privateKey,
  )
  return Response.json({ access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: idToken })
}

function userinfo(request: Request, fallbackState: OidcStubState): Response {
  const entry = accessTokens.get((request.headers.get('authorization') ?? '').replace(/^Bearer /, ''))
  const effectiveState = entry?.state ?? fallbackState
  if (effectiveState.fault === 'userinfo-down') return new Response('down', { status: 503 })
  if (!entry)
    return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } })
  return Response.json({ ...entry.claims, ...effectiveState.userinfo, sub: entry.claims.sub })
}

export async function oidcStub(
  request: Request,
  issuer = STUB_ISSUER,
  state: OidcStubState = oidcStubState,
): Promise<Response> {
  const normalizedIssuer = issuer.replace(/\/+$/, '')
  const base = new URL(normalizedIssuer)
  const prefix = base.pathname === '/' ? '' : base.pathname
  const url = new URL(request.url)
  if (url.origin !== base.origin) {
    state.requests.push(`${request.method} ${url.pathname}`)
    return new Response('Not found', { status: 404 })
  }
  if (prefix && url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
    state.requests.push(`${request.method} ${url.pathname}`)
    return new Response('Not found', { status: 404 })
  }
  const routePath = prefix ? url.pathname.slice(prefix.length) || '/' : url.pathname
  state.requests.push(`${request.method} ${routePath}`)
  switch (`${request.method} ${routePath}`) {
    case 'GET /.well-known/openid-configuration':
      return Response.json(discoveryFor(normalizedIssuer))
    case 'GET /authorize': {
      try {
        const { code, state: oidcState, params } = authorize(request.url, normalizedIssuer, state)
        const redirect = new URL(params.get('redirect_uri') ?? '')
        redirect.searchParams.set('code', code)
        if (oidcState) redirect.searchParams.set('state', oidcState)
        return Response.redirect(redirect.toString(), 302)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'invalid authorization request'
        return new Response(message, { status: 400 })
      }
    }
    case 'GET /jwks':
      return Response.json({ keys: [JWK] })
    case 'POST /token':
      return token(request, normalizedIssuer, state)
    case 'GET /userinfo':
      return userinfo(request, state)
    default:
      return new Response('Not found', { status: 404 })
  }
}

export const oidcStubFetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
  oidcStub(new Request(input, init))) as typeof fetch
