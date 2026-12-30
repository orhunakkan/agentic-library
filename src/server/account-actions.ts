import '@tanstack/react-start/server-only'
import { type EndpointUrlProblem, endpointBase, readEndpointUrl } from '../shared/ai-endpoint/url.ts'
import { isAiChoice } from '../shared/lib/ai-models.ts'
import { isOneOf } from '../shared/lib/json-shape.ts'
import { safeNext } from '../shared/lib/safe-next.ts'
import { isSpeechModel } from '../shared/lib/speech-models.ts'
import { ENDPOINT_VOICE } from '../shared/read-aloud/cloud.ts'
import { isUuid } from '../shared/uuid.ts'
import { isTokenId } from './access-tokens/input.ts'
import { endedDetail, endUserAccess, revokeAccessToken } from './access-tokens/store.ts'
import { deleteAccount } from './admin/store.ts'
import { checkEndpoint, type EndpointCheck, listSpeechVoices, MAX_SPEECH_VOICES } from './ai-endpoint/check.ts'
import { readerEndpointFetch } from './ai-endpoint/guarded-fetch.ts'
import {
  DEFAULT_CONTEXT_TOKENS,
  deleteEndpoint,
  getEndpoint,
  MAX_CONTEXT_TOKENS,
  MIN_CONTEXT_TOKENS,
  saveEndpoint,
} from './ai-endpoint/store.ts'
import { checkAnthropicKey, isAnthropicKeyShape } from './anthropic.ts'
import { canUse, deleteKey, PROVIDERS, type Provider, saveKey, withOptionalKey } from './api-keys.ts'
import { recordEvent } from './audit.ts'
import {
  clearSessionCookie,
  forbidden,
  loginWith,
  readSessionToken,
  requestIp,
  seeOther,
  sessionCookie,
  sessionForRequest,
} from './auth.ts'
import { getConfig } from './config.ts'
import { checkCurrentPassword } from './current-password.ts'
import { type Db, getDb, isDatabaseConfigured, type Pool } from './db.ts'
import { handleEmailForm } from './email/actions.ts'
import { checkGeminiKey, isGeminiKeyShape } from './gemini.ts'
import { choosableLocales, i18nFor } from './i18n/locale.ts'
import { formField, readForm, SIGNED_OUT_FORM_BYTES } from './json-body.ts'
import { endApp } from './oauth/store.ts'
import { identitiesOf, unlinkIdentity } from './oidc/store.ts'
import { providerIdentity } from './oidc/view.ts'
import { revokeOpdsKey } from './opds/keys.ts'
import { checkOpenAiKey, isOpenAiKeyShape } from './openai.ts'
import { parsePasskeyId } from './passkeys/input.ts'
import { removePasskey } from './passkeys/store.ts'
import { hashPassword, passwordProblem } from './passwords.ts'
import { take } from './quota.ts'
import { checkReadwiseKey, readwiseKeyProblem } from './readwise/client.ts'
import { type PushResult, pushPending } from './readwise/push.ts'
import { scheduleReadwisePush } from './readwise/schedule.ts'
import { readwiseTokenDeleted, readwiseTokenSaved } from './readwise/sync.ts'
import { logError } from './redact.ts'
import { hashToken, isSameOrigin, newSessionToken } from './security.ts'
import { createSession, deleteSession, type SessionUser } from './sessions.ts'
import { checkSignIn, finishSignIn, recordCodeRequired } from './sign-in.ts'
import { signedInForm } from './signed-in.ts'
import { checkKey as checkElevenLabsKey, elevenLabsKeyProblem } from './speech/elevenlabs.ts'
import { askForCode, CODE_TRIES } from './totp/sign-in-code.ts'
import { twoStepOn } from './totp/store.ts'
import { findUserById, normalizeUsername, setAiModel, setPasswordHash, setSpeechModel, setUserLocale } from './users.ts'

const loginError = (code: 'invalid' | 'unavailable', next: string) => seeOther(loginWith(code, next))

export async function startSession(db: Db, request: Request, userId: number): Promise<string> {
  const previous = readSessionToken(request.headers)
  if (previous) await deleteSession(db, hashToken(previous))
  const token = newSessionToken()
  const { expiresAt } = await createSession(db, {
    tokenHash: hashToken(token),
    userId,
    ip: requestIp(request),
    userAgent: request.headers.get('user-agent') ?? '',
  })
  return sessionCookie(token, (expiresAt.getTime() - Date.now()) / 1000)
}

