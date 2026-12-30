import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  ACCOUNT_ERRORS,
  ACCOUNT_STATUS_MESSAGES,
  AI_MODEL_DESCRIPTIONS,
  API_KEY_ERRORS,
  API_KEY_STATUS_MESSAGES,
  accountErrorMessage,
  accountSearch,
  apiKeyErrorMessage,
  apiKeysErrorMessage,
  apiKeysSearch,
  apiKeysStatusMessage,
  bouncedAddresses,
  EMAIL_ERROR_CODES,
  ENDPOINT_ERRORS,
  ENDPOINT_STATUS_MESSAGES,
  endpointErrorField,
  endpointErrorMessage,
  isDeleteError,
  isEmailError,
  isKeyError,
  isPageError,
  isPasswordError,
  isSsoError,
  isTwoStepError,
  newAddressHeading,
  readwiseProblemMessage,
  readwiseSentMessage,
  readwiseWaitingMessage,
  SSO_ERROR_CODES,
  savedNoticeFor,
  speechModelMessage,
  speechUsageMessage,
  TWO_STEP_ERROR_CODES,
} from '~/client/features/account/account-messages'
import type { Provider } from '~/server/api-keys'
import { AI_MODELS } from '~/shared/lib/ai-models'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor) => english._(message)
const sayMaybe = (message: MessageDescriptor | null) => message && english._(message)
const sayAll = <K extends string>(messages: Record<K, MessageDescriptor>) =>
  Object.fromEntries(Object.entries<MessageDescriptor>(messages).map(([key, message]) => [key, say(message)]))
const accountErrorText = (...args: Parameters<typeof accountErrorMessage>) => say(accountErrorMessage(...args))
const apiKeyErrorText = (...args: Parameters<typeof apiKeyErrorMessage>) => say(apiKeyErrorMessage(...args))
const apiKeysErrorText = (...args: Parameters<typeof apiKeysErrorMessage>) => say(apiKeysErrorMessage(...args))
const endpointErrorText = (...args: Parameters<typeof endpointErrorMessage>) => say(endpointErrorMessage(...args))
const apiKeysStatusText = (...args: Parameters<typeof apiKeysStatusMessage>) => say(apiKeysStatusMessage(...args))
const speechUsageText = (...args: Parameters<typeof speechUsageMessage>) => say(speechUsageMessage(...args))
const readwiseProblemText = (...args: Parameters<typeof readwiseProblemMessage>) =>
  sayMaybe(readwiseProblemMessage(...args))
const readwiseWaitingText = (waiting: number) => sayMaybe(readwiseWaitingMessage(waiting))

