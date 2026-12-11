import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  ADDED_MESSAGE,
  addProblemMessage,
  signInProblemMessage,
  UNAVAILABLE_MESSAGE,
} from '~/client/features/passkeys/passkey-problems'
import type { AddProblem, Problem, SignInProblem } from '~/client/features/passkeys/passkeys-client'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor | null) => message && english._(message)
const signInProblemText = (problem: Problem<SignInProblem>) => say(signInProblemMessage(problem))
const addProblemText = (problem: Problem<AddProblem>) => say(addProblemMessage(problem))

const server = <P extends string>(code: P) => ({ kind: 'server' as const, code })
const browser = (name: string) => ({ kind: 'browser' as const, name })

describe('adding a passkey', () => {
  it('has a sentence for every server code', () => {
    expect(addProblemText(server('password'))).toBe('Your password is incorrect.')
    expect(addProblemText(server('quota'))).toBe(
      'You have 10 passkeys, the most an account can have. Remove one to add another.',
    )
    expect(addProblemText(server('expired'))).toBe('That took too long. Try again.')
    expect(addProblemText(server('taken'))).toBe('This passkey is already set up for a Folio account.')
    expect(addProblemText(server('refused'))).toBe('Folio couldn’t check that passkey. Try again.')
    expect(addProblemText(server('invalid'))).toBe('Folio couldn’t check that passkey. Try again.')
    expect(addProblemText(server('failed'))).toBe('Folio couldn’t check that passkey. Try again.')
    expect(addProblemText(server('network'))).toBe('Couldn’t reach Folio. Check your connection and try again.')
    expect(addProblemText(server('signed_out'))).toBe('You’ve been signed out. Sign in again to add a passkey.')
  })

  it('says a passkey was added, and leaves no English in the pseudo-locale', () => {
    expect(say(ADDED_MESSAGE)).toBe('Passkey added.')
    const pseudo = testI18n('en-XA')
    const codes = ['password', 'quota', 'expired', 'taken', 'refused', 'network', 'signed_out'] as const
    const lines = [...codes.map((code) => addProblemMessage(server(code))), ADDED_MESSAGE]
    expect(
      untranslatedWords(
        lines.map((line) => (line ? pseudo._(line) : '')),
        ['Folio'],
      ),
    ).toEqual([])
  })

  it('says nothing when the reader cancelled, and names a device that has one already', () => {
    expect(addProblemText(browser('NotAllowedError'))).toBeNull()
    expect(addProblemText(browser('AbortError'))).toBeNull()
    expect(addProblemText(browser('InvalidStateError'))).toBe('This device already has a passkey for your account.')
    expect(addProblemText(browser('SecurityError'))).toBe('Folio couldn’t check that passkey. Try again.')
  })
})

describe('signing in with a passkey', () => {
  it('has a sentence for every server code', () => {
    expect(signInProblemText(server('refused'))).toBe(
      'That passkey didn’t work. Try again, or sign in with your password.',
    )
    expect(signInProblemText(server('invalid'))).toBe(
      'That passkey didn’t work. Try again, or sign in with your password.',
    )
    expect(signInProblemText(server('limited'))).toBe(
      'Too many sign-in attempts from this network. Try again in 15 minutes.',
    )
    expect(signInProblemText(server('unavailable'))).toBe(say(UNAVAILABLE_MESSAGE))
    expect(say(UNAVAILABLE_MESSAGE)).toBe('Signing in isn’t working right now. Try again in a few minutes.')
    expect(signInProblemText(server('network'))).toBe('Couldn’t reach Folio. Check your connection and try again.')
  })

  it('says nothing when the reader cancelled or it timed out', () => {
    expect(signInProblemText(browser('NotAllowedError'))).toBeNull()
    expect(signInProblemText(browser('AbortError'))).toBeNull()
    expect(signInProblemText(browser('SecurityError'))).toBe(
      'That passkey didn’t work. Try again, or sign in with your password.',
    )
  })
})