export async function handleLogin(request: Request): Promise<Response> {
  if (!isSameOrigin(request.headers, getConfig().appOrigin)) return forbidden()
  const form = await readForm(request, SIGNED_OUT_FORM_BYTES)
  const next = safeNext(form && formField(form, 'next'))
  if (!form) return loginError('invalid', next)
  if (!isDatabaseConfigured()) return loginError('unavailable', next)

  const username = normalizeUsername(formField(form, 'username')).slice(0, 64)
  const password = formField(form, 'password')
  const ip = requestIp(request)
  const db = getDb()
  try {
    const check = await checkSignIn(db, { username, password, ip })
    if (!check.ok) return loginError('invalid', next)
    if (await twoStepOn(db, check.user.id)) {
      await recordCodeRequired(db, { user: check.user, ip })
      return await askForCode(db, check.user.id, {
        attempt: check.attempt.id,
        next,
        tries: CODE_TRIES,
        passwordChangedAt: check.user.passwordChangedAt.toISOString(),
      })
    }
    const cookie = await startSession(db, request, check.user.id)
    await finishSignIn(db, { attempt: check.attempt, userId: check.user.id, ip })
    return seeOther(next, { 'set-cookie': cookie })
  } catch (error) {
    logError('sign-in', error)
    return loginError('unavailable', next)
  }
}

export async function handleLogout(request: Request): Promise<Response> {
  if (!isSameOrigin(request.headers, getConfig().appOrigin)) return forbidden()
  const token = readSessionToken(request.headers)
  if (token && isDatabaseConfigured()) {
    try {
      const db = getDb()
      const session = await sessionForRequest(request)
      await deleteSession(db, hashToken(token))
      if (session) await recordEvent(db, 'logout', { userId: session.userId, ip: requestIp(request) })
    } catch (error) {
      logError('sign-out', error)
    }
  }
  return seeOther('/', { 'set-cookie': clearSessionCookie() })
}

async function changePassword(
  db: Pool,
  session: SessionUser,
  form: FormData,
  currentTokenHash: Buffer,
  ip: string | null,
): Promise<Response> {
  const password = formField(form, 'password')
  if (password !== formField(form, 'confirm')) return seeOther('/account?error=mismatch#password')
  const problem = passwordProblem(password, session.username)
  if (problem) return seeOther(`/account?error=policy&reason=${problem}#password`)
  if (!(await checkCurrentPassword(db, session, formField(form, 'current'), ip, 'change password')))
    return seeOther('/account?error=current#password')
  await setPasswordHash(db, session.userId, await hashPassword(password))
  const ended = await endUserAccess(db, session.userId, { keep: currentTokenHash, via: 'password change', ip })
  await recordEvent(db, 'password.changed', { userId: session.userId, ip, detail: endedDetail(ended) })
  return seeOther('/account?status=password-changed')
}

async function unlinkSso(db: Pool, userId: number, ip: string | null): Promise<Response> {
  const oidc = getConfig().oidc
  if (!oidc) return seeOther('/account?error=invalid')
  const linked = providerIdentity(oidc, await identitiesOf(db, userId))
  if (linked && (await hasNoPassword(db, userId))) return seeOther('/account?error=sso-last-way-in#sso')
  if (linked && (await unlinkIdentity(db, userId, linked.issuer)))
    await recordEvent(db, 'identity.unlinked', {
      userId,
      ip,
      detail: { issuer: linked.issuer, via: 'account' },
    })
  return seeOther('/account?status=sso-unlinked#sso')
}

async function deleteOwnAccount(db: Pool, session: SessionUser, form: FormData, ip: string | null): Promise<Response> {
  if (!(await checkCurrentPassword(db, session, formField(form, 'current'), ip, 'delete account')))
    return seeOther('/account?error=delete-current#delete')
  const result = await deleteAccount(db, session.userId, { ip, detail: { via: 'account page' } })
  if (result === 'last_admin') return seeOther('/account?error=last-admin#delete')
  return seeOther('/login?status=account-deleted', { 'set-cookie': clearSessionCookie() })
}

