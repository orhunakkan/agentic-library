import { describe, expect, it } from 'vitest'
import {
  ACCESS_TOKEN_REVOKED,
  ACCESS_TOKENS_EMPTY,
  ACCESS_TOKENS_INTRO,
  NEW_TOKEN_SHOWN_ONCE,
  newTokenProblemText,
  tokenExpiryText,
  tokenScopeText,
  tokenUseText,
} from '~/client/features/account/access-token-text'
import { MAX_ACCESS_TOKENS } from '~/shared/access-tokens/limits'

describe('the Access tokens section’s copy', () => {
  it('says when a token was made and last used, or that it never was', () => {
    expect(tokenUseText({ createdAt: '2026-11-18T09:00:00.000Z', lastUsedAt: '2026-11-20T23:59:00.000Z' })).toBe(
      'Created 18 Nov 2026 · Last used 20 Nov 2026',
    )
    expect(tokenUseText({ createdAt: '2026-11-18T09:00:00.000Z', lastUsedAt: null })).toBe(
      'Created 18 Nov 2026 · Never used',
    )
  })

  it('says when it expires', () => {
    expect(tokenExpiryText({ expiresAt: '2026-12-18T09:00:00.000Z' })).toBe('Expires 18 Dec 2026')
  })

  it('says what the token may do', () => {
    expect(tokenScopeText('read')).toBe('Read only')
    expect(tokenScopeText('write')).toBe('Read and write')
  })

  it('has its fixed sentences', () => {
    expect(ACCESS_TOKENS_INTRO).toBe(
      'Access tokens let a script, an app or an AI agent read your library through Folio’s API. An AI agent can ' +
        'also connect to Folio’s MCP server, at /api/mcp on this site, to read your library and ask about your books ' +
        'on your own AI key. A read-only token can’t change anything. Changing your password or signing out ' +
        'everywhere else ends them all.',
    )
    expect(NEW_TOKEN_SHOWN_ONCE).toBe('Copy it now. Folio won’t show it again.')
    expect(ACCESS_TOKENS_EMPTY).toBe('You have no access tokens.')
    expect(ACCESS_TOKEN_REVOKED).toBe('Access token revoked.')
  })
})

describe('making a token’s problems', () => {
  it('says each one in words, with the same token limit the server keeps', () => {
    expect(MAX_ACCESS_TOKENS).toBe(10)
    expect(newTokenProblemText('invalid_credentials')).toBe('Your password is incorrect.')
    expect(newTokenProblemText('limited')).toBe('Too many wrong passwords. Try again in 15 minutes.')
    expect(newTokenProblemText('quota')).toBe(
      'You have 10 access tokens, the most an account can have. Revoke one to make another.',
    )
    expect(newTokenProblemText('invalid')).toBe('Check the name and the number of days, from 1 to 30.')
    expect(newTokenProblemText('signed_out')).toBe('You’ve been signed out. Sign in again to make a token.')
    expect(newTokenProblemText('network')).toBe('Couldn’t reach Folio. Check your connection and try again.')
    expect(newTokenProblemText('failed')).toBe('Something went wrong. Try again in a few minutes.')
  })
})
