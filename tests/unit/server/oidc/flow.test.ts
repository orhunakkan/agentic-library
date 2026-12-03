import { describe, expect, it } from 'vitest'
import { authorizationParams, clearStateCookie, readStateCookie, stateCookie } from '~/server/oidc/flow'

describe('authorizationParams', () => {
  const made = { state: 'the-state', nonce: 'the-nonce' }

  it('ask for the code flow with openid, email and profile, PKCE by S256, the state and the nonce', () => {
    expect(
      authorizationParams({ ...made, codeChallenge: 'the-challenge', redirectUri: 'https://folio.test/oidc/callback' }),
    ).toEqual({
      redirect_uri: 'https://folio.test/oidc/callback',
      scope: 'openid email profile',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      state: 'the-state',
      nonce: 'the-nonce',
    })
  })

  it('make the provider ask the reader to sign in again, there and then, to confirm an action', () => {
    expect(
      authorizationParams({
        ...made,
        codeChallenge: 'the-challenge',
        redirectUri: 'https://folio.test/oidc/callback',
        confirm: true,
      }),
    ).toMatchObject({ prompt: 'login', max_age: '0' })
    expect(
      authorizationParams({ ...made, codeChallenge: 'c', redirectUri: 'https://folio.test/oidc/callback' }),
    ).not.toHaveProperty('prompt')
  })
})

describe('the state cookie', () => {
  it('is __Host-oidc, HttpOnly, SameSite=Lax and Secure, for the whole site, for 10 minutes', () => {
    expect(stateCookie('abc', true)).toBe('__Host-oidc=abc; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure')
  })

  it('is plain oidc, without Secure, when cookies don’t need HTTPS', () => {
    expect(stateCookie('abc', false)).toBe('oidc=abc; Path=/; Max-Age=600; HttpOnly; SameSite=Lax')
  })

  it('is cleared with the same attributes and no time left', () => {
    expect(clearStateCookie(true)).toBe('__Host-oidc=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure')
  })

  it('is read back from the request’s cookies, by its own name only', () => {
    const headers = (cookie: string) => new Headers({ cookie })
    expect(readStateCookie(headers('a=1; __Host-oidc=xyz; b=2'), true)).toBe('xyz')
    expect(readStateCookie(headers('oidc=xyz'), true)).toBeUndefined()
    expect(readStateCookie(headers('oidc=xyz'), false)).toBe('xyz')
    expect(readStateCookie(new Headers(), false)).toBeUndefined()
    expect(readStateCookie(headers('oidc='), false)).toBeUndefined()
    expect(readStateCookie(headers(`oidc=${'x'.repeat(200)}`), false)).toBeUndefined()
  })
})
