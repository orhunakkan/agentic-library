import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { UNAVAILABLE_MESSAGE } from '~/client/features/passkeys/passkey-problems'
import { DEFAULT_AFTER_SIGN_IN } from '~/shared/lib/safe-next'
import type { SignupMode } from '~/shared/signup/signup'
import { SSO_NOT_ALLOWED_MESSAGE, SSO_TAKEN_MESSAGE } from './account-messages'
import { type PasswordReason, parseReason } from './password-text'

/** A link's token from the query, when it's text of a length a token can have. */
export const tokenOf = (search: Record<string, unknown>): string | undefined =>
  typeof search.token === 'string' && search.token.length <= 100 ? search.token : undefined

/** What the sign-up, reset-password and confirm-email pages say about a link that no longer works. */
export const LINK_INVALID_MESSAGE = msg`This link has expired or was already used.`

/** What the forgot- and reset-password pages say when this server can't send mail. */
export const RESET_OFF_MESSAGE = msg`Password reset by email isn’t set up on this server. Ask the site’s owner to reset your password.`

/** What the forgot- and reset-password pages say when asking for a link, or using one, fails. */
export const RESET_UNAVAILABLE_MESSAGE = msg`Password reset isn’t working right now. Try again in a few minutes.`

/** What the sign-in page says below the form about getting an account, for the server's sign-up `mode`. */
export interface SignInFooter {
  text: MessageDescriptor
  link?: { label: MessageDescriptor; href: '/signup' }
}

export function signInFooter(mode: SignupMode, mail: boolean): SignInFooter {
  switch (mode) {
    case 'open':
      return { text: msg`New to Folio?`, link: { label: msg`Create an account`, href: '/signup' } }
    case 'invite':
      return {
        text: mail
          ? msg`Accounts are by invitation: the site’s owner sends you a link to create one.`
          : msg`Accounts are by invitation: the site’s owner sends you a link to create one. The owner also resets forgotten passwords.`,
      }
    case 'off':
      return {
        text: mail
          ? msg`Accounts are created by the site’s owner. There is no sign-up.`
          : msg`Accounts are created by the site’s owner. There is no sign-up, and the owner resets forgotten passwords.`,
      }
  }
}

const LOGIN_STATUSES = ['account-deleted', 'password-reset'] as const
const LOGIN_ERRORS = [
  'invalid',
  'unavailable',
  'expired',
  'sso-unlinked',
  'sso-failed',
  'sso-not-allowed',
  'sso-taken',
] as const

/** The sign-in page's query: where to go after, what went wrong, and what just happened. */
export interface LoginSearch {
  next?: string
  error?: (typeof LOGIN_ERRORS)[number]
  status?: (typeof LOGIN_STATUSES)[number]
}

/** Keeps the values the sign-in page knows; a `next` that is the default anyway is dropped from the address. */
export const loginSearch = (search: Record<string, unknown>): LoginSearch => ({
  next: typeof search.next === 'string' && search.next !== DEFAULT_AFTER_SIGN_IN ? search.next : undefined,
  error: LOGIN_ERRORS.find((e) => e === search.error),
  status: LOGIN_STATUSES.find((s) => s === search.status),
})

export const LOGIN_ERROR_MESSAGES: Record<NonNullable<LoginSearch['error']>, MessageDescriptor> = {
  invalid: msg`Username or password is incorrect.`,
  unavailable: UNAVAILABLE_MESSAGE,
  expired: msg`That sign-in ran out, or had too many wrong codes. Sign in again.`,
  'sso-unlinked': msg`No Folio account is linked to that sign-in. Sign in with your password, then link it on your account page.`,
  'sso-failed': msg`Single sign-on didn’t work. Try again, or sign in another way.`,
  'sso-not-allowed': SSO_NOT_ALLOWED_MESSAGE,
  'sso-taken': SSO_TAKEN_MESSAGE,
}

/** The two-step code page's query: whether the code before was wrong. */
export const loginCodeSearch = (search: Record<string, unknown>): { error?: 'wrong' } => ({
  error: search.error === 'wrong' ? 'wrong' : undefined,
})

const FORGOT_ERRORS = ['invalid', 'limited', 'unavailable'] as const

/** The forgot-password page's query: whether a link was sent, and what went wrong. */
export interface ForgotSearch {
  status?: 'sent'
  error?: (typeof FORGOT_ERRORS)[number]
}

export const forgotSearch = (search: Record<string, unknown>): ForgotSearch => ({
  status: search.status === 'sent' ? 'sent' : undefined,
  error: FORGOT_ERRORS.find((e) => e === search.error),
})

export const FORGOT_ERROR_MESSAGES: Record<NonNullable<ForgotSearch['error']>, MessageDescriptor> = {
  invalid: msg`Enter your username or email address.`,
  limited: msg`Too many reset requests from this network. Try again in an hour.`,
  unavailable: RESET_UNAVAILABLE_MESSAGE,
}

const RESET_ERRORS = ['mismatch', 'policy', 'unavailable'] as const

/** The reset-password page's query: the link's token, what went wrong, and why a new password was refused. */
export interface ResetSearch {
  token?: string
  error?: (typeof RESET_ERRORS)[number]
  reason?: PasswordReason
}

export const resetSearch = (search: Record<string, unknown>): ResetSearch => ({
  token: tokenOf(search),
  error: RESET_ERRORS.find((e) => e === search.error),
  reason: parseReason(search.reason),
})

/** The reset error that's about the new password, which the form's fields show; `unavailable` is the page's. */
export const resetFieldError = (error: ResetSearch['error']) =>
  error === 'mismatch' || error === 'policy' ? error : undefined

/** Where the confirm-email page sends a reader who is signed out: sign in, then back to this link. */
export const confirmSignInHref = (token: string | undefined) =>
  `/login?next=${encodeURIComponent(`/confirm-email?token=${token ?? ''}`)}`
