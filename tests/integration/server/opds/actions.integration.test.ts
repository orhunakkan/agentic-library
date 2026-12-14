import { createHash } from 'node:crypto'
import { afterAll, describe, expect } from 'vitest'
import { handleAccount } from '~/server/account-actions'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { recordAttempt } from '~/server/login-attempts'
import { handleOpdsKeyCreate } from '~/server/opds/actions'
import { handleOpdsRoot } from '~/server/opds/feeds'
import { createOpdsKey, listOpdsKeys, MAX_OPDS_KEYS } from '~/server/opds/keys'
import { hashPassword } from '~/server/passwords'
import { USERNAME_LIMIT } from '~/server/rate-limit'
import { hashToken, newOpdsKey, newSessionToken } from '~/server/security'
import { createSession, markReauthenticated } from '~/server/sessions'
import { createUser } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'

const origin = getConfig().appOrigin
const cookieName = sessionCookieName()
const PASSWORD = 'a long enough passphrase for tests'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }

afterAll(async () => {
  await closeDb()
})

async function signedIn(username = 'ann', { password = true }: { password?: boolean } = {}) {
  const user = await createUser(getDb(), username, password ? await hashPassword(PASSWORD, CHEAP) : null, 'member')
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}`, tokenHash: hashToken(token) }
}

function create(body: unknown, cookie: string, from: string | null = origin): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', cookie }
  if (from !== null) headers.origin = from
  return handleOpdsKeyCreate(
    new Request(`${origin}/account/opds-keys/new`, { method: 'POST', headers, body: JSON.stringify(body) }),
  )
}

const events = async (event: string) =>
  (
    await raw<{ detail: Record<string, unknown> }[]>`select detail from audit_events where event = ${event} order by id`
  ).map((r) => r.detail)

const keyCount = async () => (await raw`select 1 from opds_keys`).count

describe('making an e-reader key on the account page', () => {
  it('answers 201 with the key once, stores its hash, and the key opens the catalogue', async () => {
    const { user, cookie } = await signedIn()
    const response = await create({ name: 'Kobo Libra', password: PASSWORD }, cookie)
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = (await response.json()) as Record<string, string>
    expect(Object.keys(body)).toEqual(['key', 'id', 'name'])
    expect(body.key).toMatch(/^folio_ek_[A-Za-z0-9_-]{43}$/)
    expect(body.name).toBe('Kobo Libra')
    const [row] = await raw<{ key_hash: Buffer; sync_hash: Buffer; user_id: string }[]>`
      select key_hash, sync_hash, user_id from opds_keys`
    expect(row?.key_hash.equals(hashToken(body.key ?? ''))).toBe(true)
    const keyMd5 = createHash('md5')
      .update(body.key ?? '')
      .digest('hex')
    expect(row?.sync_hash.equals(hashToken(keyMd5))).toBe(true)
    expect(Number(row?.user_id)).toBe(user.id)
    const catalogue = await handleOpdsRoot(
      new Request(`${origin}/opds`, {
        headers: { authorization: `Basic ${Buffer.from(`ann:${body.key}`).toString('base64')}` },
      }),
    )
    expect(catalogue.status).toBe(200)
    expect(await events('opds_key.created')).toEqual([{ id: body.id, name: 'Kobo Libra' }])
    const all = JSON.stringify(await raw`select * from audit_events`)
    expect(all).not.toContain(body.key)
    expect(all).not.toContain(PASSWORD)
  })

  it('names a key “E-reader” when no name is given, and trims the name', async () => {
    const { cookie } = await signedIn()
    expect(await (await create({ password: PASSWORD }, cookie)).json()).toMatchObject({ name: 'E-reader' })
    expect(await (await create({ name: '  Boox  ', password: PASSWORD }, cookie)).json()).toMatchObject({
      name: 'Boox',
    })
  })

  it('refuses a wrong password with 401 invalid_credentials, making nothing', async () => {
    const { cookie } = await signedIn()
    const response = await create({ password: 'the wrong password entirely' }, cookie)
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'invalid_credentials' })
    expect(await keyCount()).toBe(0)
  })

  it('answers 429 limited while the username is locked, even with the right password', async () => {
    const { cookie } = await signedIn()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await recordAttempt(getDb(), { username: 'ann', ip: null, succeeded: false })
    const response = await create({ password: PASSWORD }, cookie)
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'limited' })
    expect(await events('login.locked')).toEqual([{ username: 'ann', reason: 'username locked', via: 'opds key' }])
    expect(await keyCount()).toBe(0)
  })

  it('stops at 5 keys with 409 quota and the max', async () => {
    const { cookie } = await signedIn()
    for (let i = 0; i < MAX_OPDS_KEYS; i++)
      expect((await create({ name: `Key ${i}`, password: PASSWORD }, cookie)).status).toBe(201)
    const response = await create({ password: PASSWORD }, cookie)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'quota', max: 5 })
    expect(await keyCount()).toBe(MAX_OPDS_KEYS)
  })

  it('refuses a bad body with 400 invalid', async () => {
    const { cookie } = await signedIn()
    for (const body of [
      {},
      { password: PASSWORD, name: '' },
      { password: PASSWORD, name: '   ' },
      { password: PASSWORD, name: 'x'.repeat(61) },
      { password: PASSWORD, name: 'bad\u0007name' },
      { password: PASSWORD, name: 7 },
      { password: PASSWORD, extra: true },
    ]) {
      const response = await create(body, cookie)
      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(await response.json()).toEqual({ error: 'invalid' })
    }
    expect(await keyCount()).toBe(0)
  })

  it('refuses another origin, or none, with 403, and a signed-out reader with 401', async () => {
    const { cookie } = await signedIn()
    expect((await create({ password: PASSWORD }, cookie, 'https://evil.example')).status).toBe(403)
    expect((await create({ password: PASSWORD }, cookie, null)).status).toBe(403)
    const signedOut = await create({ password: PASSWORD }, `${cookieName}=${newSessionToken()}`)
    expect(signedOut.status).toBe(401)
    expect(await keyCount()).toBe(0)
  })

  it('lets an account with no password make a key once it has confirmed at single sign-on', async () => {
    const { cookie, tokenHash } = await signedIn('sso', { password: false })
    expect((await create({ password: '' }, cookie)).status).toBe(401)
    await markReauthenticated(getDb(), tokenHash)
    expect((await create({ password: '' }, cookie)).status).toBe(201)
    expect((await create({ password: '' }, cookie)).status).toBe(401)
  })
})

describe('revoking an e-reader key on the account page', () => {
  function revoke(cookie: string, key: string) {
    return handleAccount(
      new Request(`${origin}/account`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin, cookie },
        body: new URLSearchParams({ intent: 'opds-key-revoke', key }),
      }),
    )
  }

  it('deletes the reader’s own key, records it, and comes back to the section', async () => {
    const { user, cookie } = await signedIn()
    const made = await createOpdsKey(getDb(), { userId: user.id, keyHash: hashToken(newOpdsKey()), name: 'Kobo' })
    if (made === 'quota') throw new Error('quota')
    const response = await revoke(cookie, made.id)
    expect([response.status, response.headers.get('location')]).toEqual([
      303,
      '/account?status=opds-key-revoked#e-readers',
    ])
    expect(await listOpdsKeys(getDb(), user.id)).toEqual([])
    expect(await events('opds_key.revoked')).toEqual([{ id: made.id, name: 'Kobo', via: 'account page' }])
  })

  it('leaves another reader’s key and a bad id alone, recording nothing', async () => {
    const { cookie } = await signedIn()
    const bob = await signedIn('bob')
    const bobs = await createOpdsKey(getDb(), { userId: bob.user.id, keyHash: hashToken(newOpdsKey()), name: 'Bob' })
    if (bobs === 'quota') throw new Error('quota')
    for (const key of [bobs.id, 'not-an-id'])
      expect((await revoke(cookie, key)).headers.get('location')).toBe('/account?status=opds-key-revoked#e-readers')
    expect(await listOpdsKeys(getDb(), bob.user.id)).toHaveLength(1)
    expect(await events('opds_key.revoked')).toEqual([])
  })
})