async function saveLanguage(db: Pool, session: SessionUser, form: FormData): Promise<Response> {
  const chosen = formField(form, 'locale')
  const locale = chosen === '' ? null : chosen
  if (locale !== null && !choosableLocales(session.role).includes(locale))
    return seeOther('/account?error=invalid#language')
  await setUserLocale(db, session.userId, locale)
  return seeOther('/account?status=language-saved#language')
}

export const handleAccount = (request: Request) =>
  signedInForm(request, { log: 'account', next: '/account' }, async ({ session, db, form }) => {
    const ip = requestIp(request)
    const currentTokenHash = hashToken(readSessionToken(request.headers) as string)
    switch (formField(form, 'intent')) {
      case 'change-password':
        return changePassword(db, session, form, currentTokenHash, ip)
      case 'revoke-others': {
        const ended = await endUserAccess(db, session.userId, {
          keep: currentTokenHash,
          via: 'sign out everywhere',
          ip,
        })
        await recordEvent(db, 'sessions.revoked', { userId: session.userId, ip, detail: endedDetail(ended) })
        return seeOther('/account?status=signed-out-others#sessions')
      }
      case 'token-revoke': {
        const id = formField(form, 'token')
        if (isTokenId(id) && (await revokeAccessToken(db, session.userId, id)))
          await recordEvent(db, 'token.revoked', { userId: session.userId, ip, detail: { id, via: 'account page' } })
        return seeOther('/account?status=token-revoked#access-tokens')
      }
      case 'opds-key-revoke': {
        const id = formField(form, 'key')
        const name = isUuid(id) ? await revokeOpdsKey(db, session.userId, id) : null
        if (name !== null)
          await recordEvent(db, 'opds_key.revoked', {
            userId: session.userId,
            ip,
            detail: { id, name, via: 'account page' },
          })
        return seeOther('/account?status=opds-key-revoked#e-readers')
      }
      case 'app-disconnect': {
        await endApp(db, session.userId, formField(form, 'app'), ip)
        return seeOther('/account?status=app-disconnected#connected-apps')
      }
      case 'delete-account':
        return deleteOwnAccount(db, session, form, ip)
      case 'passkey-remove': {
        const id = parsePasskeyId(formField(form, 'passkey'))
        if (id && (await removePasskey(db, session.userId, id)))
          await recordEvent(db, 'passkey.removed', { userId: session.userId, ip, detail: { via: 'account' } })
        return seeOther('/account?status=passkey-removed#passkeys')
      }
      case 'sso-unlink':
        return unlinkSso(db, session.userId, ip)
      case 'email-add':
      case 'email-resend':
      case 'email-remove':
        return handleEmailForm(await i18nFor(request, session), session, form, ip, (password) =>
          checkCurrentPassword(db, session, password, ip, 'email'),
        )
      case 'language':
        return saveLanguage(db, session, form)
      default:
        return seeOther('/account?error=invalid')
    }
  })

/**
 * Whether the account has no password. Then single sign-on is how it confirms a change, so it stays linked: without
 * it the account could never change its email, add a passkey or delete itself, and could lose its last way in.
 */
async function hasNoPassword(db: Db, userId: number): Promise<boolean> {
  return (await findUserById(db, userId))?.passwordHash === null
}

async function saveModel(db: Db, userId: number, ip: string | null, value: string): Promise<Response> {
  const usable = isAiChoice(value) && (value !== 'compatible' || (await canUse(db, userId, 'compatible')))
  if (!usable) return seeOther('/account/api-keys?error=invalid#model')
  const previous = await setAiModel(db, userId, value)
  if (previous !== value)
    await recordEvent(db, 'ai_model.changed', { userId, ip, detail: { from: previous, to: value } })
  return seeOther('/account/api-keys?status=model-saved#model')
}

const speechModelBack = (query: string) => seeOther(`/account/api-keys?${query}&provider=elevenlabs#speech-model`)

async function saveSpeechModel(db: Db, userId: number, ip: string | null, value: string): Promise<Response> {
  if (!isSpeechModel(value)) return speechModelBack('error=invalid')
  const previous = await setSpeechModel(db, userId, value)
  if (previous !== value)
    await recordEvent(db, 'speech_model.changed', { userId, ip, detail: { from: previous, to: value } })
  return speechModelBack('status=speech-model-saved')
}

export interface ApiKeysOptions {
  fetch?: typeof fetch
}

