import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  finishErrorMessage,
  finishFieldErrors,
  isFinishError,
  isRequestError,
  requestErrorMessage,
  SIGNUP_CLOSED_MESSAGE,
  SIGNUP_LINK_INVALID_MESSAGE,
  SIGNUP_SENT_MESSAGE,
  SIGNUP_UNAVAILABLE_MESSAGE,
  signupSearch,
} from '~/client/features/account/signup-messages'
import { SIGNUP_FINISH_ERRORS, SIGNUP_REQUEST_ERRORS } from '~/shared/signup/signup'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor) => english._(message)

describe('signup messages', () => {
  it('says what happens after asking for a link, and why a page offers no form', () => {
    expect(say(SIGNUP_SENT_MESSAGE)).toBe(
      'Check your inbox. If the address can receive mail, a link to finish signing up is on its way. It works for 24 hours.',
    )
    expect(say(SIGNUP_CLOSED_MESSAGE)).toBe(
      'Sign-up is closed on this server. Accounts are created by the site’s owner.',
    )
    expect(say(SIGNUP_UNAVAILABLE_MESSAGE)).toBe('Sign-up isn’t working right now. Try again in a few minutes.')
    expect(say(SIGNUP_LINK_INVALID_MESSAGE)).toBe('This link has expired or was already used.')
  })

  it('has a sentence for every refused request for a link', () => {
    expect(Object.fromEntries(SIGNUP_REQUEST_ERRORS.map((e) => [e, say(requestErrorMessage(e))]))).toEqual({
      invalid: 'Enter an email address, like name@example.com.',
      limited: 'Too many sign-up requests from this network. Try again in an hour.',
      busy: 'Sign-up is busy today. Try again tomorrow.',
      unavailable: 'Sign-up isn’t working right now. Try again in a few minutes.',
    })
  })

  it('has a sentence for every refused username and password', () => {
    expect(Object.fromEntries(SIGNUP_FINISH_ERRORS.map((e) => [e, say(finishErrorMessage(e, undefined))]))).toEqual({
      username:
        'Usernames are 3 to 32 characters: lowercase letters, digits, - and _, starting with a letter or digit.',
      taken: 'That username isn’t available. Try another.',
      policy: 'Choose a different password.',
      mismatch: 'The new passwords don’t match.',
      unavailable: 'Sign-up isn’t working right now. Try again in a few minutes.',
    })
  })

  it('says why a password was refused, as the account page does', () => {
    expect(say(finishErrorMessage('policy', 'short'))).toBe('Use at least 15 characters.')
    expect(say(finishErrorMessage('policy', 'long'))).toBe('Use at most 256 characters.')
    expect(say(finishErrorMessage('policy', 'username'))).toBe('Don’t use your username.')
  })
})

describe('signupSearch', () => {
  it('keeps the token, the status, an error, a reason and the username typed', () => {
    expect(signupSearch({ token: 't1', status: 'sent', error: 'taken', reason: 'short', username: 'ada' })).toEqual({
      token: 't1',
      status: 'sent',
      error: 'taken',
      reason: 'short',
      username: 'ada',
    })
  })

  it('drops what it doesn’t know, and a username longer than one can be', () => {
    expect(signupSearch({ status: 'done', error: 'nope', username: 'a'.repeat(33) })).toEqual({
      token: undefined,
      status: undefined,
      error: undefined,
      reason: undefined,
      username: undefined,
    })
  })
})

describe('which step shows a sign-up error', () => {
  it('shows request errors on the first step and finish errors on the last', () => {
    expect(isRequestError('limited')).toBe(true)
    expect(isRequestError('taken')).toBe(false)
    expect(isFinishError('taken')).toBe(true)
    expect(isFinishError('limited')).toBe(false)
    expect(isFinishError(undefined)).toBe(false)
  })

  it('marks the fields each finish error is about', () => {
    expect(finishFieldErrors('username')).toEqual({ username: true, password: false, confirm: false })
    expect(finishFieldErrors('taken')).toEqual({ username: true, password: false, confirm: false })
    expect(finishFieldErrors('policy')).toEqual({ username: false, password: true, confirm: false })
    expect(finishFieldErrors('mismatch')).toEqual({ username: false, password: true, confirm: true })
    expect(finishFieldErrors('unavailable')).toEqual({ username: false, password: false, confirm: false })
  })
})
