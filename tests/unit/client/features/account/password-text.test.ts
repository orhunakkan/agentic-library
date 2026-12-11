import { describe, expect, it } from 'vitest'
import {
  MISMATCH_TEXT,
  newPasswordMessage,
  newPasswordText,
  parseReason,
} from '~/client/features/account/password-text'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')

describe('newPasswordText', () => {
  it('says what is wrong with the new password', () => {
    expect(newPasswordText('mismatch', undefined)).toBe(MISMATCH_TEXT)
    expect(newPasswordText('mismatch', 'short')).toBe('The new passwords don’t match.')
    expect(newPasswordText('policy', 'short')).toBe('Use at least 15 characters.')
    expect(newPasswordText('policy', 'long')).toBe('Use at most 256 characters.')
    expect(newPasswordText('policy', 'username')).toBe('Don’t use your username.')
    expect(newPasswordText('policy', undefined)).toBe('Choose a different password.')
  })
})

describe('newPasswordMessage', () => {
  it('says in English just what newPasswordText says, which the account page shows until it is translated', () => {
    for (const error of ['mismatch', 'policy'] as const)
      for (const reason of ['short', 'long', 'username', undefined] as const)
        expect(english._(newPasswordMessage(error, reason))).toBe(newPasswordText(error, reason))
  })
})

describe('parseReason', () => {
  it('takes only the known codes', () => {
    expect(parseReason('short')).toBe('short')
    expect(parseReason('<b>hi</b>')).toBeUndefined()
    expect(parseReason(undefined)).toBeUndefined()
  })
})
