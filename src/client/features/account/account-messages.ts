import { msg } from '@lingui/core/macro'
import type { Provider } from '~/server/api-keys'
import { isOneOf } from '~/shared/lib/json-shape'
import { type SpeechModelId, speechModelName, usd } from '~/shared/lib/speech-models'
import { newPasswordText, type PasswordReason, parseReason } from './password-text'

export const ACCOUNT_STATUSES = [
  'password-changed',
  'signed-out-others',
  'email-sent',
  'email-confirmed',
  'email-removed',
  'passkey-removed',
  'token-revoked',
  'opds-key-revoked',
  'welcome',
  'sso-linked',
  'sso-unlinked',
  'language-saved',
] as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

export const EMAIL_ERROR_CODES = [
  'email-invalid',
  'email-current',
  'email-same',
  'email-limit',
  'email-busy',
  'email-failed',
] as const
export type EmailError = (typeof EMAIL_ERROR_CODES)[number]

/** The errors the Single sign-on section shows itself. */
export const SSO_ERROR_CODES = ['sso-taken', 'sso-failed', 'sso-current', 'sso-not-allowed', 'sso-last-way-in'] as const
export type SsoError = (typeof SSO_ERROR_CODES)[number]

export const ACCOUNT_ERRORS = [
  'mismatch',
  'policy',
  'current',
  'delete-current',
  'last-admin',
  'invalid',
  'unavailable',
  ...EMAIL_ERROR_CODES,
  ...SSO_ERROR_CODES,
] as const
export type AccountError = (typeof ACCOUNT_ERRORS)[number]

export const ACCOUNT_STATUS_TEXT: Record<
  Exclude<AccountStatus, 'welcome' | 'token-revoked' | 'opds-key-revoked'>,
  string
> = {
  'password-changed': 'Password changed. Every other session has been signed out.',
  'signed-out-others': 'Every other session has been signed out.',
  'email-sent': 'Check your inbox: the confirmation link works for 24 hours.',
  'email-confirmed': 'Your email address is confirmed.',
  'email-removed': 'Your email address has been removed.',
  'passkey-removed': 'Passkey removed.',
  'sso-linked': 'Single sign-on is linked. You can sign in with it now.',
  'sso-unlinked': 'Single sign-on is unlinked.',
  'language-saved': 'Language saved.',
}

/** Said in both places a link can end: the sign-in page and the account page. */
export const SSO_TAKEN_TEXT = 'That single sign-on account is already linked to another Folio account.'
export const SSO_NOT_ALLOWED_TEXT = 'Your single sign-on account isn’t in a group allowed to use Folio.'

/**
 * The two sentences above, for the sign-in page, which is translated. The account page isn't yet, so it keeps the
 * English strings; converting it removes them.
 */
export const SSO_TAKEN_MESSAGE = msg`That single sign-on account is already linked to another Folio account.`
export const SSO_NOT_ALLOWED_MESSAGE = msg`Your single sign-on account isn’t in a group allowed to use Folio.`

export const SSO_ERRORS: Record<SsoError, string> = {
  'sso-taken': SSO_TAKEN_TEXT,
  'sso-failed': 'Single sign-on didn’t work. Try again.',
  'sso-current': 'Your password is incorrect.',
  'sso-not-allowed': SSO_NOT_ALLOWED_TEXT,
  'sso-last-way-in':
    'Your account has no password, so single sign-on is how it confirms changes. Set a password before you unlink it.',
}

export const EMAIL_ERRORS: Record<EmailError, string> = {
  'email-invalid': 'Enter an email address like name@example.com.',
  'email-current': 'Your password is incorrect.',
  'email-same': 'That’s already your confirmed address.',
  'email-limit': 'You’ve asked for 5 links in the last hour. Try again later.',
  'email-busy': 'Folio can’t send more mail right now. Try again later.',
  'email-failed': 'The email couldn’t be sent. Try again in a few minutes.',
}

export const isEmailError = (error: AccountError | undefined): error is EmailError => isOneOf(error, EMAIL_ERROR_CODES)

export const isSsoError = (error: AccountError | undefined): error is SsoError => isOneOf(error, SSO_ERROR_CODES)

