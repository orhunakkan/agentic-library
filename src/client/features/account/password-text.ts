import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

const PASSWORD_REASONS = ['short', 'long', 'username'] as const
export type PasswordReason = (typeof PASSWORD_REASONS)[number]

/**
 * What the sign-up and reset-password pages, which are translated, say about a new password that won't do. The
 * account page isn't translated yet, so it uses the English strings below, `newPasswordText`; converting it removes
 * them.
 */
const POLICY_MESSAGES: Record<PasswordReason, MessageDescriptor> = {
  short: msg`Use at least 15 characters.`,
  long: msg`Use at most 256 characters.`,
  username: msg`Don’t use your username.`,
}

export function newPasswordMessage(
  error: 'mismatch' | 'policy',
  reason: PasswordReason | undefined,
): MessageDescriptor {
  if (error === 'mismatch') return msg`The new passwords don’t match.`
  return reason ? POLICY_MESSAGES[reason] : msg`Choose a different password.`
}

const POLICY_TEXT: Record<PasswordReason, string> = {
  short: 'Use at least 15 characters.',
  long: 'Use at most 256 characters.',
  username: 'Don’t use your username.',
}

export const MISMATCH_TEXT = 'The new passwords don’t match.'

export function newPasswordText(error: 'mismatch' | 'policy', reason: PasswordReason | undefined): string {
  if (error === 'mismatch') return MISMATCH_TEXT
  return reason ? POLICY_TEXT[reason] : 'Choose a different password.'
}

export const parseReason = (value: unknown): PasswordReason | undefined => PASSWORD_REASONS.find((r) => r === value)
