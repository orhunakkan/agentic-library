import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

const PASSWORD_REASONS = ['short', 'long', 'username'] as const
export type PasswordReason = (typeof PASSWORD_REASONS)[number]

/** What the account, sign-up and reset-password pages say about a new password that won't do. */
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

export const parseReason = (value: unknown): PasswordReason | undefined => PASSWORD_REASONS.find((r) => r === value)