describe('/account messages', () => {
  it('has a sentence for every status but welcome, which has its own notice', () => {
    expect(sayAll(ACCOUNT_STATUS_MESSAGES)).toEqual({
      'password-changed': 'Password changed. Every other session has been signed out.',
      'signed-out-others': 'Every other session has been signed out.',
      'email-sent': 'Check your inbox: the confirmation link works for 24 hours.',
      'email-confirmed': 'Your email address is confirmed.',
      'email-removed': 'Your email address has been removed.',
      'passkey-removed': 'Passkey removed.',
      'sso-linked': 'Single sign-on is linked. You can sign in with it now.',
      'sso-unlinked': 'Single sign-on is unlinked.',
      'language-saved': 'Language saved.',
      'two-step-off': 'Two-step sign-in is off.',
    })
  })

  it('has a sentence for every error', () => {
    expect(Object.fromEntries(ACCOUNT_ERRORS.map((e) => [e, accountErrorText(e, undefined)]))).toEqual({
      mismatch: 'The new passwords don’t match.',
      policy: 'Choose a different password.',
      current: 'Your current password is incorrect.',
      'delete-current': 'Your password is incorrect.',
      'last-admin': 'You’re the only admin. Make someone else an admin on the Users page first.',
      invalid: 'That request wasn’t understood. Try again.',
      unavailable: 'Something went wrong. Try again in a few minutes.',
      'email-invalid': 'Enter an email address like name@example.com.',
      'email-current': 'Your password is incorrect.',
      'email-same': 'That’s already your confirmed address.',
      'email-limit': 'You’ve asked for 5 links in the last hour. Try again later.',
      'email-busy': 'Folio can’t send more mail right now. Try again later.',
      'email-failed': 'The email couldn’t be sent. Try again in a few minutes.',
      'sso-taken': 'That single sign-on account is already linked to another Folio account.',
      'sso-failed': 'Single sign-on didn’t work. Try again.',
      'sso-current': 'Your password is incorrect.',
      'sso-not-allowed': 'Your single sign-on account isn’t in a group allowed to use Folio.',
      'sso-last-way-in':
        'Your account has no password, so single sign-on is how it confirms changes. Set a password before you unlink it.',
      'two-step-current': 'Your password is incorrect.',
      'two-step-code': 'That code is incorrect, or was already used.',
      'two-step-locked': 'Too many wrong passwords or codes. Try again in 15 minutes.',
      'two-step-expired': 'That setup has run out. Turn on two-step sign-in again for a new code to scan.',
    })
  })

  it('says why a new password was refused', () => {
    expect(accountErrorText('policy', 'short')).toBe('Use at least 15 characters.')
  })

  it('tells the Email section’s errors from the rest', () => {
    expect(ACCOUNT_ERRORS.filter(isEmailError)).toEqual([...EMAIL_ERROR_CODES])
    expect(isEmailError(undefined)).toBe(false)
  })

  it('tells the Single sign-on section’s errors from the rest', () => {
    expect(ACCOUNT_ERRORS.filter(isSsoError)).toEqual([...SSO_ERROR_CODES])
    expect(isSsoError(undefined)).toBe(false)
  })

  it('tells the Two-step sign-in section’s errors from the rest', () => {
    expect(ACCOUNT_ERRORS.filter(isTwoStepError)).toEqual([...TWO_STEP_ERROR_CODES])
    expect(isTwoStepError(undefined)).toBe(false)
  })
})

