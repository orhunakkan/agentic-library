import { afterAll, describe, expect } from 'vitest'
import { handleTokenCreateSignedIn } from '~/server/access-tokens/actions'
import { MAX_ACCESS_TOKENS } from '~/server/access-tokens/store'
import { handleMe } from '~/server/auth'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { recordAttempt } from '~/server/login-attempts'
import { hashPassword } from '~/server/passwords'
import { USERNAME_LIMIT } from '~/server/rate-limit'
import { hashToken, newAccessToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { createUser } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'
import { viaProxy } from '../../../support/server/requests'

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PASSWORD = 'a long enough passphrase for tests'
const IP = '198.51.100.21'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }

afterAll(async () => {
  await closeDb()
})

async function signedIn(username = 'ann') {
  const user = await createUser(getDb(), username, await hashPassword(PASSWORD, CHEAP), 'member')
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: IP, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

interface Options {
  cookie?: string
  from?: string | null
  bearer?: string
  userAgent?: string | null
}

function create(
  body: unknown,
  { cookie, from = origin, bearer, userAgent = 'account-tokens.integration.test' }: Options = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-real-ip': IP }
  if (userAgent !== null) headers['user-agent'] = userAgent
  if (from !== null) headers.origin = from
  if (cookie) headers.cookie = cookie
  if (bearer) headers.authorization = `Bearer ${bearer}`
  return handleTokenCreateSignedIn(
    viaProxy(new Request(`${origin}/account/tokens/new`, { method: 'POST', headers, body: JSON.stringify(body) })),
  )
}

const tokenCount = async () => (await raw`select 1 from access_tokens`).count
const events = async (event: string) =>
  (
    await raw<{ detail: Record<string, unknown> }[]>`select detail from audit_events where event = ${event} order by id`
  ).map((r) => r.detail)

describe('making a token on the account page', () => {
  it('answers 201 with the token once, stores its hash with the scope, and the token works', async () => {
    const { user, cookie } = await signedIn()
    const response = await create({ name: 'Agent', expiresInDays: 7, scope: 'write', password: PASSWORD }, { cookie })
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = (await response.json()) as Record<string, string>
    expect(Object.keys(body)).toEqual(['token', 'tokenType', 'id', 'name', 'scope', 'expiresAt'])
    expect(body).toMatchObject({ tokenType: 'Bearer', name: 'Agent', scope: 'write' })
    expect(body.token).toMatch(/^folio_at_[A-Za-z0-9_-]{43}$/)
    const days = (Date.parse(body.expiresAt ?? '') - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(6.9)
    expect(days).toBeLessThanOrEqual(7)

    const [row] = await raw<{ token_hash: Buffer; user_id: string; scope: string }[]>`
      select token_hash, user_id, scope from access_tokens`
    expect(row?.token_hash.equals(hashToken(body.token ?? ''))).toBe(true)
    expect(Number(row?.user_id)).toBe(user.id)
    expect(row?.scope).toBe('write')

    const me = await handleMe(new Request(`${origin}/api/me`, { headers: { authorization: `Bearer ${body.token}` } }))
    expect(await me.json()).toEqual({ username: 'ann', role: 'member', via: 'token' })
    expect(await events('token.created')).toEqual([
      { id: body.id, name: 'Agent', expiresAt: body.expiresAt, scope: 'write', via: 'account page' },
    ])
    const all = JSON.stringify(await raw`select * from audit_events`)
    expect(all).not.toContain(body.token)
    expect(all).not.toContain(PASSWORD)
  })

  it('makes a read-only, 30-day token by default, without a user agent', async () => {
    const { cookie } = await signedIn()
    const response = await create({ password: PASSWORD }, { cookie, userAgent: null })
    const body = (await response.json()) as Record<string, string>
    expect((await raw`select user_agent from access_tokens`)[0]?.user_agent).toBe('')
    expect(body).toMatchObject({ name: 'Access token', scope: 'read' })
    const days = (Date.parse(body.expiresAt ?? '') - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
  })

  it('refuses a wrong password with 401 invalid_credentials, making nothing', async () => {
    const { cookie } = await signedIn()
    const response = await create({ password: 'the wrong password entirely' }, { cookie })
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'invalid_credentials' })
    expect(await tokenCount()).toBe(0)
    expect(await events('token.created')).toEqual([])
  })

  it('answers 429 limited while the username is locked, even with the right password', async () => {
    const { cookie } = await signedIn()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await recordAttempt(getDb(), { username: 'ann', ip: '203.0.113.1', succeeded: false })
    const response = await create({ password: PASSWORD }, { cookie })
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'limited' })
    expect(await tokenCount()).toBe(0)
    expect(await events('login.locked')).toEqual([{ username: 'ann', reason: 'username locked', via: 'token' }])
  })

  it('refuses a bad body with 400 invalid', async () => {
    const { cookie } = await signedIn()
    for (const body of [{}, { password: PASSWORD, scope: 'admin' }, { password: PASSWORD, username: 'ann' }]) {
      const response = await create(body, { cookie })
      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(await response.json()).toEqual({ error: 'invalid' })
    }
    expect(await tokenCount()).toBe(0)
  })

  it('refuses a bearer token, so a token can’t make tokens', async () => {
    const { user } = await signedIn()
    const token = newAccessToken()
    await raw`
      insert into access_tokens (user_id, token_hash, name, expires_at, scope)
      values (${user.id}, ${hashToken(token)}, 'writer', now() + interval '1 day', 'write')`
    expect((await create({ password: PASSWORD }, { bearer: token, from: null })).status).toBe(403)
    const sameOrigin = await create({ password: PASSWORD }, { bearer: token })
    expect(sameOrigin.status).toBe(401)
    expect(await sameOrigin.json()).toEqual({ error: 'signed_out' })
    expect(await tokenCount()).toBe(1)
  })

  it('refuses another origin, or none, with 403', async () => {
    const { cookie } = await signedIn()
    expect((await create({ password: PASSWORD }, { cookie, from: 'https://evil.example' })).status).toBe(403)
    expect((await create({ password: PASSWORD }, { cookie, from: null })).status).toBe(403)
    expect(await tokenCount()).toBe(0)
  })

  it('stops at 10 live tokens with 409 quota and the max', async () => {
    const { cookie } = await signedIn()
    for (let i = 0; i < MAX_ACCESS_TOKENS; i++)
      expect((await create({ name: `t${i}`, password: PASSWORD }, { cookie })).status).toBe(201)
    const response = await create({ password: PASSWORD }, { cookie })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'quota', max: MAX_ACCESS_TOKENS })
    expect(await tokenCount()).toBe(MAX_ACCESS_TOKENS)
  })
})