type KeyShapeProblem = 'shape' | 'anthropic' | 'openai' | 'gemini'

interface ProviderKeyRules {
  shape: (key: string) => KeyShapeProblem | null
  check: (
    key: string,
    options: ApiKeysOptions,
  ) => Promise<{ result: 'valid' | 'rejected' | 'permission' | 'unavailable'; status?: number }>
}

function anthropicKeyProblem(key: string): KeyShapeProblem | null {
  if (isAnthropicKeyShape(key)) return null
  if (isOpenAiKeyShape(key)) return 'openai'
  if (isGeminiKeyShape(key)) return 'gemini'
  return 'shape'
}

function openAiKeyProblem(key: string): KeyShapeProblem | null {
  if (isOpenAiKeyShape(key)) return null
  if (key.startsWith('sk-ant-')) return 'anthropic'
  if (isGeminiKeyShape(key)) return 'gemini'
  return 'shape'
}

function geminiKeyProblem(key: string): KeyShapeProblem | null {
  if (isGeminiKeyShape(key)) return null
  if (key.startsWith('sk-ant-')) return 'anthropic'
  if (isOpenAiKeyShape(key)) return 'openai'
  return 'shape'
}

/** The endpoint's key has its own rules, beside its base URL and model: see saveEndpointForm. */
const KEY_RULES: Record<Exclude<Provider, 'compatible'>, ProviderKeyRules> = {
  anthropic: {
    shape: anthropicKeyProblem,
    check: (key, options) => checkAnthropicKey(key, getConfig().anthropicApiBase, options.fetch),
  },
  openai: {
    shape: openAiKeyProblem,
    check: (key, options) => checkOpenAiKey(key, getConfig().openAiApiBase, options.fetch),
  },
  gemini: {
    shape: geminiKeyProblem,
    check: (key, options) => checkGeminiKey(key, getConfig().geminiApiBase, options.fetch),
  },
  elevenlabs: {
    shape: elevenLabsKeyProblem,
    check: (key, options) => checkElevenLabsKey(key, { fetch: options.fetch }),
  },
  readwise: {
    shape: readwiseKeyProblem,
    check: (key, options) => checkReadwiseKey(key, { fetch: options.fetch }),
  },
}

const ENDPOINT_URL_ERRORS: Record<EndpointUrlProblem, string> = {
  url: 'endpoint-url',
  scheme: 'endpoint-scheme',
  address: 'endpoint-address',
}

const hasControlCharacter = (text: string) => [...text].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === '\x7f')

/** The model's name as the endpoint lists it: 1 to 200 characters, no control characters. */
function endpointModel(text: string): string | null {
  const model = text.trim()
  return model && model.length <= 200 && !hasControlCharacter(model) ? model : null
}

/** The context size in tokens, 4,000 to 2,000,000; empty is the default, 32,000. */
function endpointContext(text: string): number | null {
  const digits = text.trim()
  if (!digits) return DEFAULT_CONTEXT_TOKENS
  const tokens = /^\d{1,7}$/.test(digits) ? Number(digits) : 0
  return tokens >= MIN_CONTEXT_TOKENS && tokens <= MAX_CONTEXT_TOKENS ? tokens : null
}

/** The endpoint's key: any 1 to 300 characters without spaces, or none, as a local model needs none. */
function endpointKey(text: string): string | null {
  const key = text.trim()
  return key.length <= 300 && !/\s/.test(key) ? key : null
}

/**
 * Read aloud on the endpoint, from its two optional fields: the speech model, and voices separated by commas, trimmed
 * and once each. Both empty is none. Voices need a model; a model with no voices is filled from the server's list.
 */
function endpointSpeech(
  modelText: string,
  voicesText: string,
): { model: string; voices: string[] } | null | 'endpoint-speech-model' | 'endpoint-voice' {
  const voices = [...new Set(voicesText.split(',').map((v) => v.trim()))].filter(Boolean)
  if (!modelText.trim()) return voices.length > 0 ? 'endpoint-speech-model' : null
  const model = endpointModel(modelText)
  if (!model) return 'endpoint-speech-model'
  if (voices.length > MAX_SPEECH_VOICES || !voices.every((v) => ENDPOINT_VOICE.test(v))) return 'endpoint-voice'
  return { model, voices }
}