describe('/account/api-keys messages', () => {
  it('has a sentence for every status', () => {
    expect(sayAll(API_KEY_STATUS_MESSAGES)).toEqual({
      saved: 'Key saved.',
      deleted: 'Key deleted.',
      'model-saved': 'Model saved.',
      'speech-model-saved': 'Voice model saved.',
      'readwise-sent': 'Your waiting highlights were sent to Readwise.',
      'readwise-nothing': 'Nothing was waiting to go to Readwise.',
      'readwise-running': 'Folio is already sending your highlights to Readwise.',
    })
  })

  it('has a sentence for every error in the Anthropic section, and at the top', () => {
    const anthropic = {
      shape: 'That doesn’t look like an Anthropic API key. Keys start with sk-ant- and have no spaces.',
      anthropic: 'That doesn’t look like an Anthropic API key. Keys start with sk-ant- and have no spaces.',
      openai: 'That’s an OpenAI key. Paste it in the OpenAI section below.',
      gemini: 'That’s a Gemini key. Paste it in the Gemini section below.',
      rejected: 'This key was rejected.',
      permission: 'This key was rejected.',
      unavailable: 'Couldn’t check the key, try again.',
      limit: 'Too many key changes in the last hour. Try again later.',
      invalid: 'That request wasn’t understood. Try again.',
      failed: 'Something went wrong. Try again in a few minutes.',
      'readwise-refused': 'Readwise refused your token. Save a new one.',
      'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
    }
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, 'anthropic')]))).toEqual(anthropic)
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, undefined)]))).toEqual(anthropic)
  })

  it('has a sentence for every error in the ElevenLabs section', () => {
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, 'elevenlabs')]))).toEqual({
      shape: 'That doesn’t look like an ElevenLabs API key.',
      anthropic: 'That’s an Anthropic key. Paste it in the Anthropic section above.',
      openai: 'That doesn’t look like an ElevenLabs API key.',
      gemini: 'That doesn’t look like an ElevenLabs API key.',
      rejected: 'This key was rejected.',
      permission: 'This key can’t read your voices. In ElevenLabs, allow it Voices (read) and Text to Speech.',
      unavailable: 'Couldn’t check the key, try again.',
      limit: 'Too many key changes in the last hour. Try again later.',
      invalid: 'That request wasn’t understood. Try again.',
      failed: 'Something went wrong. Try again in a few minutes.',
      'readwise-refused': 'Readwise refused your token. Save a new one.',
      'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
    })
  })

  it('has a sentence for every error in the OpenAI section, pointing an Anthropic key to its own section', () => {
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, 'openai')]))).toEqual({
      shape: 'That doesn’t look like an OpenAI API key. Keys start with sk- and have no spaces.',
      anthropic: 'That’s an Anthropic key. Paste it in the Anthropic section above.',
      openai: 'That doesn’t look like an OpenAI API key. Keys start with sk- and have no spaces.',
      gemini: 'That’s a Gemini key. Paste it in the Gemini section below.',
      rejected: 'This key was rejected.',
      permission: 'This key was rejected.',
      unavailable: 'Couldn’t check the key, try again.',
      limit: 'Too many key changes in the last hour. Try again later.',
      invalid: 'That request wasn’t understood. Try again.',
      failed: 'Something went wrong. Try again in a few minutes.',
      'readwise-refused': 'Readwise refused your token. Save a new one.',
      'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
    })
  })

  it('has a sentence for every error in the Gemini section, pointing Anthropic and OpenAI keys above', () => {
    const geminiShape = 'That doesn’t look like a Gemini API key. Keys start with AQ. or AIza and have no spaces.'
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, 'gemini')]))).toEqual({
      shape: geminiShape,
      anthropic: 'That’s an Anthropic key. Paste it in the Anthropic section above.',
      openai: 'That’s an OpenAI key. Paste it in the OpenAI section above.',
      gemini: geminiShape,
      rejected: 'This key was rejected.',
      permission: 'This key was rejected.',
      unavailable: 'Couldn’t check the key, try again.',
      limit: 'Too many key changes in the last hour. Try again later.',
      invalid: 'That request wasn’t understood. Try again.',
      failed: 'Something went wrong. Try again in a few minutes.',
      'readwise-refused': 'Readwise refused your token. Save a new one.',
      'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
    })
  })

  it('has a sentence for every error in the Readwise section, about a token rather than a key', () => {
    const readwiseShape = 'That doesn’t look like a Readwise access token. Copy it from readwise.io/access_token.'
    expect(Object.fromEntries(API_KEY_ERRORS.map((e) => [e, apiKeyErrorText(e, 'readwise')]))).toEqual({
      shape: readwiseShape,
      anthropic: readwiseShape,
      openai: readwiseShape,
      gemini: readwiseShape,
      rejected: 'Readwise refused this token. Copy a new one from readwise.io/access_token.',
      permission: 'Readwise refused this token. Copy a new one from readwise.io/access_token.',
      unavailable: 'Couldn’t check the token with Readwise, try again.',
      limit: 'Too many key changes in the last hour. Try again later.',
      invalid: 'That request wasn’t understood. Try again.',
      failed: 'Something went wrong. Try again in a few minutes.',
      'readwise-refused': 'Readwise refused your token. Save a new one.',
      'readwise-busy': 'Readwise isn’t taking highlights right now. Folio will try again later.',
    })
  })
})

