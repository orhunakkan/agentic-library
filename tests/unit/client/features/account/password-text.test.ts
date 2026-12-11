import { describe, expect, it } from 'vitest'
import { newPasswordMessage, parseReason } from '~/client/features/account/password-text'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (error: 'mismatch' | 'policy', reason?: 'short' | 'long' | 'username') =>
  english._(newPasswordMessage(error, reason))

describe('newPasswordMessage', () => {
  it('says what is wrong with the new password', () => {
    expect(say('mismatch')).toBe('The new passwords don’t match.')
    expect(say('mismatch', 'short')).toBe('The new passwords don’t match.')
    expect(say('policy', 'short')).toBe('Use at least 15 characters.')
    expect(say('policy', 'long')).toBe('Use at most 256 characters.')
    expect(say('policy', 'username')).toBe('Don’t use your username.')
    expect(say('policy')).toBe('Choose a different password.')
  })
})

describe('parseReason', () => {
  it('takes only the known codes', () => {
    expect(parseReason('short')).toBe('short')
    expect(parseReason('<b>hi</b>')).toBeUndefined()
    expect(parseReason(undefined)).toBeUndefined()
  })
})
