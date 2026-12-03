import { describe, expect, it } from 'vitest'
import {
  confirmSignInHref,
  FORGOT_ERROR_TEXT,
  forgotSearch,
  LOGIN_ERROR_TEXT,
  loginSearch,
  resetFieldError,
  resetSearch,
  tokenOf,
} from '~/client/features/account/sign-in-text'

describe('tokenOf', () => {
  it('keeps a token of up to 100 characters, and nothing else', () => {
    expect(tokenOf({ token: 'abc' })).toBe('abc')
    expect(tokenOf({ token: 'a'.repeat(100) })).toBe('a'.repeat(100))
    expect(tokenOf({ token: 'a'.repeat(101) })).toBeUndefined()
    expect(tokenOf({ token: 7 })).toBeUndefined()
    expect(tokenOf({})).toBeUndefined()
  })
})

describe('loginSearch', () => {
  it('keeps where to go next, an error and a status the page knows', () => {
    expect(loginSearch({ next: '/account', error: 'invalid', status: 'password-reset' })).toEqual({
      next: '/account',
      error: 'invalid',
      status: 'password-reset',
    })
  })

  it('drops a next that is the default anyway, and values it doesn’t know', () => {
    expect(loginSearch({ next: '/library', error: 'locked', status: 'gone' })).toEqual({
      next: undefined,
      error: undefined,
      status: undefined,
    })
  })

  it('says each sign-in error in plain words', () => {
    expect(LOGIN_ERROR_TEXT).toEqual({
      invalid: 'Username or password is incorrect.',
      unavailable: 'Signing in isn’t working right now. Try again in a few minutes.',
      'sso-unlinked':
        'No Folio account is linked to that sign-in. Sign in with your password, then link it on your account page.',
      'sso-failed': 'Single sign-on didn’t work. Try again, or sign in another way.',
      'sso-not-allowed': 'Your single sign-on account isn’t in a group allowed to use Folio.',
      'sso-taken': 'That single sign-on account is already linked to another Folio account.',
    })
  })

  it('keeps the single sign-on errors', () => {
    for (const error of ['sso-unlinked', 'sso-failed', 'sso-taken']) expect(loginSearch({ error }).error).toBe(error)
  })
})

describe('forgotSearch', () => {
  it('keeps a sent status and an error the page knows', () => {
    expect(forgotSearch({ status: 'sent', error: 'limited' })).toEqual({ status: 'sent', error: 'limited' })
    expect(forgotSearch({ status: 'done', error: 'nope' })).toEqual({ status: undefined, error: undefined })
  })

  it('says each forgot-password error in plain words', () => {
    expect(FORGOT_ERROR_TEXT).toEqual({
      invalid: 'Enter your username or email address.',
      limited: 'Too many reset requests from this network. Try again in an hour.',
      unavailable: 'Password reset isn’t working right now. Try again in a few minutes.',
    })
  })
})

describe('resetSearch', () => {
  it('keeps the token, an error and a reason the page knows', () => {
    expect(resetSearch({ token: 't1', error: 'policy', reason: 'short' })).toEqual({
      token: 't1',
      error: 'policy',
      reason: 'short',
    })
    expect(resetSearch({ error: 'invalid' })).toEqual({ token: undefined, error: undefined, reason: undefined })
  })

  it('leaves the fields unmarked for an error that isn’t about the new password', () => {
    expect(resetFieldError('mismatch')).toBe('mismatch')
    expect(resetFieldError('policy')).toBe('policy')
    expect(resetFieldError('unavailable')).toBeUndefined()
    expect(resetFieldError(undefined)).toBeUndefined()
  })
})

describe('confirmSignInHref', () => {
  it('signs in, then comes back to the same confirmation link', () => {
    expect(confirmSignInHref('a b')).toBe('/login?next=%2Fconfirm-email%3Ftoken%3Da%20b')
    expect(confirmSignInHref(undefined)).toBe('/login?next=%2Fconfirm-email%3Ftoken%3D')
  })
})