function endpointCheckError(check: Exclude<EndpointCheck, { result: 'listed' | 'unlisted' }>): string {
  if (check.result === 'blocked') return `endpoint-${check.reason.replace('_', '-')}`
  return check.result
}

/** Whether `url` has the origin of the endpoint already saved, so its key may go with it. */
async function sameOrigin(db: Db, userId: number, url: URL): Promise<boolean> {
  const current = await getEndpoint(db, userId)
  return current !== null && new URL(current.baseUrl).origin === url.origin
}

interface ParsedEndpointForm {
  url: URL
  model: string
  contextTokens: number
  key: string
  removeKey: boolean
  speech: { model: string; voices: string[] } | null
}

/** Validates the fields of the endpoint form, returning the parsed values or the query error to show. */
function parseEndpointForm(form: FormData): { ok: true; value: ParsedEndpointForm } | { ok: false; query: string } {
  const url = readEndpointUrl(formField(form, 'base_url'), { allowPrivate: getConfig().aiEndpointPrivate })
  if (!url.ok) return { ok: false, query: `error=${ENDPOINT_URL_ERRORS[url.problem]}` }
  const model = endpointModel(formField(form, 'model'))
  if (!model) return { ok: false, query: 'error=endpoint-model' }
  const contextTokens = endpointContext(formField(form, 'context'))
  if (!contextTokens) return { ok: false, query: 'error=endpoint-context' }
  const key = endpointKey(formField(form, 'key'))
  if (key === null) return { ok: false, query: 'error=shape' }
  const speech = endpointSpeech(formField(form, 'speech_model'), formField(form, 'speech_voices'))
  if (typeof speech === 'string') return { ok: false, query: `error=${speech}` }
  return {
    ok: true,
    value: {
      url: url.url,
      model,
      contextTokens,
      key,
      removeKey: formField(form, 'remove_key') === 'on',
      speech,
    },
  }
}

/**
 * Saves the reader's endpoint once it answers its model list, with its key sealed, or with none. A model the list leaves
 * out still saves, with a note. An empty key field keeps the saved key, unless the reader asks to remove it or the
 * endpoint moves to another origin, which a key must never follow. Answers the query the API keys page shows.
 */
async function saveEndpointForm(db: Pool, userId: number, ip: string | null, form: FormData): Promise<string> {
  const parsed = parseEndpointForm(form)
  if (!parsed.ok) return parsed.query
  const { url, model, contextTokens, key, removeKey, speech } = parsed.value
  const host = url.host
  const taken = await take(db, userId, 'api-key', { ip, as: 'ai_endpoint.saved', detail: { host } })
  if (!taken.ok) return 'error=limit'
  const baseUrl = endpointBase(url)
  const keeps = !key && !removeKey && (await sameOrigin(db, userId, url))
  const sent = key || (keeps ? await withOptionalKey(userId, 'compatible', async (saved) => saved, db) : null)
  const doFetch = readerEndpointFetch()
  const check = await checkEndpoint(baseUrl, sent, model, doFetch)
  if (check.result !== 'listed' && check.result !== 'unlisted') {
    const outcome =
      check.result === 'blocked' ? { outcome: 'blocked', reason: check.reason } : { outcome: check.result }
    await taken.settle(outcome, 'ai_endpoint.rejected')
    return `error=${endpointCheckError(check)}`
  }
  /** No sample of speech is made to check the model: it would spend the reader's credit. */
  const speechVoices =
    speech && speech.voices.length === 0 ? await listSpeechVoices(baseUrl, sent, doFetch) : (speech?.voices ?? [])
  if (!speechVoices) {
    await taken.settle({ outcome: 'voices' }, 'ai_endpoint.rejected')
    return 'error=endpoint-voices'
  }
  await db.begin(async (tx) => {
    await saveEndpoint(tx, userId, { baseUrl, model, contextTokens, speechModel: speech?.model ?? null, speechVoices })
    if (key) await saveKey(tx, userId, 'compatible', key)
    else if (!keeps) await deleteKey(tx, userId, 'compatible')
  })
  return check.result === 'listed' ? 'status=endpoint-saved' : 'status=endpoint-unlisted'
}