export function accountErrorText(error: AccountError, reason: PasswordReason | undefined): string {
  if (isEmailError(error)) return EMAIL_ERRORS[error]
  if (isSsoError(error)) return SSO_ERRORS[error]
  switch (error) {
    case 'mismatch':
    case 'policy':
      return newPasswordText(error, reason)
    case 'current':
      return 'Your current password is incorrect.'
    case 'delete-current':
      return 'Your password is incorrect.'
    case 'last-admin':
      return 'You’re the only admin. Make someone else an admin on the Users page first.'
    case 'invalid':
      return 'That request wasn’t understood. Try again.'
    case 'unavailable':
      return 'Something went wrong. Try again in a few minutes.'
  }
}

export const API_KEY_STATUSES = [
  'saved',
  'deleted',
  'model-saved',
  'speech-model-saved',
  'readwise-sent',
  'readwise-nothing',
  'readwise-running',
] as const
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number]

export const API_KEY_ERRORS = [
  'shape',
  'anthropic',
  'openai',
  'rejected',
  'permission',
  'unavailable',
  'limit',
  'invalid',
  'failed',
  'readwise-refused',
  'readwise-busy',
] as const
export type ApiKeyError = (typeof API_KEY_ERRORS)[number]

/** What the endpoint section says after a save or a removal. */
export const ENDPOINT_STATUS_TEXT = {
  'endpoint-saved': 'Endpoint saved.',
  'endpoint-unlisted':
    'Endpoint saved. Its list of models doesn’t name this one, but some servers don’t list every model they run, so check the name if answers fail.',
  'endpoint-removed': 'Endpoint removed.',
} as const
export type EndpointStatus = keyof typeof ENDPOINT_STATUS_TEXT
const ENDPOINT_STATUSES = Object.keys(ENDPOINT_STATUS_TEXT) as EndpointStatus[]

/** The endpoint section's own errors, and the field each is about. */
const ENDPOINT_ERROR_TEXT = {
  'endpoint-url':
    'Enter the base URL your provider gives, such as https://openrouter.ai/api/v1, without a password or a query.',
  'endpoint-scheme': 'This server calls endpoints over https:// only.',
  'endpoint-address': 'Folio won’t call that address: it is on a private, local or reserved network.',
  'endpoint-own-host': 'That’s this Folio server’s own address.',
  'endpoint-redirect': 'That address redirects somewhere else. Enter the address it redirects to.',
  'endpoint-model': 'Enter the model’s name as your endpoint lists it, in at most 200 characters.',
  'endpoint-context': 'Enter the context size in tokens, a whole number from 4,000 to 2,000,000.',
  'endpoint-speech-model':
    'Enter the speech model as your endpoint names it, in at most 200 characters, or leave both read aloud fields empty.',
  'endpoint-voice': 'Name each voice with letters, digits and _ . + ( ) -, separated by commas, and give at most 50.',
  'endpoint-voices': 'Name at least one voice for read aloud.',
  unreachable: 'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
} as const
export type EndpointError = keyof typeof ENDPOINT_ERROR_TEXT
export const ENDPOINT_ERRORS = Object.keys(ENDPOINT_ERROR_TEXT) as EndpointError[]

const isEndpointError = (error: string): error is EndpointError => error in ENDPOINT_ERROR_TEXT

/** An error in the endpoint section, its own or a key error said of the endpoint's key. */
export function endpointErrorText(error: ApiKeyError | EndpointError): string {
  return isEndpointError(error) ? ENDPOINT_ERROR_TEXT[error] : apiKeyErrorText(error, 'compatible')
}

export type EndpointField = 'url' | 'model' | 'key' | 'context' | 'speech-model' | 'speech-voices'

/** The endpoint form's field an error is about, which is marked invalid; null for one about none of them. */
export function endpointErrorField(error: ApiKeyError | EndpointError | undefined): EndpointField | null {
  if (error === undefined) return null
  if (error === 'endpoint-model') return 'model'
  if (error === 'endpoint-context') return 'context'
  if (error === 'endpoint-speech-model') return 'speech-model'
  if (error === 'endpoint-voice' || error === 'endpoint-voices') return 'speech-voices'
  if (isEndpointError(error)) return 'url'
  return isKeyError(error) ? 'key' : null
}

const COMMON_KEY_ERRORS: Record<Exclude<ApiKeyError, 'shape' | 'anthropic' | 'openai' | 'permission'>, string> = {
  rejected: 'This key was rejected.',
  unavailable: 'Couldn’t check the key, try again.',
  limit: 'Too many key changes in the last hour. Try again later.',
  invalid: 'That request wasn’t understood. Try again.',
  failed: 'Something went wrong. Try again in a few minutes.',
  'readwise-refused': 'Readwise refused your token. Save a new one.',
  'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
}

