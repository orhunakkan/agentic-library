import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { Provider } from '~/server/api-keys'
import type { AiModelId } from '~/shared/lib/ai-models'
import { isOneOf } from '~/shared/lib/json-shape'
import { hourlyUsd, type SpeechModelId, speechModelName, usd } from '~/shared/lib/speech-models'
import { newPasswordMessage, type PasswordReason, parseReason } from './password-text'

export const ACCOUNT_STATUSES = [
  'password-changed',
  'signed-out-others',
  'email-sent',
  'email-confirmed',
  'email-removed',
  'passkey-removed',
  'token-revoked',
  'opds-key-revoked',
  'app-disconnected',
  'welcome',
  'sso-linked',
  'sso-unlinked',
  'language-saved',
  'two-step-off',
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

/** The errors the Two-step sign-in section shows itself. */
export const TWO_STEP_ERROR_CODES = [
  'two-step-current',
  'two-step-code',
  'two-step-locked',
  'two-step-expired',
] as const
export type TwoStepError = (typeof TWO_STEP_ERROR_CODES)[number]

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
  ...TWO_STEP_ERROR_CODES,
] as const
export type AccountError = (typeof ACCOUNT_ERRORS)[number]

export const ACCOUNT_STATUS_MESSAGES: Record<
  Exclude<AccountStatus, 'welcome' | 'token-revoked' | 'opds-key-revoked' | 'app-disconnected'>,
  MessageDescriptor
> = {
  'password-changed': msg`Password changed. Every other session has been signed out.`,
  'signed-out-others': msg`Every other session has been signed out.`,
  'email-sent': msg`Check your inbox: the confirmation link works for 24 hours.`,
  'email-confirmed': msg`Your email address is confirmed.`,
  'email-removed': msg`Your email address has been removed.`,
  'passkey-removed': msg`Passkey removed.`,
  'sso-linked': msg`Single sign-on is linked. You can sign in with it now.`,
  'sso-unlinked': msg`Single sign-on is unlinked.`,
  'language-saved': msg`Language saved.`,
  'two-step-off': msg`Two-step sign-in is off.`,
}

/** Said in both places a link can end: the sign-in page and the account page. */
export const SSO_TAKEN_MESSAGE = msg`That single sign-on account is already linked to another Folio account.`
export const SSO_NOT_ALLOWED_MESSAGE = msg`Your single sign-on account isn’t in a group allowed to use Folio.`

/** Said wherever a password typed to confirm a change was wrong. */
export const WRONG_PASSWORD_MESSAGE = msg`Your password is incorrect.`

/** For an account with no password, in place of a wrong one: a confirmation covers one change, for 5 minutes. */
export const CONFIRM_AGAIN = msg`Your confirmation ran out. Confirm again first.`

export const SSO_ERRORS: Record<SsoError, MessageDescriptor> = {
  'sso-taken': SSO_TAKEN_MESSAGE,
  'sso-failed': msg`Single sign-on didn’t work. Try again.`,
  'sso-current': WRONG_PASSWORD_MESSAGE,
  'sso-not-allowed': SSO_NOT_ALLOWED_MESSAGE,
  'sso-last-way-in': msg`Your account has no password, so single sign-on is how it confirms changes. Set a password before you unlink it.`,
}

/** Said wherever a two-step code typed was wrong. */
export const CODE_WRONG_MESSAGE = msg`That code is incorrect, or was already used.`

export const TWO_STEP_ERRORS: Record<TwoStepError, MessageDescriptor> = {
  'two-step-current': WRONG_PASSWORD_MESSAGE,
  'two-step-code': CODE_WRONG_MESSAGE,
  'two-step-locked': msg`Too many wrong passwords or codes. Try again in 15 minutes.`,
  'two-step-expired': msg`That setup has run out. Turn on two-step sign-in again for a new code to scan.`,
}

export const EMAIL_ERRORS: Record<EmailError, MessageDescriptor> = {
  'email-invalid': msg`Enter an email address like name@example.com.`,
  'email-current': WRONG_PASSWORD_MESSAGE,
  'email-same': msg`That’s already your confirmed address.`,
  'email-limit': msg`You’ve asked for 5 links in the last hour. Try again later.`,
  'email-busy': msg`Folio can’t send more mail right now. Try again later.`,
  'email-failed': msg`The email couldn’t be sent. Try again in a few minutes.`,
}

/** Said wherever a request the server couldn't read was refused. */
export const INVALID_MESSAGE = msg`That request wasn’t understood. Try again.`

/** Said wherever something failed that trying again later may fix. */
export const FAILED_MESSAGE = msg`Something went wrong. Try again in a few minutes.`

export const isEmailError = (error: AccountError | undefined): error is EmailError => isOneOf(error, EMAIL_ERROR_CODES)

