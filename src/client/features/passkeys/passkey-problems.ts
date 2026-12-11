import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { MAX_PASSKEYS } from '~/shared/passkeys/passkeys'
import { NETWORK_MESSAGE } from '../account/access-token-text'
import { WRONG_PASSWORD_MESSAGE } from '../account/account-messages'
import type { AddProblem, Problem, SignInProblem } from './passkeys-client'

const max = MAX_PASSKEYS
export const QUOTA_MESSAGE = msg`You have ${max} passkeys, the most an account can have. Remove one to add another.`

export const ADDED_MESSAGE = msg`Passkey added.`

const cancelled = (name: string) => name === 'NotAllowedError' || name === 'AbortError'

const NOT_CHECKED = msg`Folio couldn’t check that passkey. Try again.`

const ADD_MESSAGES: Record<AddProblem, MessageDescriptor> = {
  password: WRONG_PASSWORD_MESSAGE,
  quota: QUOTA_MESSAGE,
  expired: msg`That took too long. Try again.`,
  taken: msg`This passkey is already set up for a Folio account.`,
  refused: NOT_CHECKED,
  invalid: NOT_CHECKED,
  failed: NOT_CHECKED,
  network: NETWORK_MESSAGE,
  signed_out: msg`You’ve been signed out. Sign in again to add a passkey.`,
}

/** What the account page says when adding a passkey fails, or null when the reader cancelled it. */
export function addProblemMessage(problem: Problem<AddProblem>): MessageDescriptor | null {
  if (problem.kind === 'server') return ADD_MESSAGES[problem.code]
  if (cancelled(problem.name)) return null
  if (problem.name === 'InvalidStateError') return msg`This device already has a passkey for your account.`
  return ADD_MESSAGES.refused
}

/** What the sign-in page says when signing in isn't working; the page's own errors say it too. */
export const UNAVAILABLE_MESSAGE = msg`Signing in isn’t working right now. Try again in a few minutes.`

/** What the sign-in page says when a passkey sign-in fails. */
const SIGN_IN_MESSAGES: Record<SignInProblem, MessageDescriptor> = {
  refused: msg`That passkey didn’t work. Try again, or sign in with your password.`,
  invalid: msg`That passkey didn’t work. Try again, or sign in with your password.`,
  limited: msg`Too many sign-in attempts from this network. Try again in 15 minutes.`,
  unavailable: UNAVAILABLE_MESSAGE,
  network: NETWORK_MESSAGE,
}

export function signInProblemMessage(problem: Problem<SignInProblem>): MessageDescriptor | null {
  if (problem.kind === 'server') return SIGN_IN_MESSAGES[problem.code]
  if (cancelled(problem.name)) return null
  return SIGN_IN_MESSAGES.refused
}