const ELEVENLABS_PERMISSION =
  'This key can’t read your voices. In ElevenLabs, allow it Voices (read) and Text to Speech.'

const ANTHROPIC_SHAPE = 'That doesn’t look like an Anthropic API key. Keys start with sk-ant- and have no spaces.'
const IN_ANTHROPIC = 'That’s an Anthropic key. Paste it in the Anthropic section above.'
const READWISE_SHAPE = 'That doesn’t look like a Readwise access token. Copy it from readwise.io/access_token.'
const READWISE_REFUSED = 'Readwise refused this token. Copy a new one from readwise.io/access_token.'

/** Each section's own sentences; anything not here is said the same way everywhere. */
const PROVIDER_KEY_ERRORS: Record<Provider, Partial<Record<ApiKeyError, string>>> = {
  anthropic: {
    shape: ANTHROPIC_SHAPE,
    anthropic: ANTHROPIC_SHAPE,
    openai: 'That’s an OpenAI key. Paste it in the OpenAI section below.',
  },
  openai: {
    shape: 'That doesn’t look like an OpenAI API key. Keys start with sk- and have no spaces.',
    anthropic: IN_ANTHROPIC,
    openai: 'That doesn’t look like an OpenAI API key. Keys start with sk- and have no spaces.',
  },
  elevenlabs: {
    shape: 'That doesn’t look like an ElevenLabs API key.',
    anthropic: IN_ANTHROPIC,
    openai: 'That doesn’t look like an ElevenLabs API key.',
    permission: ELEVENLABS_PERMISSION,
  },
  compatible: {
    shape: 'An API key is at most 300 characters, with no spaces.',
    rejected: 'Your endpoint refused this key.',
    permission: 'Your endpoint refused this key.',
  },
  readwise: {
    shape: READWISE_SHAPE,
    anthropic: READWISE_SHAPE,
    openai: READWISE_SHAPE,
    rejected: READWISE_REFUSED,
    permission: READWISE_REFUSED,
    unavailable: 'Couldn’t check the token with Readwise, try again.',
  },
}

export function apiKeyErrorText(error: ApiKeyError, provider: Provider | undefined): string {
  const own = PROVIDER_KEY_ERRORS[provider ?? 'anthropic'][error]
  if (own) return own
  return error === 'permission'
    ? COMMON_KEY_ERRORS.rejected
    : COMMON_KEY_ERRORS[error as keyof typeof COMMON_KEY_ERRORS]
}

export const API_KEY_STATUS_TEXT: Record<ApiKeyStatus, string> = {
  saved: 'Key saved.',
  deleted: 'Key deleted.',
  'model-saved': 'Model saved.',
  'speech-model-saved': 'Voice model saved.',
  'readwise-sent': 'Your waiting highlights were sent to Readwise.',
  'readwise-nothing': 'Nothing was waiting to go to Readwise.',
  'readwise-running': 'Folio is already sending your highlights to Readwise.',
}

const KEY_PROVIDERS = [
  'anthropic',
  'openai',
  'compatible',
  'elevenlabs',
  'readwise',
] as const satisfies readonly Provider[]

/** What a form on the API keys page posted back: what happened, what went wrong, and in which provider's section. */
export interface ApiKeysSearch {
  status?: ApiKeyStatus | EndpointStatus
  error?: ApiKeyError | EndpointError
  provider?: Provider
}

/** Keeps the query's `status`, `error` and `provider` only when each is one the page knows. */
export const apiKeysSearch = (search: Record<string, unknown>): ApiKeysSearch => ({
  status: [...API_KEY_STATUSES, ...ENDPOINT_STATUSES].find((s) => s === search.status),
  error: [...API_KEY_ERRORS, ...ENDPOINT_ERRORS].find((e) => e === search.error),
  provider: KEY_PROVIDERS.find((p) => p === search.provider),
})

const STATUS_TEXT: Record<ApiKeyStatus | EndpointStatus, string> = { ...API_KEY_STATUS_TEXT, ...ENDPOINT_STATUS_TEXT }

/** What a status says, wherever it shows. */
export function apiKeysStatusText(status: ApiKeyStatus | EndpointStatus): string {
  return STATUS_TEXT[status]
}

/** What an error says in a section, or at the top of the page when it is in none. */
export function apiKeysErrorText(error: ApiKeyError | EndpointError, provider: Provider | undefined): string {
  return provider === 'compatible' || isEndpointError(error)
    ? endpointErrorText(error)
    : apiKeyErrorText(error, provider)
}