export const isSsoError = (error: AccountError | undefined): error is SsoError => isOneOf(error, SSO_ERROR_CODES)

export const isTwoStepError = (error: AccountError | undefined): error is TwoStepError =>
  isOneOf(error, TWO_STEP_ERROR_CODES)

export function accountErrorMessage(error: AccountError, reason: PasswordReason | undefined): MessageDescriptor {
  if (isEmailError(error)) return EMAIL_ERRORS[error]
  if (isSsoError(error)) return SSO_ERRORS[error]
  if (isTwoStepError(error)) return TWO_STEP_ERRORS[error]
  switch (error) {
    case 'mismatch':
    case 'policy':
      return newPasswordMessage(error, reason)
    case 'current':
      return msg`Your current password is incorrect.`
    case 'delete-current':
      return WRONG_PASSWORD_MESSAGE
    case 'last-admin':
      return msg`You’re the only admin. Make someone else an admin on the Users page first.`
    case 'invalid':
      return INVALID_MESSAGE
    case 'unavailable':
      return FAILED_MESSAGE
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
  'gemini',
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
export const ENDPOINT_STATUS_MESSAGES = {
  'endpoint-saved': msg`Endpoint saved.`,
  'endpoint-unlisted': msg`Endpoint saved. Its list of models doesn’t name this one, but some servers don’t list every model they run, so check the name if answers fail.`,
  'endpoint-removed': msg`Endpoint removed.`,
} as const satisfies Record<string, MessageDescriptor>
type EndpointStatus = keyof typeof ENDPOINT_STATUS_MESSAGES
const ENDPOINT_STATUSES = Object.keys(ENDPOINT_STATUS_MESSAGES) as EndpointStatus[]

/** The endpoint section's own errors, and the field each is about. */
const ENDPOINT_ERROR_MESSAGES = {
  'endpoint-url': msg`Enter the base URL your provider gives, such as https://openrouter.ai/api/v1, without a password or a query.`,
  'endpoint-scheme': msg`This server calls endpoints over https:// only.`,
  'endpoint-address': msg`Folio won’t call that address: it is on a private, local or reserved network.`,
  'endpoint-own-host': msg`That’s this Folio server’s own address.`,
  'endpoint-redirect': msg`That address redirects somewhere else. Enter the address it redirects to.`,
  'endpoint-model': msg`Enter the model’s name as your endpoint lists it, in at most 200 characters.`,
  'endpoint-context': msg`Enter the context size in tokens, a whole number from 4,000 to 2,000,000.`,
  'endpoint-speech-model': msg`Enter the speech model as your endpoint names it, in at most 200 characters, or leave both read aloud fields empty.`,
  'endpoint-voice': msg`Name each voice with letters, digits and _ . + ( ) -, separated by commas, and give at most 50.`,
  'endpoint-voices': msg`Name at least one voice for read aloud.`,
  unreachable: msg`Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.`,
} as const satisfies Record<string, MessageDescriptor>
type EndpointError = keyof typeof ENDPOINT_ERROR_MESSAGES
export const ENDPOINT_ERRORS = Object.keys(ENDPOINT_ERROR_MESSAGES) as EndpointError[]

const isEndpointError = (error: string): error is EndpointError => error in ENDPOINT_ERROR_MESSAGES

/** An error in the endpoint section, its own or a key error said of the endpoint's key. */
export function endpointErrorMessage(error: ApiKeyError | EndpointError): MessageDescriptor {
  return isEndpointError(error) ? ENDPOINT_ERROR_MESSAGES[error] : apiKeyErrorMessage(error, 'compatible')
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

/** Said when the server refused a token, here and on the Readwise section's status line. */
const READWISE_TOKEN_REFUSED = msg`Readwise refused your token. Save a new one.`

const COMMON_KEY_ERRORS: Record<
  Exclude<ApiKeyError, 'shape' | 'anthropic' | 'openai' | 'gemini' | 'permission'>,
  MessageDescriptor
> = {
  rejected: msg`This key was rejected.`,
  unavailable: msg`Couldn’t check the key, try again.`,
  limit: msg`Too many key changes in the last hour. Try again later.`,
  invalid: INVALID_MESSAGE,
  failed: FAILED_MESSAGE,
  'readwise-refused': READWISE_TOKEN_REFUSED,
  'readwise-busy': msg`Readwise isn’t taking highlights right now. Folio will try again later.`,
}

const ANTHROPIC_SHAPE = msg`That doesn’t look like an Anthropic API key. Keys start with sk-ant- and have no spaces.`
const OPENAI_SHAPE = msg`That doesn’t look like an OpenAI API key. Keys start with sk- and have no spaces.`
const GEMINI_SHAPE = msg`That doesn’t look like a Gemini API key. Keys start with AQ. or AIza and have no spaces.`
const ELEVENLABS_SHAPE = msg`That doesn’t look like an ElevenLabs API key.`
const IN_ANTHROPIC = msg`That’s an Anthropic key. Paste it in the Anthropic section above.`
const IN_OPENAI_ABOVE = msg`That’s an OpenAI key. Paste it in the OpenAI section above.`
const IN_GEMINI_BELOW = msg`That’s a Gemini key. Paste it in the Gemini section below.`
const READWISE_SHAPE = msg`That doesn’t look like a Readwise access token. Copy it from readwise.io/access_token.`
const READWISE_REFUSED = msg`Readwise refused this token. Copy a new one from readwise.io/access_token.`
const ENDPOINT_REFUSED = msg`Your endpoint refused this key.`

/** Each section's own sentences; anything not here is said the same way everywhere. */
const PROVIDER_KEY_ERRORS: Record<Provider, Partial<Record<ApiKeyError, MessageDescriptor>>> = {
  anthropic: {
    shape: ANTHROPIC_SHAPE,
    anthropic: ANTHROPIC_SHAPE,
    openai: msg`That’s an OpenAI key. Paste it in the OpenAI section below.`,
    gemini: IN_GEMINI_BELOW,
  },
  openai: { shape: OPENAI_SHAPE, anthropic: IN_ANTHROPIC, openai: OPENAI_SHAPE, gemini: IN_GEMINI_BELOW },
  gemini: { shape: GEMINI_SHAPE, anthropic: IN_ANTHROPIC, openai: IN_OPENAI_ABOVE, gemini: GEMINI_SHAPE },
  elevenlabs: {
    shape: ELEVENLABS_SHAPE,
    anthropic: IN_ANTHROPIC,
    openai: ELEVENLABS_SHAPE,
    gemini: ELEVENLABS_SHAPE,
    permission: msg`This key can’t read your voices. In ElevenLabs, allow it Voices (read) and Text to Speech.`,
  },
  compatible: {
    shape: msg`An API key is at most 300 characters, with no spaces.`,
    rejected: ENDPOINT_REFUSED,
    permission: ENDPOINT_REFUSED,
  },
  readwise: {
    shape: READWISE_SHAPE,
    anthropic: READWISE_SHAPE,
    openai: READWISE_SHAPE,
    gemini: READWISE_SHAPE,
    rejected: READWISE_REFUSED,
    permission: READWISE_REFUSED,
    unavailable: msg`Couldn’t check the token with Readwise, try again.`,
  },
}

export function apiKeyErrorMessage(error: ApiKeyError, provider: Provider | undefined): MessageDescriptor {
  const own = PROVIDER_KEY_ERRORS[provider ?? 'anthropic'][error]
  if (own) return own
  return error === 'permission'
    ? COMMON_KEY_ERRORS.rejected
    : COMMON_KEY_ERRORS[error as keyof typeof COMMON_KEY_ERRORS]
}

export const API_KEY_STATUS_MESSAGES: Record<ApiKeyStatus, MessageDescriptor> = {
  saved: msg`Key saved.`,
  deleted: msg`Key deleted.`,
  'model-saved': msg`Model saved.`,
  'speech-model-saved': msg`Voice model saved.`,
  'readwise-sent': msg`Your waiting highlights were sent to Readwise.`,
  'readwise-nothing': msg`Nothing was waiting to go to Readwise.`,
  'readwise-running': msg`Folio is already sending your highlights to Readwise.`,
}

const KEY_PROVIDERS = [
  'anthropic',
  'openai',
  'gemini',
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

const STATUS_MESSAGES: Record<ApiKeyStatus | EndpointStatus, MessageDescriptor> = {
  ...API_KEY_STATUS_MESSAGES,
  ...ENDPOINT_STATUS_MESSAGES,
}

/** What a status says, wherever it shows. */
export function apiKeysStatusMessage(status: ApiKeyStatus | EndpointStatus): MessageDescriptor {
  return STATUS_MESSAGES[status]
}

/** What an error says in a section, or at the top of the page when it is in none. */
export function apiKeysErrorMessage(
  error: ApiKeyError | EndpointError,
  provider: Provider | undefined,
): MessageDescriptor {
  return provider === 'compatible' || isEndpointError(error)
    ? endpointErrorMessage(error)
    : apiKeyErrorMessage(error, provider)
}

/** True for the errors that are about the key typed, which mark its field as invalid. */
export const isKeyError = (error: ApiKeyError | EndpointError | undefined) =>
  error === 'shape' ||
  error === 'anthropic' ||
  error === 'openai' ||
  error === 'gemini' ||
  error === 'rejected' ||
  error === 'permission'

/**
 * How many highlights Readwise has taken, the Readwise section's status line, with when it last took one, `last`, as
 * the page writes the time.
 */
export function readwiseSentMessage(sent: number, last: string | null): MessageDescriptor {
  if (sent === 0) return msg`No highlights sent to Readwise yet.`
  return last === null
    ? msg`${plural(sent, { one: '# highlight sent to Readwise.', other: '# highlights sent to Readwise.' })}`
    : msg`${plural(sent, {
        one: `# highlight sent to Readwise, last ${last}.`,
        other: `# highlights sent to Readwise, last ${last}.`,
      })}`
}

/** How many highlights changed since Readwise last took one, or null when none did. */
export const readwiseWaitingMessage = (waiting: number): MessageDescriptor | null =>
  waiting === 0
    ? null
    : msg`${plural(waiting, { one: '# highlight is waiting to be sent.', other: '# highlights are waiting to be sent.' })}`

/** Why sending stopped: a refused token, which waits for a new one, or a 429 or an outage, which Folio waits out. */
export function readwiseProblemMessage(status: {
  paused: boolean
  lastError: 'busy' | 'unavailable' | null
}): MessageDescriptor | null {
  if (status.paused) return READWISE_TOKEN_REFUSED
  if (status.lastError === 'busy') return msg`Readwise is busy.`
  if (status.lastError === 'unavailable') return msg`Readwise didn’t answer.`
  return null
}

/** What read aloud spent on the ElevenLabs key in the last 30 days, at `model`'s pay-as-you-go price. */
export function speechUsageMessage(
  usage: { characters: number; cost: number },
  model: SpeechModelId,
): MessageDescriptor {
  if (usage.characters === 0) return msg`Read aloud hasn’t used this key in the last 30 days.`
  const cost = usd(usage.cost)
  const name = speechModelName(model)
  return msg`${plural(usage.characters, {
    one: `Read aloud used # character on this key in the last 30 days (about ${cost} at ${name}’s pay-as-you-go price).`,
    other: `Read aloud used # characters on this key in the last 30 days (about ${cost} at ${name}’s pay-as-you-go price).`,
  })}`
}

/** What each model is like, and roughly what a question costs on it, beside its name in the model choice. */
export const AI_MODEL_DESCRIPTIONS: Record<AiModelId, MessageDescriptor> = {
  'claude-opus-5-5': msg`The most capable. A first question on a long book costs about $1–2, follow-ups a few cents.`,
  'claude-sonnet-5-5': msg`Quick and capable, about half the cost of Opus: $0.60–1 for a first question on a long book.`,
  'claude-haiku-5-5': msg`The fastest and cheapest: about $0.25 for a first question on a long book, a cent after that.`,
  'gpt-6.2-astra': msg`OpenAI’s most capable. A first question on a long book costs about $2–6, follow-ups about 10 cents.`,
  'gpt-6.1-terra': msg`Fast and efficient: about $0.20–0.80 for a first question on a long book, a cent or two after that.`,
  'gpt-6-luna': msg`OpenAI’s fastest and cheapest: a few cents for a first question on a long book.`,
  'gemini-4-carbon': msg`Google’s most capable. A first question on a long book costs about $0.60–1.50, follow-ups a few cents.`,
  'gemini-4-neon': msg`Fast frontier intelligence: about $0.30–0.80 for a first question on a long book.`,
  'gemini-helium': msg`Google’s fastest and cheapest everyday model: a few cents for a first question on a long book.`,
}

/** A voice model's description: what it is like, and about what an hour of listening costs at its rate. */
export function speechModelMessage(model: SpeechModelId): MessageDescriptor {
  const cost = hourlyUsd(model)
  return model === 'eleven_v4'
    ? msg`The most natural, about ${cost} an hour of listening`
    : msg`Fast, about ${cost} an hour of listening`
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
  error !== undefined &&
  !isPasswordError(error) &&
  !isDeleteError(error) &&
  !isEmailError(error) &&
  !isSsoError(error) &&
  !isTwoStepError(error)

/** The statuses their own sections say, where they happened. */
const SAID_IN_SECTION: readonly AccountStatus[] = ['passkey-removed', 'sso-linked', 'sso-unlinked', 'two-step-off']

/** The statuses the page's green notice says; the others are said where they happened, or not at all. */
export const savedNoticeFor = (status: AccountStatus | undefined): keyof typeof ACCOUNT_STATUS_MESSAGES | null =>
  status &&
  status !== 'welcome' &&
  status !== 'token-revoked' &&
  status !== 'opds-key-revoked' &&
  status !== 'app-disconnected' &&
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
export function newAddressHeading({ confirmed, pending }: EmailAddresses): MessageDescriptor | null {
  if (confirmed) return msg`Change address`
  if (pending) return msg`Use a different address`
  return null
}
