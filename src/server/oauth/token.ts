import '@tanstack/react-start/server-only'
import { noStoreJson, requestIp, retryAfterHeader } from '../auth.ts'
import { getConfig } from '../config.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { readForm, SIGNED_OUT_FORM_BYTES } from '../json-body.ts'
import { logError } from '../redact.ts'
import { ACCESS_SECONDS, endAppOfToken, redeemCode, refreshTokens, type TokenPair } from './store.ts'

/**
 * Where a connected app exchanges its code and its refresh tokens (`POST /oauth/token`), and ends its connection
 * (`POST /oauth/revoke`). Neither looks at the `Origin`: they read no cookie, send no CORS header, and answer only a
 * caller that holds the code and its verifier, or the token, so a forged post gains nothing. Failures aren't limited,
 * as each would have to guess 256 random bits, and Claude's readers share its addresses; a connection's own refreshes are.
 */

/** The errors RFC 6749 names for a token request, RFC 8707's for its `resource`, and two for when Folio is at fault. */
type TokenError =
  | 'invalid_request'
  | 'invalid_grant'
  | 'unsupported_grant_type'
  | 'invalid_target'
  | 'server_error'
  | 'temporarily_unavailable'

const refuse = (error: TokenError, status = 400) => noStoreJson(status, { error })

/** The address of Folio's MCP server, which every connection's tokens are for. */
export const mcpResource = (): string => `${getConfig().appOrigin}/api/mcp`

/** Whether a `resource` names Folio's MCP server, however its scheme and host are written. */
export const isMcpResource = (value: string): boolean => URL.canParse(value) && new URL(value).href === mcpResource()

/** The scope an answer names: `write` covers `read`, and an app reads the two apart. */
const scopeText = ({ scope }: TokenPair) => (scope === 'write' ? 'read write' : 'read')

/** The request's form, or null when it isn't URL-encoded, is too large, or gives a field twice. */
async function readFields(request: Request): Promise<FormData | null> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') ?? '')) return null
  const form = await readForm(request, SIGNED_OUT_FORM_BYTES)
  if (!form) return null
  /** `resource` alone may be given more than once (RFC 8707). */
  const names = [...form.keys()].filter((name) => name !== 'resource')
  return new Set(names).size === names.length ? form : null
}

/** A field's text, or null when it is missing or empty, which RFC 6749 counts as the same. */
const field = (form: FormData, name: string): string | null => {
  const value = form.get(name)
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The tokens a request's grant gives: null when the grant is no good, when to try again when it is used too often, or
 * the error when the request isn't one.
 */
async function granted(form: FormData, ip: string | null): Promise<TokenPair | { retryAt: Date } | null | TokenError> {
  const clientId = field(form, 'client_id')
  switch (field(form, 'grant_type')) {
    case null:
      return 'invalid_request'
    case 'authorization_code': {
      const code = field(form, 'code')
      const verifier = field(form, 'code_verifier')
      if (code === null || verifier === null || clientId === null) return 'invalid_request'
      return redeemCode(getDb(), { code, verifier, clientId, redirectUri: field(form, 'redirect_uri'), ip })
    }
    case 'refresh_token': {
      const token = field(form, 'refresh_token')
      if (token === null || clientId === null) return 'invalid_request'
      return refreshTokens(getDb(), { token, clientId, ip })
    }
    default:
      return 'unsupported_grant_type'
  }
}

export async function handleToken(request: Request): Promise<Response> {
  if (!isDatabaseConfigured()) return refuse('temporarily_unavailable', 503)
  const form = await readFields(request)
  if (!form) return refuse('invalid_request')
  if (!form.getAll('resource').every((value) => typeof value === 'string' && isMcpResource(value)))
    return refuse('invalid_target')
  try {
    const pair = await granted(form, requestIp(request))
    if (pair === null) return refuse('invalid_grant')
    if (typeof pair === 'string') return refuse(pair)
    if ('retryAt' in pair) {
      const response = refuse('temporarily_unavailable', 429)
      response.headers.set('retry-after', retryAfterHeader(pair.retryAt, Date.now()))
      return response
    }
    return noStoreJson(200, {
      access_token: pair.accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_SECONDS,
      refresh_token: pair.refreshToken,
      scope: scopeText(pair),
    })
  } catch (error) {
    logError('oauth token', error)
    return refuse('server_error', 500)
  }
}

/** Ends the connection a token belongs to (RFC 7009). A token it doesn't know is answered the same, as one ended is. */
export async function handleRevoke(request: Request): Promise<Response> {
  if (!isDatabaseConfigured()) return refuse('temporarily_unavailable', 503)
  const form = await readFields(request)
  const token = form && field(form, 'token')
  if (!token) return refuse('invalid_request')
  try {
    await endAppOfToken(getDb(), token, requestIp(request))
    return noStoreJson(200, {})
  } catch (error) {
    logError('oauth revoke', error)
    return refuse('server_error', 500)
  }
}