describe('the endpoint section’s messages', () => {
  it('has a sentence for every status', () => {
    expect(sayAll(ENDPOINT_STATUS_MESSAGES)).toEqual({
      'endpoint-saved': 'Endpoint saved.',
      'endpoint-unlisted':
        'Endpoint saved. Its list of models doesn’t name this one, but some servers don’t list every model they run, so check the name if answers fail.',
      'endpoint-removed': 'Endpoint removed.',
    })
  })

  it('has a sentence for every error, its own or a key error said for an endpoint', () => {
    expect(Object.fromEntries(ENDPOINT_ERRORS.map((e) => [e, endpointErrorText(e)]))).toEqual({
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
      'endpoint-voice':
        'Name each voice with letters, digits and _ . + ( ) -, separated by commas, and give at most 50.',
      'endpoint-voices': 'Name at least one voice for read aloud.',
      unreachable: 'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
    })
    expect(endpointErrorText('shape')).toBe('An API key is at most 300 characters, with no spaces.')
    expect(endpointErrorText('rejected')).toBe('Your endpoint refused this key.')
    expect(endpointErrorText('limit')).toBe('Too many key changes in the last hour. Try again later.')
    expect(apiKeyErrorText('rejected', 'compatible')).toBe('Your endpoint refused this key.')
  })

  it('marks the field each error is about', () => {
    expect(Object.fromEntries(ENDPOINT_ERRORS.map((e) => [e, endpointErrorField(e)]))).toEqual({
      'endpoint-url': 'url',
      'endpoint-scheme': 'url',
      'endpoint-address': 'url',
      'endpoint-own-host': 'url',
      'endpoint-redirect': 'url',
      'endpoint-model': 'model',
      'endpoint-context': 'context',
      'endpoint-speech-model': 'speech-model',
      'endpoint-voice': 'speech-voices',
      'endpoint-voices': 'speech-voices',
      unreachable: 'url',
    })
    expect(endpointErrorField('shape')).toBe('key')
    expect(endpointErrorField('rejected')).toBe('key')
    expect(endpointErrorField('limit')).toBeNull()
    expect(endpointErrorField(undefined)).toBeNull()
  })
})

describe('the API keys page’s notices', () => {
  it('say a status in the words of its own list', () => {
    expect(apiKeysStatusText('saved')).toBe('Key saved.')
    expect(apiKeysStatusText('endpoint-removed')).toBe('Endpoint removed.')
  })

  it('say an error in the endpoint’s words in its section, or for its own errors, and a key’s words elsewhere', () => {
    expect(apiKeysErrorText('rejected', 'compatible')).toBe('Your endpoint refused this key.')
    expect(apiKeysErrorText('rejected', 'openai')).toBe('This key was rejected.')
    expect(apiKeysErrorText('unreachable', undefined)).toBe(
      'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
    )
    expect(apiKeysErrorText('failed', undefined)).toBe('Something went wrong. Try again in a few minutes.')
  })
})

describe('apiKeysSearch', () => {
  it('keeps the endpoint section, its statuses and its errors', () => {
    expect(apiKeysSearch({ status: 'endpoint-unlisted', provider: 'compatible' })).toEqual({
      status: 'endpoint-unlisted',
      error: undefined,
      provider: 'compatible',
    })
    expect(apiKeysSearch({ error: 'endpoint-address', provider: 'compatible' }).error).toBe('endpoint-address')
  })

  it('keeps the Readwise section as a provider', () => {
    expect(apiKeysSearch({ status: 'saved', provider: 'readwise' }).provider).toBe('readwise')
  })

  it('keeps a status, an error and a provider the page knows', () => {
    expect(apiKeysSearch({ status: 'saved', error: 'limit', provider: 'elevenlabs' })).toEqual({
      status: 'saved',
      error: 'limit',
      provider: 'elevenlabs',
    })
  })

  it('drops the values it doesn’t know', () => {
    expect(apiKeysSearch({ status: 'gone', error: 'nope', provider: 'google' })).toEqual({
      status: undefined,
      error: undefined,
      provider: undefined,
    })
  })
})

describe('isKeyError', () => {
  it('marks the field for an error about the key typed, and not for the rest', () => {
    expect(API_KEY_ERRORS.filter(isKeyError)).toEqual([
      'shape',
      'anthropic',
      'openai',
      'gemini',
      'rejected',
      'permission',
    ])
    expect(isKeyError(undefined)).toBe(false)
  })
})

