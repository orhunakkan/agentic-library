import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  ACCESS_TOKEN_REVOKED,
  ACCESS_TOKENS_EMPTY,
  ACCESS_TOKENS_INTRO,
  newTokenProblemMessage,
  SHOWN_ONCE,
  tokenExpiryMessage,
  tokenScopeMessage,
  tokenUseMessage,
} from '~/client/features/account/access-token-text'
import { MAX_ACCESS_TOKENS } from '~/shared/access-tokens/limits'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor) => english._(message)

describe('the Access tokens section’s copy', () => {
  it('says when a token was made and last used, or that it never was', () => {
    expect(
      say(tokenUseMessage({ createdAt: '2026-11-18T09:00:00.000Z', lastUsedAt: '2026-11-20T23:59:00.000Z' }, 'en')),
    ).toBe('Created 18 Nov 2026 · Last used 20 Nov 2026')
    expect(say(tokenUseMessage({ createdAt: '2026-11-18T09:00:00.000Z', lastUsedAt: null }, 'en'))).toBe(
      'Created 18 Nov 2026 · Never used',
    )
  })

  it('says when it expires', () => {
    expect(say(tokenExpiryMessage({ expiresAt: '2026-12-18T09:00:00.000Z' }, 'en'))).toBe('Expires 18 Dec 2026')
  })

  it('says what the token may do', () => {
    expect(say(tokenScopeMessage('read'))).toBe('Read only')
    expect(say(tokenScopeMessage('write'))).toBe('Read and write')
  })

  it('has its fixed sentences', () => {
    expect(say(ACCESS_TOKENS_INTRO)).toBe(
      'Access tokens let a script, an app or an AI agent read your library through Folio’s API. An AI agent can ' +
        'also connect to Folio’s MCP server, at /api/mcp on this site, to read your library and ask about your books ' +
        'on your own AI key. Claude can connect by signing in instead, with no token: see Connected apps below. ' +
        'A read and write token can also add, change and delete your highlights, saved articles and shelves. A read-only token can’t change anything. Changing your password or signing out ' +
        'everywhere else ends them all.',
    )
    expect(say(SHOWN_ONCE)).toBe('Copy it now. Folio won’t show it again.')
    expect(say(ACCESS_TOKENS_EMPTY)).toBe('You have no access tokens.')
    expect(say(ACCESS_TOKEN_REVOKED)).toBe('Access token revoked.')
  })

  it('writes the days in the page’s language', () => {
    const pseudo = testI18n('en-XA')
    const lines = [
      pseudo._(tokenUseMessage({ createdAt: '2026-11-18T09:00:00.000Z', lastUsedAt: '2026-11-20T09:00:00Z' }, 'en-XA')),
      pseudo._(tokenExpiryMessage({ expiresAt: '2026-12-18T09:00:00.000Z' }, 'en-XA')),
    ]
    expect(untranslatedWords(lines)).toEqual([])
  })
})

describe('making a token’s problems', () => {
  it('says each one in words, with the same token limit the server keeps', () => {
    expect(MAX_ACCESS_TOKENS).toBe(10)
    expect(say(newTokenProblemMessage('invalid_credentials'))).toBe('Your password is incorrect.')
    expect(say(newTokenProblemMessage('limited'))).toBe('Too many wrong passwords. Try again in 15 minutes.')
    expect(say(newTokenProblemMessage('quota'))).toBe(
      'You have 10 access tokens, the most an account can have. Revoke one to make another.',
    )
    expect(say(newTokenProblemMessage('invalid'))).toBe('Check the name and the number of days, from 1 to 30.')
    expect(say(newTokenProblemMessage('signed_out'))).toBe('You’ve been signed out. Sign in again to make a token.')
    expect(say(newTokenProblemMessage('network'))).toBe('Couldn’t reach Folio. Check your connection and try again.')
    expect(say(newTokenProblemMessage('failed'))).toBe('Something went wrong. Try again in a few minutes.')
  })
})
