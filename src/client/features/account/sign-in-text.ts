import { UNAVAILABLE_TEXT } from '~/client/features/passkeys/passkey-problems'
import { DEFAULT_AFTER_SIGN_IN } from '~/shared/lib/safe-next'
import { SSO_TAKEN_TEXT } from './account-messages'
import { type PasswordReason, parseReason } from './password-text'

/** A link's token from the query, when it's text of a length a token can have. */
export const tokenOf = (search: Record<string, unknown>): string | undefined =>
  typeof search.token === 'string' && search.token.length <= 100 ? search.token : undefined

/** What the sign-up, reset-password and confirm-email pages say about a link that no longer works. */
export const LINK_INVALID_TEXT = 'This link has expired or was already used.'

/** What the forgot- and reset-password pages say when this server can't send mail. */
export const RESET_OFF_TEXT =
  'Password reset by email isn’t set up on this server. Ask the site’s owner to reset your password.'

/** What the forgot- and reset-password pages say when asking for a link, or using one, fails. */
export const RESET_UNAVAILABLE_TEXT = 'Password reset isn’t working right now. Try again in a few minutes.'

const LOGIN_STATUSES = ['account-deleted', 'password-reset'] as const
const LOGIN_ERRORS = ['invalid', 'unavailable', 'sso-unlinked', 'sso-failed', 'sso-not-allowed', 'sso-taken'] as const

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

export const LOGIN_ERROR_TEXT: Record<NonNullable<LoginSearch['error']>, string> = {
  invalid: 'Username or password is incorrect.',
  unavailable: UNAVAILABLE_TEXT,
  'sso-unlinked':
    'No Folio account is linked to that sign-in. Sign in with your password, then link it on your account page.',
  'sso-failed': 'Single sign-on didn’t work. Try again, or sign in another way.',
  'sso-not-allowed': 'Your single sign-on account isn’t in a group allowed to use Folio.',
  'sso-taken': SSO_TAKEN_TEXT,
}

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

export const FORGOT_ERROR_TEXT: Record<NonNullable<ForgotSearch['error']>, string> = {
  invalid: 'Enter your username or email address.',
  limited: 'Too many reset requests from this network. Try again in an hour.',
  unavailable: RESET_UNAVAILABLE_TEXT,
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