describe('speechUsageText', () => {
  it('says what read aloud used on the key, and about what it cost', () => {
    expect(speechUsageText({ characters: 12_500, cost: 0.5 }, 'eleven_v4_turbo')).toBe(
      'Read aloud used 12,500 characters on this key in the last 30 days (about $0.50 at Eleven v4 Turbo’s pay-as-you-go price).',
    )
  })

  it('says when read aloud hasn’t used it', () => {
    expect(speechUsageText({ characters: 0, cost: 0 }, 'eleven_v4')).toBe(
      'Read aloud hasn’t used this key in the last 30 days.',
    )
  })
})

describe('accountSearch', () => {
  it('keeps a status, an error and a password reason the page knows', () => {
    expect(accountSearch({ status: 'welcome', error: 'policy', reason: 'short' })).toEqual({
      status: 'welcome',
      error: 'policy',
      reason: 'short',
    })
  })

  it('drops the values it doesn’t know', () => {
    expect(accountSearch({ status: 'gone', error: 'nope', reason: 7 })).toEqual({
      status: undefined,
      error: undefined,
      reason: undefined,
    })
  })
})

describe('where the account page shows an error', () => {
  it('shows each error in exactly one place: password, delete, email, single sign-on, two-step or the top of the page', () => {
    const placeOf = (error: (typeof ACCOUNT_ERRORS)[number]) =>
      [
        isPasswordError(error),
        isDeleteError(error),
        isEmailError(error),
        isSsoError(error),
        isTwoStepError(error),
        isPageError(error),
      ].filter(Boolean).length
    expect(ACCOUNT_ERRORS.map(placeOf)).toEqual(ACCOUNT_ERRORS.map(() => 1))
  })

  it('keeps password and delete errors in their sections', () => {
    expect(ACCOUNT_ERRORS.filter(isPasswordError)).toEqual(['mismatch', 'policy', 'current'])
    expect(ACCOUNT_ERRORS.filter(isDeleteError)).toEqual(['delete-current', 'last-admin'])
    expect(ACCOUNT_ERRORS.filter(isPageError)).toEqual(['invalid', 'unavailable'])
    expect(isPageError(undefined)).toBe(false)
  })
})

describe('savedNoticeFor', () => {
  it('says what was saved, but not the statuses said elsewhere', () => {
    expect(savedNoticeFor('password-changed')).toBe('password-changed')
    expect(savedNoticeFor('email-sent')).toBe('email-sent')
    expect(savedNoticeFor('welcome')).toBeNull()
    expect(savedNoticeFor('passkey-removed')).toBeNull()
    expect(savedNoticeFor('token-revoked')).toBeNull()
    expect(savedNoticeFor('opds-key-revoked')).toBeNull()
    expect(savedNoticeFor('app-disconnected')).toBeNull()
    expect(savedNoticeFor('sso-linked')).toBeNull()
    expect(savedNoticeFor('sso-unlinked')).toBeNull()
    expect(savedNoticeFor(undefined)).toBeNull()
  })
})

describe('the email section', () => {
  const confirmed = { email: 'ada@example.com' }
  const pending = { email: 'ada@new.example', bounced: false }

  it('lists the addresses mail bounced from, the confirmed one first', () => {
    expect(bouncedAddresses({ confirmed, bounced: true, pending: { ...pending, bounced: true } })).toEqual([
      'ada@example.com',
      'ada@new.example',
    ])
    expect(bouncedAddresses({ confirmed, bounced: false, pending })).toEqual([])
    expect(bouncedAddresses({ confirmed: null, bounced: true, pending: null })).toEqual([])
  })

  it('heads the new-address form by what the account has', () => {
    expect(sayMaybe(newAddressHeading({ confirmed, bounced: false, pending }))).toBe('Change address')
    expect(sayMaybe(newAddressHeading({ confirmed: null, bounced: false, pending }))).toBe('Use a different address')
    expect(newAddressHeading({ confirmed: null, bounced: false, pending: null })).toBeNull()
  })
})

