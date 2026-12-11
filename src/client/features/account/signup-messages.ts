import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { isOneOf } from '~/shared/lib/json-shape'
import {
  SIGNUP_ERRORS,
  SIGNUP_FINISH_ERRORS,
  SIGNUP_REQUEST_ERRORS,
  type SignupFinishError,
  type SignupRequestError,
} from '~/shared/signup/signup'
import { newPasswordMessage, type PasswordReason, parseReason } from './password-text'
import { LINK_INVALID_MESSAGE, tokenOf } from './sign-in-text'

export const SIGNUP_SENT_MESSAGE = msg`Check your inbox. If the address can receive mail, a link to finish signing up is on its way. It works for 24 hours.`

export const SIGNUP_CLOSED_MESSAGE = msg`Sign-up is closed on this server. Accounts are created by the site’s owner.`
export const SIGNUP_UNAVAILABLE_MESSAGE = msg`Sign-up isn’t working right now. Try again in a few minutes.`
export const SIGNUP_LINK_INVALID_MESSAGE = LINK_INVALID_MESSAGE

const REQUEST_ERRORS: Record<SignupRequestError, MessageDescriptor> = {
  invalid: msg`Enter an email address, like name@example.com.`,
  limited: msg`Too many sign-up requests from this network. Try again in an hour.`,
  busy: msg`Sign-up is busy today. Try again tomorrow.`,
  unavailable: SIGNUP_UNAVAILABLE_MESSAGE,
}

export const requestErrorMessage = (error: SignupRequestError): MessageDescriptor => REQUEST_ERRORS[error]

export function finishErrorMessage(error: SignupFinishError, reason: PasswordReason | undefined): MessageDescriptor {
  switch (error) {
    case 'username':
      return msg`Usernames are 3 to 32 characters: lowercase letters, digits, - and _, starting with a letter or digit.`
    case 'taken':
      return msg`That username isn’t available. Try another.`
    case 'policy':
    case 'mismatch':
      return newPasswordMessage(error, reason)
    case 'unavailable':
      return SIGNUP_UNAVAILABLE_MESSAGE
  }
}

/** The sign-up page's query: the link's token, whether a link was sent, what went wrong, and what was typed. */
export interface SignupSearch {
  token?: string
  status?: 'sent'
  error?: SignupRequestError | SignupFinishError
  reason?: PasswordReason
  username?: string
}

export const signupSearch = (search: Record<string, unknown>): SignupSearch => ({
  token: tokenOf(search),
  status: search.status === 'sent' ? 'sent' : undefined,
  error: SIGNUP_ERRORS.find((e) => e === search.error),
  reason: parseReason(search.reason),
  username: typeof search.username === 'string' && search.username.length <= 32 ? search.username : undefined,
})

/** An error the first step, asking for a link, shows. */
export const isRequestError = (e: SignupSearch['error']): e is SignupRequestError => isOneOf(e, SIGNUP_REQUEST_ERRORS)

/** An error the last step, choosing a username and password, shows. */
export const isFinishError = (e: SignupSearch['error']): e is SignupFinishError => isOneOf(e, SIGNUP_FINISH_ERRORS)

/** Which of the last step's fields an error is about. */
export const finishFieldErrors = (error: SignupFinishError | undefined) => ({
  username: error === 'username' || error === 'taken',
  password: error === 'policy' || error === 'mismatch',
  confirm: error === 'mismatch',
})
