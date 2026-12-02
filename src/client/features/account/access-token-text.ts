import { MAX_ACCESS_TOKENS } from '~/shared/access-tokens/limits'
import { shortDate } from '~/shared/lib/site'

export const ACCESS_TOKENS_INTRO =
  'Access tokens let a script, an app or an AI agent read your library through Folio’s API. An AI agent can also ' +
  'connect to Folio’s MCP server, at /api/mcp on this site, to read your library and ask about your books on your ' +
  'own AI key. A read-only token can’t change anything. Changing your password or signing out everywhere else ends ' +
  'them all.'

export const NEW_TOKEN_SHOWN_ONCE = 'Copy it now. Folio won’t show it again.'

/** The server's refusals of a new token that the form tells apart; any other is `failed`. */
export const NEW_TOKEN_REFUSALS = ['invalid_credentials', 'limited', 'quota', 'invalid', 'signed_out'] as const

/** Why no token was made: a refusal's code, `network` when the request never arrived, or `failed`. */
export type NewTokenProblem = (typeof NEW_TOKEN_REFUSALS)[number] | 'network' | 'failed'

const NEW_TOKEN_TEXT: Record<NewTokenProblem, string> = {
  invalid_credentials: 'Your password is incorrect.',
  limited: 'Too many wrong passwords. Try again in 15 minutes.',
  quota: `You have ${MAX_ACCESS_TOKENS} access tokens, the most an account can have. Revoke one to make another.`,
  invalid: 'Check the name and the number of days, from 1 to 30.',
  signed_out: 'You’ve been signed out. Sign in again to make a token.',
  network: 'Couldn’t reach Folio. Check your connection and try again.',
  failed: 'Something went wrong. Try again in a few minutes.',
}

export function newTokenProblemText(problem: NewTokenProblem): string {
  return NEW_TOKEN_TEXT[problem]
}

export const ACCESS_TOKENS_EMPTY = 'You have no access tokens.'

export const ACCESS_TOKEN_REVOKED = 'Access token revoked.'

export function tokenUseText(token: { createdAt: string; lastUsedAt: string | null }): string {
  const used = token.lastUsedAt ? `Last used ${shortDate(token.lastUsedAt)}` : 'Never used'
  return `Created ${shortDate(token.createdAt)} · ${used}`
}

/** What a token may do, as the account page names its scope. */
export function tokenScopeText(scope: 'read' | 'write'): string {
  return scope === 'write' ? 'Read and write' : 'Read only'
}

export function tokenExpiryText(token: { expiresAt: string }): string {
  return `Expires ${shortDate(token.expiresAt)}`
}