describe('the Readwise status line', () => {
  const STATUS = { sent: 0, waiting: 0, paused: false, lastError: null }

  it('says how many highlights went to Readwise, and when the last did', () => {
    expect(say(readwiseSentMessage(0, null))).toBe('No highlights sent to Readwise yet.')
    expect(say(readwiseSentMessage(1, null))).toBe('1 highlight sent to Readwise.')
    expect(say(readwiseSentMessage(12_345, '5 Mar 2026, 10:00'))).toBe(
      '12,345 highlights sent to Readwise, last 5 Mar 2026, 10:00.',
    )
  })

  it('says how many are waiting, or nothing when none are', () => {
    expect(readwiseWaitingText(0)).toBeNull()
    expect(readwiseWaitingText(1)).toBe('1 highlight is waiting to be sent.')
    expect(readwiseWaitingText(2_000)).toBe('2,000 highlights are waiting to be sent.')
  })

  it('says why sending stopped, a refused token first', () => {
    expect(readwiseProblemText(STATUS)).toBeNull()
    expect(readwiseProblemText({ ...STATUS, paused: true, lastError: 'busy' })).toBe(
      'Readwise refused your token. Save a new one.',
    )
    expect(readwiseProblemText({ ...STATUS, lastError: 'busy' })).toBe('Readwise is busy.')
    expect(readwiseProblemText({ ...STATUS, lastError: 'unavailable' })).toBe('Readwise didn’t answer.')
  })
})

describe('the model choices’ descriptions', () => {
  it('describe every model', () => {
    expect(AI_MODELS.map((model) => say(AI_MODEL_DESCRIPTIONS[model.id]))).toEqual(
      AI_MODELS.map((model) => model.description),
    )
  })

  it('describe each voice model with what an hour of listening costs', () => {
    expect(say(speechModelMessage('eleven_v4_turbo'))).toBe('Fast, about $2.20 an hour of listening')
    expect(say(speechModelMessage('eleven_v4'))).toBe('The most natural, about $4.30 an hour of listening')
  })
})

describe('the messages in the pseudo-locale', () => {
  it('leave no English, but for names and addresses', () => {
    const pseudo = testI18n('en-XA')
    const providers: (Provider | undefined)[] = [
      undefined,
      'anthropic',
      'openai',
      'elevenlabs',
      'readwise',
      'compatible',
    ]
    const messages = [
      ...Object.values(ACCOUNT_STATUS_MESSAGES),
      ...ACCOUNT_ERRORS.map((error) => accountErrorMessage(error, 'short')),
      ...providers.flatMap((provider) =>
        [...API_KEY_ERRORS, ...ENDPOINT_ERRORS].map((error) => apiKeysErrorMessage(error, provider)),
      ),
      ...Object.values(API_KEY_STATUS_MESSAGES),
      ...Object.values(ENDPOINT_STATUS_MESSAGES),
      ...Object.values(AI_MODEL_DESCRIPTIONS),
      speechModelMessage('eleven_v4'),
      speechUsageMessage({ characters: 5, cost: 1 }, 'eleven_v4'),
      readwiseSentMessage(2, 'ţíḿé'),
      readwiseWaitingMessage(2),
      readwiseProblemMessage({ paused: false, lastError: 'busy' }),
    ]
    const texts = messages.map((message) => (message ? pseudo._(message) : ''))
    const names = ['Folio', 'Readwise', 'Anthropic', 'OpenAI', 'ElevenLabs', 'Opus', 'GPT', 'Claude', 'Eleven']
    const addresses = [
      'https',
      'openrouter',
      'ai',
      'api',
      'readwise',
      'io',
      'access_token',
      'sk',
      'ant',
      'name',
      'example',
      'com',
    ]
    expect(untranslatedWords(texts, [...names, ...addresses])).toEqual([])
  })
})
