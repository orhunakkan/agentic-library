import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  confirmSignInHref,
  FORGOT_ERROR_MESSAGES,
  forgotSearch,
  LINK_INVALID_MESSAGE,
  LOGIN_ERROR_MESSAGES,
  loginSearch,
  RESET_OFF_MESSAGE,
  RESET_UNAVAILABLE_MESSAGE,
  resetFieldError,
  resetSearch,
  signInFooter,
  tokenOf,
} from '~/client/features/account/sign-in-text'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor) => english._(message)
const sayEach = (messages: Record<string, MessageDescriptor>) =>
  Object.fromEntries(Object.entries(messages).map(([key, message]) => [key, say(message)]))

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
    expect(sayEach(LOGIN_ERROR_MESSAGES)).toEqual({
      invalid: 'Username or password is incorrect.',
      unavailable: 'Signing in isn’t working right now. Try again in a few minutes.',
      expired: 'That sign-in ran out, or had too many wrong codes. Sign in again.',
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
    expect(sayEach(FORGOT_ERROR_MESSAGES)).toEqual({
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

describe('the reset and link sentences', () => {
  it('say what went wrong in plain words', () => {
    expect(say(LINK_INVALID_MESSAGE)).toBe('This link has expired or was already used.')
    expect(say(RESET_OFF_MESSAGE)).toBe(
      'Password reset by email isn’t set up on this server. Ask the site’s owner to reset your password.',
    )
    expect(say(RESET_UNAVAILABLE_MESSAGE)).toBe('Password reset isn’t working right now. Try again in a few minutes.')
  })
})

describe('signInFooter', () => {
  const sayFooter = (footer: ReturnType<typeof signInFooter>) => ({
    text: say(footer.text),
    ...(footer.link && { link: { label: say(footer.link.label), href: footer.link.href } }),
  })

  it('says how accounts are made in each mode, with and without mail', () => {
    expect(sayFooter(signInFooter('off', true))).toEqual({
      text: 'Accounts are created by the site’s owner. There is no sign-up.',
    })
    expect(sayFooter(signInFooter('off', false))).toEqual({
      text: 'Accounts are created by the site’s owner. There is no sign-up, and the owner resets forgotten passwords.',
    })
    expect(sayFooter(signInFooter('invite', true))).toEqual({
      text: 'Accounts are by invitation: the site’s owner sends you a link to create one.',
    })
    expect(sayFooter(signInFooter('invite', false))).toEqual({
      text: 'Accounts are by invitation: the site’s owner sends you a link to create one. The owner also resets forgotten passwords.',
    })
  })

  it('links to /signup when sign-up is open, whatever mail says', () => {
    for (const mail of [true, false])
      expect(sayFooter(signInFooter('open', mail))).toEqual({
        text: 'New to Folio?',
        link: { label: 'Create an account', href: '/signup' },
      })
  })
})

describe('confirmSignInHref', () => {
  it('signs in, then comes back to the same confirmation link', () => {
    expect(confirmSignInHref('a b')).toBe('/login?next=%2Fconfirm-email%3Ftoken%3Da%20b')
    expect(confirmSignInHref(undefined)).toBe('/login?next=%2Fconfirm-email%3Ftoken%3D')
  })
})