/** True for the errors that are about the key typed, which mark its field as invalid. */
export const isKeyError = (error: ApiKeyError | EndpointError | undefined) =>
  error === 'shape' || error === 'anthropic' || error === 'openai' || error === 'rejected' || error === 'permission'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** How many highlights Readwise has taken, the start of the Readwise section's status line. */
export const readwiseSentText = (sent: number): string =>
  sent === 0 ? 'No highlights sent to Readwise yet.' : `${count(sent, 'highlight', 'highlights')} sent to Readwise`

/** How many highlights changed since Readwise last took one, or null when none did. */
export const readwiseWaitingText = (waiting: number): string | null =>
  waiting === 0 ? null : `${count(waiting, 'highlight is', 'highlights are')} waiting to be sent.`

/** Why sending stopped: a refused token, which waits for a new one, or a 429 or an outage, which Folio waits out. */
export function readwiseProblemText(status: {
  paused: boolean
  lastError: 'busy' | 'unavailable' | null
}): string | null {
  if (status.paused) return 'Readwise refused your token. Save a new one.'
  if (status.lastError === 'busy') return 'Readwise is busy.'
  if (status.lastError === 'unavailable') return 'Readwise didn’t answer.'
  return null
}

/** What read aloud spent on the ElevenLabs key in the last 30 days, at `model`'s pay-as-you-go price. */
export function speechUsageText(usage: { characters: number; cost: number }, model: SpeechModelId): string {
  return usage.characters > 0
    ? `Read aloud used ${usage.characters.toLocaleString('en-GB')} characters on this key in the last 30 days (about ${usd(usage.cost)} at ${speechModelName(model)}’s pay-as-you-go price).`
    : 'Read aloud hasn’t used this key in the last 30 days.'
}

/** What a form on the account page posted back: what happened, what went wrong, and why a new password was refused. */
export interface AccountSearch {
  status?: AccountStatus
  error?: AccountError
  reason?: PasswordReason
}

/** Keeps the query's `status`, `error` and `reason` only when each is one the page knows. */
export const accountSearch = (search: Record<string, unknown>): AccountSearch => ({
  status: ACCOUNT_STATUSES.find((s) => s === search.status),
  error: ACCOUNT_ERRORS.find((e) => e === search.error),
  reason: parseReason(search.reason),
})

/** The errors the Change password section shows itself. */
export const isPasswordError = (error: AccountError | undefined): error is 'mismatch' | 'policy' | 'current' =>
  error === 'mismatch' || error === 'policy' || error === 'current'

/** The errors the Delete account section shows itself. */
export const isDeleteError = (error: AccountError | undefined): error is 'delete-current' | 'last-admin' =>
  error === 'delete-current' || error === 'last-admin'

/** An error no section shows, which the page shows at its top. */
export const isPageError = (error: AccountError | undefined): error is AccountError =>
  error !== undefined && !isPasswordError(error) && !isDeleteError(error) && !isEmailError(error) && !isSsoError(error)

/** The statuses their own sections say, where they happened. */
const SAID_IN_SECTION: readonly AccountStatus[] = ['passkey-removed', 'sso-linked', 'sso-unlinked']

/** The statuses the page's green notice says; the others are said where they happened, or not at all. */
export const savedNoticeFor = (status: AccountStatus | undefined): keyof typeof ACCOUNT_STATUS_TEXT | null =>
  status &&
  status !== 'welcome' &&
  status !== 'token-revoked' &&
  status !== 'opds-key-revoked' &&
  !SAID_IN_SECTION.includes(status)
    ? status
    : null

/** The account's email addresses, as the Email section reads them. */
export interface EmailAddresses {
  confirmed: { email: string } | null
  bounced: boolean
  pending: { email: string; bounced: boolean } | null
}

/** The addresses Folio has stopped sending to: the confirmed one, then the one waiting to be confirmed. */
export const bouncedAddresses = ({ confirmed, bounced, pending }: EmailAddresses): string[] => [
  ...(confirmed && bounced ? [confirmed.email] : []),
  ...(pending?.bounced ? [pending.email] : []),
]

/** The heading over the form for a new address, or none when the account has no address yet. */
export const newAddressHeading = ({ confirmed, pending }: EmailAddresses): string | null =>
  confirmed ? 'Change address' : pending ? 'Use a different address' : null