/** Removes the reader's endpoint, its key, and the choice of it as their model. */
async function deleteEndpointForm(db: Pool, userId: number, ip: string | null): Promise<string> {
  const current = await getEndpoint(db, userId)
  const detail = current ? { host: new URL(current.baseUrl).host } : {}
  const taken = await take(db, userId, 'api-key', { ip, as: 'ai_endpoint.deleted', detail })
  if (!taken.ok) return 'error=limit'
  if (!(await deleteEndpoint(db, userId))) await taken.settle({ deleted: false })
  return 'status=endpoint-removed'
}

/** What the Readwise section says after Send now: what was sent, or why nothing could be. */
function sendNowQuery({ outcome, sent }: PushResult): string {
  switch (outcome) {
    case 'sent':
      return sent > 0 ? 'status=readwise-sent' : 'status=readwise-nothing'
    case 'running':
      return 'status=readwise-running'
    case 'busy':
    case 'waiting':
    case 'unavailable':
      return 'error=readwise-busy'
    case 'key_rejected':
    case 'paused':
      return 'error=readwise-refused'
    case 'no_key':
      return 'error=invalid'
  }
}

interface ProviderKeyForm {
  userId: number
  ip: string | null
  provider: Exclude<Provider, 'compatible'>
  intent: 'save' | 'delete'
  form: FormData
  options: ApiKeysOptions
}

/** Saves or deletes an API key for a hosted provider, returning the query the API keys page shows. */
async function handleProviderKeyForm(
  db: Pool,
  { userId, ip, provider, intent, form, options }: ProviderKeyForm,
): Promise<string> {
  const rules = KEY_RULES[provider]
  const key = formField(form, 'key').trim()
  const shape = intent === 'save' ? rules.shape(key) : null
  if (shape) return `error=${shape}`
  const as = intent === 'save' ? 'api_key.saved' : 'api_key.deleted'
  const taken = await take(db, userId, 'api-key', { ip, as, detail: { provider } })
  if (!taken.ok) return 'error=limit'

  if (intent === 'delete') {
    if (!(await deleteKey(db, userId, provider))) await taken.settle({ deleted: false })
    if (provider === 'readwise') await readwiseTokenDeleted(db, userId)
    return 'status=deleted'
  }
  const check = await rules.check(key, options)
  if (check.result === 'unavailable')
    logError('api key check', `${provider} check failed with status ${check.status ?? 'none'}`)
  if (check.result !== 'valid') {
    await taken.settle({ outcome: check.result }, 'api_key.rejected')
    return `error=${check.result}`
  }
  await saveKey(db, userId, provider, key)
  if (provider === 'readwise') {
    await readwiseTokenSaved(db, userId)
    scheduleReadwisePush(userId)
  }
  return 'status=saved'
}

export function handleApiKeys(request: Request, options: ApiKeysOptions = {}): Promise<Response> {
  const page = '/account/api-keys'
  const back = (provider: string, query: string) => seeOther(`${page}?${query}&provider=${provider}#${provider}`)
  const failed = (form: FormData) => {
    const intent = formField(form, 'intent')
    if (intent === 'model') return seeOther(`${page}?error=failed#model`)
    if (intent === 'speech-model') return speechModelBack('error=failed')
    return back(formField(form, 'provider'), 'error=failed')
  }
  return signedInForm(request, { log: 'api keys', next: page, failed }, async ({ session, db, form }) => {
    const intent = formField(form, 'intent')
    const ip = requestIp(request)
    if (intent === 'model') return saveModel(db, session.userId, ip, formField(form, 'model'))
    if (intent === 'speech-model') return saveSpeechModel(db, session.userId, ip, formField(form, 'model'))
    const provider = formField(form, 'provider')
    if (!isOneOf(provider, PROVIDERS)) return seeOther(`${page}?error=invalid`)
    if (intent === 'readwise-send' && provider === 'readwise')
      return back(provider, sendNowQuery(await pushPending(db, session.userId, { fetch: options.fetch })))
    if (intent !== 'save' && intent !== 'delete') return back(provider, 'error=invalid')
    if (provider === 'compatible')
      return back(
        provider,
        intent === 'save'
          ? await saveEndpointForm(db, session.userId, ip, form)
          : await deleteEndpointForm(db, session.userId, ip),
      )
    return back(
      provider,
      await handleProviderKeyForm(db, { userId: session.userId, ip, provider, intent, form, options }),
    )
  })
}
