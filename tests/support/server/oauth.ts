import { createHash, randomBytes } from 'node:crypto'
import type { TokenScope } from '~/server/access-tokens/input'
import { getConfig } from '~/server/config'
import { getDb } from '~/server/db'
import { createConnection, redeemCode } from '~/server/oauth/store'
import { handleToken } from '~/server/oauth/token'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession, deleteSession } from '~/server/sessions'
import { findUserById } from '~/server/users'

/** The connected apps tests' shared setup: a PKCE pair, a connection a reader allowed, and token requests. */

export const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
export const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback'

/** A PKCE verifier and its S256 challenge. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

/** A connection `userId` has just allowed: its id, and the code and verifier its app redeems. */
export async function allowedApp(userId: number, { scope = 'read' as TokenScope, clientId = CLIENT_ID } = {}) {
  const { verifier, challenge } = pkce()
  const session = newSessionToken()
  const sessionTokenHash = hashToken(session)
  await createSession(getDb(), { tokenHash: sessionTokenHash, userId, ip: null, userAgent: 'test' })
  const reader = await findUserById(getDb(), userId)
  const made = await createConnection(getDb(), {
    userId,
    clientId,
    name: 'Claude',
    scope,
    redirectUri: REDIRECT_URI,
    codeChallenge: challenge,
    ip: null,
    by: { sessionTokenHash, passwordChangedAt: reader?.passwordChangedAt as Date },
  })
  if (!made) throw new Error('the connection was refused')
  await deleteSession(getDb(), sessionTokenHash)
  return { ...made, verifier, clientId }
}

/** A connection whose app has its tokens. */
export async function connectedApp(userId: number, options?: Parameters<typeof allowedApp>[1]) {
  const { id, code, verifier, clientId } = await allowedApp(userId, options)
  const tokens = await redeemCode(getDb(), { code, verifier, clientId, redirectUri: REDIRECT_URI, ip: null })
  if (!tokens) throw new Error('the code was refused')
  return { id, ...tokens }
}

/** A form-encoded POST to `path`, as an app's server sends it. */
export function formPost(
  path: string,
  fields: Record<string, string> | [string, string][],
  headers: Record<string, string> = {},
): Request {
  return new Request(`${getConfig().appOrigin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  })
}

/** A token request's status and JSON. */
export async function askToken(
  fields: Record<string, string> | [string, string][],
  headers?: Record<string, string>,
): Promise<[number, Record<string, unknown>]> {
  const response = await handleToken(formPost('/oauth/token', fields, headers))
  return [response.status, (await response.json()) as Record<string, unknown>]
}

/** The fields that redeem an allowed app's code. */
export const codeGrant = ({ code, verifier, clientId }: { code: string; verifier: string; clientId: string }) => ({
  grant_type: 'authorization_code',
  code,
  code_verifier: verifier,
  client_id: clientId,
  redirect_uri: REDIRECT_URI,
})
