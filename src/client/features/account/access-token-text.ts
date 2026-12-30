import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { MAX_ACCESS_TOKENS } from '~/shared/access-tokens/limits'
import { formatShortDate } from '~/shared/i18n/intl-format'
import { FAILED_MESSAGE, WRONG_PASSWORD_MESSAGE } from './account-messages'

export const ACCESS_TOKENS_INTRO = msg`Access tokens let a script, an app or an AI agent read your library through Folio’s API. An AI agent can also connect to Folio’s MCP server, at /api/mcp on this site, to read your library and ask about your books on your own AI key. Claude can connect by signing in instead, with no token: see Connected apps below. A read and write token can also add, change and delete your highlights, saved articles and shelves. A read-only token can’t change anything. Changing your password or signing out everywhere else ends them all.`

export const SHOWN_ONCE = msg`Copy it now. Folio won’t show it again.`

/** Said wherever a change was sent but never arrived. */
export const NETWORK_MESSAGE = msg`Couldn’t reach Folio. Check your connection and try again.`

/** Said wherever too many wrong passwords were typed to confirm a change. */
export const LIMITED_MESSAGE = msg`Too many wrong passwords. Try again in 15 minutes.`

/** The server's refusals of a new token that the form tells apart; any other is `failed`. */
export const NEW_TOKEN_REFUSALS = ['invalid_credentials', 'limited', 'quota', 'invalid', 'signed_out'] as const

/** Why no token was made: a refusal's code, `network` when the request never arrived, or `failed`. */
export type NewTokenProblem = (typeof NEW_TOKEN_REFUSALS)[number] | 'network' | 'failed'

export function newTokenProblemMessage(problem: NewTokenProblem): MessageDescriptor {
  switch (problem) {
    case 'invalid_credentials':
      return WRONG_PASSWORD_MESSAGE
    case 'limited':
      return LIMITED_MESSAGE
    case 'quota': {
      const max = MAX_ACCESS_TOKENS
      return msg`You have ${max} access tokens, the most an account can have. Revoke one to make another.`
    }
    case 'invalid':
      return msg`Check the name and the number of days, from 1 to 30.`
    case 'signed_out':
      return msg`You’ve been signed out. Sign in again to make a token.`
    case 'network':
      return NETWORK_MESSAGE
    case 'failed':
      return FAILED_MESSAGE
  }
}

export const ACCESS_TOKENS_EMPTY = msg`You have no access tokens.`

export const ACCESS_TOKEN_REVOKED = msg`Access token revoked.`

/** When a token was made and last used, its days as a page in `locale` writes them. */
export function tokenUseMessage(token: { createdAt: string; lastUsedAt: string | null }, locale: string) {
  const created = formatShortDate(locale, token.createdAt)
  if (!token.lastUsedAt) return msg`Created ${created} · Never used`
  const used = formatShortDate(locale, token.lastUsedAt)
  return msg`Created ${created} · Last used ${used}`
}

/** What a token may do, as the account page names its scope. */
export function tokenScopeMessage(scope: 'read' | 'write'): MessageDescriptor {
  return scope === 'write' ? msg`Read and write` : msg`Read only`
}

export function tokenExpiryMessage(token: { expiresAt: string }, locale: string): MessageDescriptor {
  const expires = formatShortDate(locale, token.expiresAt)
  return msg`Expires ${expires}`
}

/** Reads a string field from `form`, or `''` when absent or not a string. */
export function formField(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}
