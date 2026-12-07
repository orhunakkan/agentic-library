import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect } from 'vitest'
import { handleApiKeys } from '~/server/account-actions'
import { deleteEndpoint, getEndpoint, saveEndpoint } from '~/server/ai-endpoint/store'
import { canUse, getKeyStatuses, saveKey, withApiKey } from '~/server/api-keys'
import { type Config, getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { API_KEY_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { getAiModel, setAiModel } from '~/server/users'
import { type CompatibleStub, STUB_ENDPOINT_KEY, startCompatibleStub } from '../../../stubs/compatible-stub'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig() as { -readonly [K in keyof Config]: Config[K] }
const origin = config.appOrigin
const cookieName = config.cookieSecure ? '__Host-session' : 'session'

let stub: CompatibleStub
beforeAll(async () => {
  stub = await startCompatibleStub()
})
afterAll(async () => {
  await stub.close()
  await closeDb()
})
beforeEach(() => {
  config.aiEndpointPrivate = true
  stub.seen.length = 0
})
afterEach(() => {
  config.aiEndpointPrivate = false
})

const host = () => new URL(stub.base).host

async function signedIn() {
  const user = await testUser(db(), 'local', PASSWORD_HASH)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const post = (cookie: string, body: Record<string, string>) =>
  handleApiKeys(
    new Request(`${origin}/account/api-keys`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded', cookie },
      body: new URLSearchParams(body),
    }),
  )

type FormFields = 'base_url' | 'model' | 'key' | 'context' | 'speech_model' | 'speech_voices'
const saveForm = (cookie: string, fields: Partial<Record<FormFields, string>> = {}) =>
  post(cookie, {
    intent: 'save',
    provider: 'compatible',
    base_url: stub.base,
    model: 'stub-llama',
    key: '',
    context: '',
    ...fields,
  })

const at = (query: string, anchor = 'compatible') => `/account/api-keys?${query}#${anchor}`
const back = (query: string) => at(`${query}&provider=compatible`)

const endpointEvents = (userId: number) =>
  raw<{ event: string; detail: unknown }[]>`
    select event, detail from audit_events where user_id = ${userId} and event like 'ai_endpoint.%' order by id`

describe('saving an endpoint', () => {
  it('checks a keyless endpoint’s model list without a key, and saves it with the default context size', async () => {
    const { user, cookie } = await signedIn()
    const saved = await saveForm(cookie, { base_url: `  ${stub.base}/ ` })
    expect(saved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(await getEndpoint(db(), user.id)).toEqual({
      baseUrl: stub.base,
      model: 'stub-llama',
      contextTokens: 32000,
      speechModel: null,
      speechVoices: [],
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    })
    expect(stub.seen).toEqual([{ method: 'GET', path: '/v1/models', authorization: null, body: null }])
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect(await endpointEvents(user.id)).toEqual([{ event: 'ai_endpoint.saved', detail: { host: host() } }])
  })

  it('sends a key as a bearer token, and seals it under the endpoint', async () => {
    const { user, cookie } = await signedIn()
    const saved = await saveForm(cookie, { base_url: stub.keyed, key: ` ${STUB_ENDPOINT_KEY} `, context: '128000' })
    expect(saved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(stub.seen[0]?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
    expect((await getEndpoint(db(), user.id))?.contextTokens).toBe(128000)
    expect(await getKeyStatuses(db(), user.id)).toMatchObject([{ provider: 'compatible', last4: '0042' }])
    expect(await withApiKey(user.id, 'compatible', async (key) => key, db())).toBe(STUB_ENDPOINT_KEY)
  })

  it('saves a model the list leaves out, with a note', async () => {
    const { user, cookie } = await signedIn()
    const saved = await saveForm(cookie, { model: 'unlisted-model' })
    expect(saved.headers.get('location')).toBe(back('status=endpoint-unlisted'))
    expect((await getEndpoint(db(), user.id))?.model).toBe('unlisted-model')
  })

  it('keeps the saved key when the form leaves it empty, and checks the endpoint with it', async () => {
    const { user, cookie } = await signedIn()
    await saveForm(cookie, { base_url: stub.keyed, key: STUB_ENDPOINT_KEY })
    const resaved = await saveForm(cookie, { base_url: stub.keyed, model: 'stub-qwen', context: '8000' })
    expect(resaved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(stub.seen.at(-1)?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
    expect(await getEndpoint(db(), user.id)).toMatchObject({ model: 'stub-qwen', contextTokens: 8000 })
    expect(await getKeyStatuses(db(), user.id)).toMatchObject([{ provider: 'compatible', last4: '0042' }])
  })

  it('removes the saved key when asked to', async () => {
    const { user, cookie } = await signedIn()
    await saveForm(cookie, { base_url: stub.keyed, key: STUB_ENDPOINT_KEY })
    const resaved = await post(cookie, {
      intent: 'save',
      provider: 'compatible',
      base_url: stub.base,
      model: 'stub-llama',
      key: '',
      context: '',
      remove_key: 'on',
    })
    expect(resaved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(stub.seen.at(-1)?.authorization).toBeNull()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
  })

  it('never sends a saved key to another origin: an empty key field there drops it', async () => {
    const { user, cookie } = await signedIn()
    await saveForm(cookie, { base_url: stub.keyed, key: STUB_ENDPOINT_KEY })
    const elsewhere = await startCompatibleStub()
    try {
      const moved = await saveForm(cookie, { base_url: elsewhere.base })
      expect(moved.headers.get('location')).toBe(back('status=endpoint-saved'))
      expect(elsewhere.seen.map((r) => r.authorization)).toEqual([null])
      expect(await getKeyStatuses(db(), user.id)).toEqual([])
    } finally {
      await elsewhere.close()
    }
  })

  it('refuses a key the endpoint rejects, and saves nothing', async () => {
    const { user, cookie } = await signedIn()
    const refused = await saveForm(cookie, { base_url: stub.keyed, key: 'sk-wrong' })
    expect(refused.headers.get('location')).toBe(back('error=rejected'))
    expect(await getEndpoint(db(), user.id)).toBeNull()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect(await endpointEvents(user.id)).toEqual([
      { event: 'ai_endpoint.rejected', detail: { host: host(), outcome: 'rejected' } },
    ])
  })

  it('says an endpoint that fails, or that nothing answers at, is unreachable', async () => {
    const { user, cookie } = await signedIn()
    expect((await saveForm(cookie, { base_url: stub.broken })).headers.get('location')).toBe(back('error=unreachable'))
    const closed = createServer()
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((done) => closed.close(() => done()))
    const nobody = await saveForm(cookie, { base_url: `http://127.0.0.1:${port}/v1` })
    expect(nobody.headers.get('location')).toBe(back('error=unreachable'))
    expect(await getEndpoint(db(), user.id)).toBeNull()
  })

  it('refuses an endpoint that redirects', async () => {
    const { user, cookie } = await signedIn()
    const refused = await saveForm(cookie, { base_url: stub.redirecting })
    expect(refused.headers.get('location')).toBe(back('error=endpoint-redirect'))
    expect(await getEndpoint(db(), user.id)).toBeNull()
  })

  it('refuses plain http and private, loopback and metadata addresses when the setting is off', async () => {
    config.aiEndpointPrivate = false
    const { user, cookie } = await signedIn()
    const port = new URL(stub.base).port
    const cases = [
      [stub.base, 'endpoint-scheme'],
      [`https://127.0.0.1:${port}/v1`, 'endpoint-address'],
      [`https://[::ffff:7f00:1]:${port}/v1`, 'endpoint-address'],
      [`https://localhost:${port}/v1`, 'endpoint-own-host'],
      ['https://169.254.169.254/v1', 'endpoint-address'],
    ]
    for (const [url, error] of cases)
      expect((await saveForm(cookie, { base_url: url as string })).headers.get('location'), url).toBe(
        back(`error=${error}`),
      )
    expect(stub.seen).toEqual([])
    expect(await getEndpoint(db(), user.id)).toBeNull()
  })

  it('refuses metadata addresses even when private ones are allowed', async () => {
    const { cookie } = await signedIn()
    const refused = await saveForm(cookie, { base_url: 'http://169.254.169.254/latest' })
    expect(refused.headers.get('location')).toBe(back('error=endpoint-address'))
  })

  it('refuses Folio’s own origin', async () => {
    const { cookie } = await signedIn()
    const refused = await saveForm(cookie, { base_url: `${origin}/v1` })
    expect(refused.headers.get('location')).toBe(back('error=endpoint-own-host'))
  })

  it('refuses a malformed URL, model, context size or key before calling anything', async () => {
    const { cookie } = await signedIn()
    const cases: [Partial<Record<'base_url' | 'model' | 'key' | 'context', string>>, string][] = [
      [{ base_url: 'not a url' }, 'endpoint-url'],
      [{ base_url: `${stub.base}?key=1` }, 'endpoint-url'],
      [{ model: '   ' }, 'endpoint-model'],
      [{ model: 'm'.repeat(201) }, 'endpoint-model'],
      [{ model: 'bad\u0007model' }, 'endpoint-model'],
      [{ context: '3999' }, 'endpoint-context'],
      [{ context: '2000001' }, 'endpoint-context'],
      [{ context: '32k' }, 'endpoint-context'],
      [{ key: 'two words' }, 'shape'],
      [{ key: 'k'.repeat(301) }, 'shape'],
    ]
    for (const [fields, error] of cases)
      expect((await saveForm(cookie, fields)).headers.get('location'), JSON.stringify(fields)).toBe(
        back(`error=${error}`),
      )
    expect(stub.seen).toEqual([])
  })

  it('counts against the key-change limit', async () => {
    const { user, cookie } = await signedIn()
    await spend(db(), user.id, 'api-key', API_KEY_LIMIT.max)
    expect((await saveForm(cookie)).headers.get('location')).toBe(back('error=limit'))
    expect(stub.seen).toEqual([])
  })
})

describe('saving an endpoint for read aloud', () => {
  const speech = (userId: number) =>
    getEndpoint(db(), userId).then((e) => e && { speechModel: e.speechModel, speechVoices: e.speechVoices })

  it('saves its speech model and voices, trimmed and once each, without asking it to speak', async () => {
    const { user, cookie } = await signedIn()
    const saved = await saveForm(cookie, {
      speech_model: ' kokoro ',
      speech_voices: ' af_heart , af_bella(2)+af_sky(1),, af_heart ',
    })
    expect(saved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(await speech(user.id)).toEqual({
      speechModel: 'kokoro',
      speechVoices: ['af_heart', 'af_bella(2)+af_sky(1)'],
    })
    expect(stub.seen.map((r) => r.path)).toEqual(['/v1/models'])
  })

  it('fills the voices from a Kokoro-FastAPI server’s list when the field is empty, with the key', async () => {
    const { user, cookie } = await signedIn()
    const saved = await saveForm(cookie, { base_url: stub.keyed, key: STUB_ENDPOINT_KEY, speech_model: 'kokoro' })
    expect(saved.headers.get('location')).toBe(back('status=endpoint-saved'))
    expect(await speech(user.id)).toEqual({ speechModel: 'kokoro', speechVoices: ['af_heart', 'am_michael'] })
    expect(stub.seen.map((r) => [r.method, r.path, r.authorization])).toEqual([
      ['GET', '/keyed/v1/models', `Bearer ${STUB_ENDPOINT_KEY}`],
      ['GET', '/keyed/v1/audio/voices', `Bearer ${STUB_ENDPOINT_KEY}`],
    ])
  })

  it('refuses a speech model with no voices when the server lists none, saving nothing', async () => {
    const { user, cookie } = await signedIn()
    const refused = await saveForm(cookie, { base_url: stub.silent, speech_model: 'tts-1' })
    expect(refused.headers.get('location')).toBe(back('error=endpoint-voices'))
    expect(await getEndpoint(db(), user.id)).toBeNull()
    expect(await endpointEvents(user.id)).toEqual([
      { event: 'ai_endpoint.rejected', detail: { host: new URL(stub.silent).host, outcome: 'voices' } },
    ])
  })

  it('refuses a voice name, a speech model or voices it can’t take before calling anything', async () => {
    const { cookie } = await signedIn()
    const fifty = Array.from({ length: 51 }, (_, i) => `v${i}`).join(',')
    const cases: [Partial<Record<FormFields, string>>, string][] = [
      [{ speech_model: 'kokoro', speech_voices: 'af heart' }, 'endpoint-voice'],
      [{ speech_model: 'kokoro', speech_voices: 'af_heart, ../voices' }, 'endpoint-voice'],
      [{ speech_model: 'kokoro', speech_voices: 'x'.repeat(101) }, 'endpoint-voice'],
      [{ speech_model: 'kokoro', speech_voices: fifty }, 'endpoint-voice'],
      [{ speech_model: 'k'.repeat(201) }, 'endpoint-speech-model'],
      [{ speech_model: 'bad\u0007model' }, 'endpoint-speech-model'],
      [{ speech_voices: 'af_heart' }, 'endpoint-speech-model'],
    ]
    for (const [fields, error] of cases)
      expect((await saveForm(cookie, fields)).headers.get('location'), JSON.stringify(fields)).toBe(
        back(`error=${error}`),
      )
    expect(stub.seen).toEqual([])
  })

  it('drops the speech settings when saved again without them', async () => {
    const { user, cookie } = await signedIn()
    await saveForm(cookie, { speech_model: 'kokoro', speech_voices: 'af_heart' })
    expect(await speech(user.id)).toEqual({ speechModel: 'kokoro', speechVoices: ['af_heart'] })
    await saveForm(cookie)
    expect(await speech(user.id)).toEqual({ speechModel: null, speechVoices: [] })
  })
})

describe('choosing and removing the endpoint', () => {
  const chooseModel = (cookie: string, model: string) => post(cookie, { intent: 'model', model })

  it('can be chosen as the model once it is saved', async () => {
    const { user, cookie } = await signedIn()
    expect((await chooseModel(cookie, 'compatible')).headers.get('location')).toBe(
      '/account/api-keys?error=invalid#model',
    )
    await saveForm(cookie)
    expect((await chooseModel(cookie, 'compatible')).headers.get('location')).toBe(
      '/account/api-keys?status=model-saved#model',
    )
    expect(await getAiModel(db(), user.id)).toBe('compatible')
  })

  it('removes the endpoint, its key and the choice of it, with an event naming the host', async () => {
    const { user, cookie } = await signedIn()
    await saveForm(cookie, { base_url: stub.keyed, key: STUB_ENDPOINT_KEY })
    await chooseModel(cookie, 'compatible')
    const removed = await post(cookie, { intent: 'delete', provider: 'compatible' })
    expect(removed.headers.get('location')).toBe(back('status=endpoint-removed'))
    expect(await getEndpoint(db(), user.id)).toBeNull()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect(await getAiModel(db(), user.id)).toBe('claude-opus-5-5')
    const [row] = await raw<{ ai_model: string | null }[]>`select ai_model from users where id = ${user.id}`
    expect(row?.ai_model).toBeNull()
    expect((await endpointEvents(user.id)).at(-1)).toEqual({ event: 'ai_endpoint.deleted', detail: { host: host() } })
  })

  it('leaves another model chosen when the endpoint goes', async () => {
    const { user } = await signedIn()
    await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 32000 })
    await setAiModel(db(), user.id, 'gpt-6-luna')
    expect(await deleteEndpoint(db(), user.id)).toEqual({ baseUrl: stub.base })
    expect(await getAiModel(db(), user.id)).toBe('gpt-6-luna')
    expect(await deleteEndpoint(db(), user.id)).toBeNull()
  })

  it('says it was removed when there was none, without counting it as a change', async () => {
    const { user, cookie } = await signedIn()
    const removed = await post(cookie, { intent: 'delete', provider: 'compatible' })
    expect(removed.headers.get('location')).toBe(back('status=endpoint-removed'))
    expect(await endpointEvents(user.id)).toEqual([{ event: 'ai_endpoint.deleted', detail: { deleted: false } }])
  })
})

describe('canUse', () => {
  it('needs a saved endpoint for the endpoint, key or none, and a key for the others', async () => {
    const { user } = await signedIn()
    expect(await canUse(db(), user.id, 'compatible')).toBe(false)
    await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 32000 })
    expect(await canUse(db(), user.id, 'compatible')).toBe(true)
    expect(await canUse(db(), user.id, 'anthropic')).toBe(false)
    await saveKey(db(), user.id, 'anthropic', 'sk-ant-api03-a-test-key-that-is-long-enough-0001')
    expect(await canUse(db(), user.id, 'anthropic')).toBe(true)
  })
})
