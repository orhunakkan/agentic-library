import { execFileSync } from 'node:child_process'
import { afterAll, afterEach, beforeEach, describe, expect, vi } from 'vitest'

/** Pushing to Readwise later is the schedule's own test's; here, only that saving a token asks for one. */
vi.mock('~/server/readwise/schedule', () => ({ scheduleReadwisePush: vi.fn(), catchUpReadwise: vi.fn() }))

import { handleAccount, handleApiKeys } from '~/server/account-actions'
import { deleteKey, getKeyStatuses, rotateKeys, saveKey, withApiKey } from '~/server/api-keys'
import { recordEvent } from '~/server/audit'
import { sessionCookieName } from '~/server/auth'
import { getConfig, type Kek, kekId } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  beginAttempt,
  clearFailures,
  discardAttempt,
  ipBlockedUntil,
  markSucceeded,
  recordAttempt,
  signInLockedUntil,
  sweepAttempts,
  usernameLockedUntil,
} from '~/server/login-attempts'
import { findAppToken } from '~/server/oauth/store'
import { identitiesOf, linkIdentity } from '~/server/oidc/store'
import { hashPassword } from '~/server/passwords'
import { API_KEY_LIMIT } from '~/server/rate-limit'
import { scheduleReadwisePush } from '~/server/readwise/schedule'
import { hashToken, newSessionToken } from '~/server/security'
import {
  createSession,
  deleteSession,
  deleteUserSessions,
  findSession,
  listSessions,
  sweepSessions,
} from '~/server/sessions'
import { twoStepState } from '~/server/totp/store'
import {
  findUserByUsername,
  getAiModel,
  getSpeechModel,
  listUsers,
  setAiModel,
  setDisabled,
  setPasswordHash,
} from '~/server/users'
import { anthropicStub } from '../../stubs/anthropic-stub'
import { elevenLabsKey, elevenLabsStub, STUB_ELEVENLABS_KEYS } from '../../stubs/elevenlabs-stub'
import { geminiKey, geminiStub, STUB_GEMINI_KEYS } from '../../stubs/gemini-stub'
import { openAiKey, openAiStub, STUB_OPENAI_KEYS } from '../../stubs/openai-stub'
import { readwiseKey, readwiseStub, STUB_READWISE_KEYS } from '../../stubs/readwise-stub'
import { databaseUrl } from '../../support/server/db'
import { it, raw } from '../../support/server/db-test'
import { connectedApp } from '../../support/server/oauth'
import { spend } from '../../support/server/quota'
import { viaProxy } from '../../support/server/requests'
import { turnOnTwoStep } from '../../support/server/two-step'
import { PASSWORD_HASH } from '../../support/server/user-rows'
import { sessionCookie, testUser } from '../../support/server/users'

const db = () => getDb()
const KEY = 'sk-ant-api03-a-test-key-that-is-long-enough-0001'
const origin = getConfig().appOrigin
const cookieName = sessionCookieName()

afterAll(async () => {
  await closeDb()
})

const newUser = (username = 'reader', role: 'admin' | 'member' = 'member') =>
  testUser(db(), username, PASSWORD_HASH, role)

async function newSession(userId: number) {
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId, ip: '203.0.113.9', userAgent: 'x'.repeat(500) })
  return hashToken(token)
}

async function signedIn() {
  const user = await newUser()
  return { user, cookie: await sessionCookie(db(), user.id) }
}

describe('users', () => {
  it('lowercases usernames and enforces their shape in the database', async () => {
    const user = await newUser('Orhun', 'admin')
    expect(user.username).toBe('orhun')
    expect((await findUserByUsername(db(), 'ORHUN'))?.id).toBe(user.id)
    await expect(raw`insert into users (username, password_hash) values ('x', 'h')`).rejects.toThrow(/check/)
    await expect(raw`insert into users (username, password_hash) values ('Upper', 'h')`).rejects.toThrow(/check/)
    await expect(
      raw`insert into users (username, password_hash, role) values ('ok-name', 'h', 'root')`,
    ).rejects.toThrow(/check/)
    await expect(newUser('orhun')).rejects.toThrow(/unique/)
  })

  it('records password changes and disabling', async () => {
    const user = await newUser()
    await raw`update users set password_changed_at = now() - interval '1 day' where id = ${user.id}`
    await setPasswordHash(db(), user.id, 'rehash', false)
    const rehashed = await findUserByUsername(db(), 'reader')
    expect(rehashed?.passwordHash).toBe('rehash')
    expect(Date.now() - (rehashed?.passwordChangedAt.getTime() ?? 0)).toBeGreaterThan(20 * 60 * 60 * 1000)
    await setPasswordHash(db(), user.id, 'changed')
    expect(Date.now() - ((await findUserByUsername(db(), 'reader'))?.passwordChangedAt.getTime() ?? 0)).toBeLessThan(
      60_000,
    )
    await setDisabled(db(), user.id, true)
    expect((await findUserByUsername(db(), 'reader'))?.disabledAt).toBeInstanceOf(Date)
    await setDisabled(db(), user.id, false)
    expect((await findUserByUsername(db(), 'reader'))?.disabledAt).toBeNull()
  })

  it('lists users with their active sessions, whether a key is saved and their email status', async () => {
    const a = await newUser('alice', 'admin')
    await newUser('bob')
    const c = await newUser('cyril')
    await newSession(a.id)
    await saveKey(db(), a.id, 'anthropic', KEY)
    await raw`update users set email = 'alice@example.com', email_verified_at = now() where id = ${a.id}`
    await raw`update users set email = 'c@example.com', email_verified_at = now(), email_bounced_at = now()
      where id = ${c.id}`
    expect((await listUsers(db())).map((u) => [u.username, u.role, u.activeSessions, u.hasApiKey, u.email])).toEqual([
      ['alice', 'admin', 1, true, 'confirmed'],
      ['bob', 'member', 0, false, 'none'],
      ['cyril', 'member', 0, false, 'bounced'],
    ])
  })
})

describe('sessions', () => {
  it('finds a live session by token hash and truncates the user agent', async () => {
    const user = await newUser('reader', 'admin')
    const hash = await newSession(user.id)
    expect(await findSession(db(), hash)).toMatchObject({ userId: user.id, username: 'reader', role: 'admin' })
    const [row] = await raw<{ ua: string; days: number }[]>`
      select user_agent as ua, extract(day from expires_at - created_at)::int as days from sessions`
    expect(row?.ua).toHaveLength(300)
    expect(row?.days).toBe(30)
    expect(await findSession(db(), hashToken(newSessionToken()))).toBeNull()
  })

  it('ends sessions 30 days after creation, after 7 idle days, or when the user is disabled', async () => {
    const user = await newUser()
    const expired = await newSession(user.id)
    await raw`update sessions set expires_at = now() - interval '1 second' where token_hash = ${expired}`
    expect(await findSession(db(), expired)).toBeNull()

    const idle = await newSession(user.id)
    await raw`update sessions set last_seen_at = now() - interval '7 days 1 minute' where token_hash = ${idle}`
    expect(await findSession(db(), idle)).toBeNull()

    const live = await newSession(user.id)
    await setDisabled(db(), user.id, true)
    expect(await findSession(db(), live)).toBeNull()
    expect((await raw`select 1 from sessions`).count).toBe(0)
  })

  it('updates last_seen_at at most every 10 minutes', async () => {
    const user = await newUser()
    const hash = await newSession(user.id)
    const lastSeen = async () =>
      (await raw<{ t: Date }[]>`select last_seen_at as t from sessions where token_hash = ${hash}`)[0]?.t.getTime()
    await raw`update sessions set last_seen_at = now() - interval '5 minutes' where token_hash = ${hash}`
    const before = await lastSeen()
    await findSession(db(), hash)
    expect(await lastSeen()).toBe(before)
    await raw`update sessions set last_seen_at = now() - interval '11 minutes' where token_hash = ${hash}`
    await findSession(db(), hash)
    expect(Date.now() - ((await lastSeen()) ?? 0)).toBeLessThan(60_000)
  })

  it('signs out everywhere else, lists sessions and sweeps ended ones', async () => {
    const user = await newUser()
    const mine = await newSession(user.id)
    await newSession(user.id)
    const old = await newSession(user.id)
    await raw`update sessions set expires_at = now() - interval '1 second' where token_hash = ${old}`
    const listed = await listSessions(db(), user.id, mine)
    expect(listed.map((s) => s.current)).toEqual([true, false])
    expect(listed[0]?.ip).toBe('203.0.113.9')
    await sweepSessions(db())
    expect((await raw`select 1 from sessions`).count).toBe(2)
    expect(await deleteUserSessions(db(), user.id, mine)).toBe(1)
    expect(await findSession(db(), mine)).not.toBeNull()
    await deleteSession(db(), mine)
    expect(await findSession(db(), mine)).toBeNull()
  })

  it('ends every session of the user when none is kept, and no one else’s', async () => {
    const user = await newUser()
    const other = await newUser('other')
    await newSession(user.id)
    await newSession(user.id)
    const theirs = await newSession(other.id)
    expect(await deleteUserSessions(db(), user.id)).toBe(2)
    expect(await listSessions(db(), user.id, theirs)).toEqual([])
    expect(await findSession(db(), theirs)).not.toBeNull()
  })
})

describe('sign-in limits', () => {
  it('locks a username at one address after 5 failures from it in 15 minutes, ignoring failures before a success', async () => {
    for (let i = 0; i < 4; i++) await recordAttempt(db(), { username: 'Reader', ip: '198.51.100.1', succeeded: false })
    await recordAttempt(db(), { username: 'reader', ip: '198.51.100.2', succeeded: false })
    expect(await signInLockedUntil(db(), 'reader', '198.51.100.1')).toBeNull()
    await recordAttempt(db(), { username: 'reader', ip: '198.51.100.1', succeeded: false })
    const until = await signInLockedUntil(db(), 'reader', '198.51.100.1')
    expect((until?.getTime() ?? 0) - Date.now()).toBeGreaterThan(14 * 60_000)
    expect(await signInLockedUntil(db(), 'reader', '198.51.100.2')).toBeNull()
    expect(await usernameLockedUntil(db(), 'reader')).toBeNull()

    await clearFailures(db(), 'reader')
    expect(await signInLockedUntil(db(), 'reader', '198.51.100.1')).toBeNull()

    for (let i = 0; i < 4; i++) await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    await recordAttempt(db(), { username: 'reader', ip: null, succeeded: true })
    await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    expect(await signInLockedUntil(db(), 'reader', null)).toBeNull()
  })

  it('counts only the attempts recorded before this one, so a parallel burst checks at most 5 passwords', async () => {
    const burst = []
    for (let i = 0; i < 10; i++) burst.push(await beginAttempt(db(), { username: 'reader', ip: '198.51.100.3' }))
    const allowed = []
    for (const attempt of burst) {
      if (await signInLockedUntil(db(), 'reader', '198.51.100.3', attempt)) await discardAttempt(db(), attempt)
      else allowed.push(attempt)
    }
    expect(allowed).toEqual(burst.slice(0, 5))
    expect((await raw`select 1 from login_attempts`).count).toBe(5)
    expect(await signInLockedUntil(db(), 'reader', '198.51.100.3')).toBeInstanceOf(Date)
  })

  it('lets a parallel burst from many addresses check at most 50 passwords', async () => {
    const burst = []
    for (let i = 0; i < 60; i++) {
      const ip = `198.51.100.${i + 1}`
      burst.push({ ip, attempt: await beginAttempt(db(), { username: 'reader', ip }) })
    }
    const allowed = []
    for (const { ip, attempt } of burst) {
      if (await signInLockedUntil(db(), 'reader', ip, attempt)) await discardAttempt(db(), attempt)
      else allowed.push(attempt)
    }
    expect(allowed).toEqual(burst.slice(0, 50).map((tried) => tried.attempt))
    expect(await usernameLockedUntil(db(), 'reader')).toBeInstanceOf(Date)
  })

  it('still stops a known network at 5 failures', async () => {
    await recordAttempt(db(), { username: 'reader', ip: '198.51.100.50', succeeded: true })
    for (let i = 0; i < 49; i++)
      await recordAttempt(db(), { username: 'reader', ip: `203.0.113.${i + 1}`, succeeded: false })
    const burst = []
    for (let i = 0; i < 10; i++) burst.push(await beginAttempt(db(), { username: 'reader', ip: '198.51.100.50' }))
    const allowed = []
    for (const attempt of burst) {
      if (await signInLockedUntil(db(), 'reader', '198.51.100.50', attempt)) await discardAttempt(db(), attempt)
      else allowed.push(attempt)
    }
    expect(allowed).toEqual(burst.slice(0, 5))
  })

  it('a success from one address clears the failures from every other', async () => {
    for (let i = 0; i < 4; i++) await recordAttempt(db(), { username: 'reader', ip: '198.51.100.1', succeeded: false })
    await recordAttempt(db(), { username: 'reader', ip: '198.51.100.2', succeeded: true })
    await recordAttempt(db(), { username: 'reader', ip: '198.51.100.1', succeeded: false })
    expect(await signInLockedUntil(db(), 'reader', '198.51.100.1')).toBeNull()
  })

  it('a successful attempt clears the earlier failures', async () => {
    for (let i = 0; i < 4; i++) await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    const ok = await beginAttempt(db(), { username: 'reader', ip: null })
    expect(await signInLockedUntil(db(), 'reader', null, ok)).toBeNull()
    await markSucceeded(db(), ok)
    await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    expect(await signInLockedUntil(db(), 'reader', null)).toBeNull()
  })

  it('locks a username everywhere for an hour after 50 failures in an hour, from any addresses', async () => {
    for (let i = 0; i < 49; i++)
      await recordAttempt(db(), { username: 'reader', ip: `198.51.100.${i + 1}`, succeeded: false })
    expect(await usernameLockedUntil(db(), 'reader')).toBeNull()
    await recordAttempt(db(), { username: 'reader', ip: '203.0.113.9', succeeded: false })
    const until = await signInLockedUntil(db(), 'reader', '192.0.2.1')
    expect((until?.getTime() ?? 0) - Date.now()).toBeGreaterThan(59 * 60_000)
    expect(await usernameLockedUntil(db(), 'reader')).toEqual(until)
    expect(await signInLockedUntil(db(), 'reader', null)).toEqual(until)
    await raw`update login_attempts set at = at - interval '121 minutes'`
    expect(await signInLockedUntil(db(), 'reader', '192.0.2.1')).toBeNull()
  })

  it('stops counting failures once the lock has passed', async () => {
    for (let i = 0; i < 5; i++) await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    await raw`update login_attempts set at = at - interval '16 minutes'`
    expect(await signInLockedUntil(db(), 'reader', null)).toBeNull()
  })

  it('blocks an IP after 30 failures in 15 minutes', async () => {
    for (let i = 0; i < 29; i++)
      await recordAttempt(db(), { username: `user${i}`, ip: '198.51.100.7', succeeded: false })
    expect(await ipBlockedUntil(db(), '198.51.100.7')).toBeNull()
    await recordAttempt(db(), { username: 'user29', ip: '198.51.100.7', succeeded: false })
    expect(await ipBlockedUntil(db(), '198.51.100.7')).toBeInstanceOf(Date)
    expect(await ipBlockedUntil(db(), '198.51.100.8')).toBeNull()
    expect(await ipBlockedUntil(db(), null)).toBeNull()
  })

  it('counts an IPv6 /64 as one address for the IP block, so walking its addresses doesn’t get round it', async () => {
    for (let i = 0; i < 30; i++)
      await recordAttempt(db(), { username: `user${i}`, ip: `2001:db8:7:8::${(i + 1).toString(16)}`, succeeded: false })
    expect(await ipBlockedUntil(db(), '2001:db8:7:8::ffff')).toBeInstanceOf(Date)
    expect(await ipBlockedUntil(db(), '2001:db8:7:9::1')).toBeNull()
  })

  it('counts the clients behind a NAT64 gateway, IPv4 inside its IPv6 /64, as one address for the IP block', async () => {
    for (let i = 0; i < 30; i++)
      await recordAttempt(db(), { username: `user${i}`, ip: `64:ff9b::198.51.100.${i + 1}`, succeeded: false })
    expect(await ipBlockedUntil(db(), '64:ff9b::192.0.2.1')).toBeInstanceOf(Date)
  })

  it('deletes attempts older than 30 days', async () => {
    await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    await recordAttempt(db(), { username: 'reader', ip: null, succeeded: false })
    await raw`update login_attempts set at = now() - interval '31 days' where id = 1`
    await sweepAttempts(db())
    expect((await raw`select id from login_attempts`).map((r) => r.id)).toEqual(['2'])
  })
})

describe('API keys', () => {
  it('stores only ciphertext and the last four characters', async () => {
    const user = await newUser()
    await saveKey(db(), user.id, 'anthropic', KEY)
    const [row] = await raw<{ ciphertext: Buffer; iv: Buffer; auth_tag: Buffer; last4: string; kek_id: number }[]>`
      select ciphertext, iv, auth_tag, last4, kek_id from api_keys`
    expect(row?.ciphertext.toString('utf8')).not.toContain('sk-ant')
    expect(row?.ciphertext.toString('hex')).not.toContain(Buffer.from(KEY).toString('hex'))
    expect(row?.iv).toHaveLength(12)
    expect(row?.auth_tag).toHaveLength(16)
    expect(row?.last4).toBe('0001')
    expect(row?.kek_id).toBe(getConfig().kek?.id)
    const dump = JSON.stringify(await raw`select * from api_keys`)
    expect(dump).not.toContain(KEY)
  })

  it('replaces, decrypts inside withApiKey only, records use, and deletes', async () => {
    const user = await newUser()
    await saveKey(db(), user.id, 'anthropic', KEY)
    await saveKey(db(), user.id, 'anthropic', `${KEY.slice(0, -4)}9999`)
    expect((await raw`select 1 from api_keys`).count).toBe(1)
    const seen = await withApiKey(user.id, 'anthropic', async (key) => key)
    expect(seen.endsWith('9999')).toBe(true)
    const [status] = await getKeyStatuses(db(), user.id)
    expect(status).toMatchObject({ provider: 'anthropic', last4: '9999' })
    expect(status?.lastUsedAt).toBeInstanceOf(Date)
    expect(Object.keys(status ?? {})).not.toContain('ciphertext')
    expect(await deleteKey(db(), user.id, 'anthropic')).toBe(true)
    await expect(withApiKey(user.id, 'anthropic', async (k) => k)).rejects.toThrow(/No anthropic API key/)
  })

  it('will not decrypt a ciphertext copied to another user', async () => {
    const a = await newUser('alice')
    const b = await newUser('bob')
    await saveKey(db(), a.id, 'anthropic', KEY)
    await raw`
      insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
      select ${b.id}, provider, ciphertext, iv, auth_tag, kek_id, last4 from api_keys where user_id = ${a.id}`
    await expect(withApiKey(b.id, 'anthropic', async (k) => k)).rejects.toThrow()
  })

  it('seals an OpenAI key to its user and provider, beside an Anthropic one, and rotates both', async () => {
    const user = await newUser()
    const previous: Kek = { key: Buffer.alloc(32, 4), id: kekId(Buffer.alloc(32, 4)) }
    const current = getConfig().kek as Kek
    const openai = 'sk-proj-a-test-key-that-is-long-enough-4242'
    await saveKey(db(), user.id, 'anthropic', KEY, previous)
    await saveKey(db(), user.id, 'openai', openai, previous)
    expect(JSON.stringify(await raw`select * from api_keys`)).not.toContain(openai)
    expect(await rotateKeys(db(), current, previous)).toEqual({ rotated: 2, unreadable: 0 })
    expect(await withApiKey(user.id, 'openai', async (k) => k)).toBe(openai)
    expect(await withApiKey(user.id, 'anthropic', async (k) => k)).toBe(KEY)
    expect((await getKeyStatuses(db(), user.id)).map((k) => [k.provider, k.last4])).toEqual([
      ['anthropic', '0001'],
      ['openai', '4242'],
    ])
  })

  it('will not open an OpenAI key as the user’s Anthropic key', async () => {
    const user = await newUser()
    await saveKey(db(), user.id, 'openai', 'sk-proj-a-test-key-that-is-long-enough-4242')
    await raw`update api_keys set provider = 'anthropic' where user_id = ${user.id}`
    await expect(withApiKey(user.id, 'anthropic', async (k) => k)).rejects.toThrow()
  })

  it('rotates rows from the previous KEK to the current one', async () => {
    const user = await newUser()
    const previous: Kek = { key: Buffer.alloc(32, 3), id: kekId(Buffer.alloc(32, 3)) }
    const current = getConfig().kek as Kek
    await saveKey(db(), user.id, 'anthropic', KEY, previous)
    expect(await rotateKeys(db(), current, null)).toEqual({ rotated: 0, unreadable: 1 })
    expect(await rotateKeys(db(), current, previous)).toEqual({ rotated: 1, unreadable: 0 })
    expect(await rotateKeys(db(), current, previous)).toEqual({ rotated: 0, unreadable: 0 })
    expect(await withApiKey(user.id, 'anthropic', async (k) => k)).toBe(KEY)
  })

  it('refuses to open a key sealed with a KEK the server no longer has', async () => {
    const user = await newUser()
    const retired: Kek = { key: Buffer.alloc(32, 7), id: kekId(Buffer.alloc(32, 7)) }
    await saveKey(db(), user.id, 'anthropic', KEY, retired)
    const used = vi.fn(async (key: string) => key)
    await expect(withApiKey(user.id, 'anthropic', used)).rejects.toThrow(/encrypted with an unknown KEK/)
    expect(used).not.toHaveBeenCalled()
  })

  it('stores nothing when no KEK is configured', async () => {
    const user = await newUser()
    const config = getConfig() as { kek: Kek | null }
    const kek = config.kek
    config.kek = null
    try {
      await expect(saveKey(db(), user.id, 'anthropic', KEY)).rejects.toThrow(/No KEK is configured/)
    } finally {
      config.kek = kek
    }
    expect((await raw`select 1 from api_keys`).count).toBe(0)
  })
})

describe('the model for agent features', () => {
  it('is a nullable column, read as the default until one is chosen', async () => {
    const [column] = await raw<{ is_nullable: string; data_type: string }[]>`
      select is_nullable, data_type from information_schema.columns
      where table_name = 'users' and column_name = 'ai_model'`
    expect(column).toEqual({ is_nullable: 'YES', data_type: 'text' })
    const user = await newUser()
    expect(user.aiModel).toBe('claude-opus-5-5')
    expect(await getAiModel(db(), user.id)).toBe('claude-opus-5-5')
    expect(await getAiModel(db(), 999_999)).toBe('claude-opus-5-5')
  })

  it('saves a choice and returns the one it replaced', async () => {
    const user = await newUser()
    expect(await setAiModel(db(), user.id, 'claude-haiku-5-5')).toBe('claude-opus-5-5')
    expect(await getAiModel(db(), user.id)).toBe('claude-haiku-5-5')
    expect(await setAiModel(db(), user.id, 'claude-sonnet-5-5')).toBe('claude-haiku-5-5')
    expect((await findUserByUsername(db(), 'reader'))?.aiModel).toBe('claude-sonnet-5-5')
  })

  it('reads a stored id the code no longer lists as the default', async () => {
    const user = await newUser()
    await raw`update users set ai_model = 'claude-retired-1' where id = ${user.id}`
    expect(await getAiModel(db(), user.id)).toBe('claude-opus-5-5')
  })

  describe('the form post', () => {
    const post = (cookie: string | null, body: Record<string, string>, headers: Record<string, string> = {}) =>
      handleApiKeys(
        viaProxy(
          new Request(`${origin}/account/api-keys`, {
            method: 'POST',
            headers: {
              origin,
              'content-type': 'application/x-www-form-urlencoded',
              ...(cookie ? { cookie } : {}),
              ...headers,
            },
            body: new URLSearchParams(body),
          }),
        ),
      )

    it('saves the model and audits a change, but not a save that changes nothing', async () => {
      const { user, cookie } = await signedIn()
      const saved = await post(cookie, { intent: 'model', model: 'claude-sonnet-5-5' })
      expect([saved.status, saved.headers.get('location')]).toEqual([303, '/account/api-keys?status=model-saved#model'])
      expect(await getAiModel(db(), user.id)).toBe('claude-sonnet-5-5')
      await post(cookie, { intent: 'model', model: 'claude-sonnet-5-5' })
      const events = await raw<{ detail: unknown }[]>`
        select detail from audit_events where event = 'ai_model.changed' and user_id = ${user.id}`
      expect(events.map((e) => e.detail)).toEqual([{ from: 'claude-opus-5-5', to: 'claude-sonnet-5-5' }])
    })

    it('refuses unknown models and a missing session', async () => {
      const { user, cookie } = await signedIn()
      const bad = await post(cookie, { intent: 'model', model: 'claude-made-up-9' })
      expect(bad.headers.get('location')).toBe('/account/api-keys?error=invalid#model')
      const anonymous = await post(null, { intent: 'model', model: 'claude-haiku-5-5' })
      expect(anonymous.headers.get('location')).toMatch(/^\/login\?/)
      expect(await getAiModel(db(), user.id)).toBe('claude-opus-5-5')
    })

    it('is not held back by the key-change limit', async () => {
      const { user, cookie } = await signedIn()
      await spend(db(), user.id, 'api-key', API_KEY_LIMIT.max)
      const saved = await post(cookie, { intent: 'model', model: 'claude-haiku-5-5' })
      expect(saved.headers.get('location')).toBe('/account/api-keys?status=model-saved#model')
    })
  })
})

describe('the key form posts', () => {
  const stubs = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('elevenlabs')) return elevenLabsStub(new Request(url, init))
    if (url.includes('openai')) return openAiStub(new Request(url, init))
    if (url.includes('generativelanguage') || url.includes('gemini')) return geminiStub(new Request(url, init))
    if (url.includes('readwise')) return readwiseStub(new Request(url, init))
    return anthropicStub(new Request(url, init))
  }) as typeof fetch
  const post = (cookie: string, body: Record<string, string>, fetchFn: typeof fetch = stubs) =>
    handleApiKeys(
      new Request(`${origin}/account/api-keys`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded', cookie },
        body: new URLSearchParams(body),
      }),
      { fetch: fetchFn },
    )
  const save = (cookie: string, provider: string, key: string) => post(cookie, { intent: 'save', provider, key })
  const at = (query: string, anchor: string) => `/account/api-keys?${query}#${anchor}`

  const keyEvents = (userId: number) =>
    raw<{ event: string; detail: unknown }[]>`
      select event, detail from audit_events where user_id = ${userId} and event like 'api_key.%' order by id`

  it('saves an ElevenLabs key the voices endpoint accepts, beside an Anthropic one', async () => {
    const { user, cookie } = await signedIn()
    const anthropic = await save(cookie, 'anthropic', 'sk-ant-test-valid-xxxxxxxxxxxxxxxx1111')
    expect(anthropic.headers.get('location')).toBe(at('status=saved&provider=anthropic', 'anthropic'))
    const saved = await save(cookie, 'elevenlabs', `  ${elevenLabsKey('9876')}  `)
    expect(saved.headers.get('location')).toBe(at('status=saved&provider=elevenlabs', 'elevenlabs'))
    expect(await getKeyStatuses(db(), user.id)).toMatchObject([
      { provider: 'anthropic', last4: '1111' },
      { provider: 'elevenlabs', last4: '9876' },
    ])
    expect(await withApiKey(user.id, 'elevenlabs', async (k) => k)).toBe(elevenLabsKey('9876'))
    expect(await withApiKey(user.id, 'anthropic', async (k) => k)).toMatch(/1111$/)
    expect((await keyEvents(user.id)).map((e) => e.detail)).toEqual([
      { provider: 'anthropic' },
      { provider: 'elevenlabs' },
    ])

    const deleted = await post(cookie, { intent: 'delete', provider: 'elevenlabs' })
    expect(deleted.headers.get('location')).toBe(at('status=deleted&provider=elevenlabs', 'elevenlabs'))
    expect((await getKeyStatuses(db(), user.id)).map((k) => k.provider)).toEqual(['anthropic'])
    expect((await keyEvents(user.id)).at(-1)).toEqual({ event: 'api_key.deleted', detail: { provider: 'elevenlabs' } })
  })

  it('refuses a malformed key or an Anthropic one before asking ElevenLabs', async () => {
    const { user, cookie } = await signedIn()
    const asked = vi.fn(stubs)
    for (const [key, error] of [
      ['short-key', 'shape'],
      ['a key with spaces inside it, long enough', 'shape'],
      ['x'.repeat(301), 'shape'],
      ['sk-ant-api03-a-test-key-that-is-long-enough-0001', 'anthropic'],
    ] as const) {
      const response = await post(cookie, { intent: 'save', provider: 'elevenlabs', key }, asked)
      expect(response.headers.get('location'), key).toBe(at(`error=${error}&provider=elevenlabs`, 'elevenlabs'))
    }
    expect(asked).not.toHaveBeenCalled()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
  })

  it('maps what ElevenLabs says about a key: 401 rejected, 403 permission, anything else try again; every check counts', async () => {
    const { user, cookie } = await signedIn()
    const rejected = await save(cookie, 'elevenlabs', elevenLabsKey(STUB_ELEVENLABS_KEYS.rejected))
    expect(rejected.headers.get('location')).toBe(at('error=rejected&provider=elevenlabs', 'elevenlabs'))
    const permission = await save(cookie, 'elevenlabs', elevenLabsKey(STUB_ELEVENLABS_KEYS.noVoices))
    expect(permission.headers.get('location')).toBe(at('error=permission&provider=elevenlabs', 'elevenlabs'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = await save(cookie, 'elevenlabs', elevenLabsKey(STUB_ELEVENLABS_KEYS.down))
    expect(down.headers.get('location')).toBe(at('error=unavailable&provider=elevenlabs', 'elevenlabs'))
    const logged = errors.mock.calls.join(' ')
    errors.mockRestore()
    expect(logged).toContain('elevenlabs check failed with status 500')
    expect(logged).not.toContain(elevenLabsKey(STUB_ELEVENLABS_KEYS.down))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.rejected', { provider: 'elevenlabs', outcome: 'rejected' }],
      ['api_key.rejected', { provider: 'elevenlabs', outcome: 'permission' }],
      ['api_key.rejected', { provider: 'elevenlabs', outcome: 'unavailable' }],
    ])
  })

  it('keeps the Anthropic checks as they were', async () => {
    const { cookie } = await signedIn()
    const shape = await save(cookie, 'anthropic', 'not-a-key-at-all-but-long')
    expect(shape.headers.get('location')).toBe(at('error=shape&provider=anthropic', 'anthropic'))
    const rejected = await save(cookie, 'anthropic', 'sk-ant-api03-this-is-a-fake-key-0000')
    expect(rejected.headers.get('location')).toBe(at('error=rejected&provider=anthropic', 'anthropic'))
    const unknown = await post(cookie, { intent: 'rotate', provider: 'anthropic' })
    expect(unknown.headers.get('location')).toBe(at('error=invalid&provider=anthropic', 'anthropic'))
    const provider = await post(cookie, { intent: 'save', provider: 'mistral', key: 'sk-whatever-long-enough' })
    expect(provider.headers.get('location')).toBe('/account/api-keys?error=invalid')
  })

  it('saves, replaces and deletes an OpenAI key OpenAI accepts', async () => {
    const { user, cookie } = await signedIn()
    const saved = await save(cookie, 'openai', `  ${openAiKey('1234')}  `)
    expect(saved.headers.get('location')).toBe(at('status=saved&provider=openai', 'openai'))
    const replaced = await save(cookie, 'openai', openAiKey('5678'))
    expect(replaced.headers.get('location')).toBe(at('status=saved&provider=openai', 'openai'))
    expect(await getKeyStatuses(db(), user.id)).toMatchObject([{ provider: 'openai', last4: '5678' }])
    expect(await withApiKey(user.id, 'openai', async (k) => k)).toBe(openAiKey('5678'))
    const deleted = await post(cookie, { intent: 'delete', provider: 'openai' })
    expect(deleted.headers.get('location')).toBe(at('status=deleted&provider=openai', 'openai'))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.saved', { provider: 'openai' }],
      ['api_key.saved', { provider: 'openai' }],
      ['api_key.deleted', { provider: 'openai' }],
    ])
  })

  it('sends an Anthropic key and an OpenAI key back to their own sections, before asking anyone', async () => {
    const { user, cookie } = await signedIn()
    const asked = vi.fn(stubs)
    for (const [provider, key, error] of [
      ['openai', 'sk-ant-api03-a-test-key-that-is-long-enough-0001', 'anthropic'],
      ['openai', 'not-a-key-at-all-but-long', 'shape'],
      ['openai', 'sk-proj with spaces in it, long enough', 'shape'],
      ['anthropic', openAiKey(), 'openai'],
      ['anthropic', 'not-a-key-at-all-but-long', 'shape'],
    ] as const) {
      const response = await post(cookie, { intent: 'save', provider, key }, asked)
      expect(response.headers.get('location'), key).toBe(at(`error=${error}&provider=${provider}`, provider))
    }
    expect(asked).not.toHaveBeenCalled()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
  })

  it('maps what OpenAI says about a key: 401 rejected, anything else try again', async () => {
    const { user, cookie } = await signedIn()
    const rejected = await save(cookie, 'openai', 'sk-proj-this-is-a-fake-key-0000')
    expect(rejected.headers.get('location')).toBe(at('error=rejected&provider=openai', 'openai'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = await save(cookie, 'openai', openAiKey(STUB_OPENAI_KEYS.down))
    expect(down.headers.get('location')).toBe(at('error=unavailable&provider=openai', 'openai'))
    const logged = errors.mock.calls.join(' ')
    errors.mockRestore()
    expect(logged).toContain('openai check failed with status 503')
    expect(logged).not.toContain(openAiKey(STUB_OPENAI_KEYS.down))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.rejected', { provider: 'openai', outcome: 'rejected' }],
      ['api_key.rejected', { provider: 'openai', outcome: 'unavailable' }],
    ])
  })

  it('asks OpenAI about the key at the configured base, with the key as a bearer token', async () => {
    const { cookie } = await signedIn()
    const seen: string[] = []
    const asked = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      seen.push(`${url} ${new Headers(init?.headers).get('authorization')}`)
      return stubs(input, init)
    }) as typeof fetch
    await post(cookie, { intent: 'save', provider: 'openai', key: openAiKey('7777') }, asked)
    expect(seen).toEqual([`${getConfig().openAiApiBase}/v1/models Bearer ${openAiKey('7777')}`])
  })

  it('saves, replaces and deletes a Gemini key Gemini accepts', async () => {
    const { user, cookie } = await signedIn()
    const saved = await save(cookie, 'gemini', `  ${geminiKey('1234')}  `)
    expect(saved.headers.get('location')).toBe(at('status=saved&provider=gemini', 'gemini'))
    const replaced = await save(cookie, 'gemini', geminiKey('5678'))
    expect(replaced.headers.get('location')).toBe(at('status=saved&provider=gemini', 'gemini'))
    expect(await getKeyStatuses(db(), user.id)).toMatchObject([{ provider: 'gemini', last4: '5678' }])
    expect(await withApiKey(user.id, 'gemini', async (k) => k)).toBe(geminiKey('5678'))
    const deleted = await post(cookie, { intent: 'delete', provider: 'gemini' })
    expect(deleted.headers.get('location')).toBe(at('status=deleted&provider=gemini', 'gemini'))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.saved', { provider: 'gemini' }],
      ['api_key.saved', { provider: 'gemini' }],
      ['api_key.deleted', { provider: 'gemini' }],
    ])
  })

  it('sends Anthropic, OpenAI and Gemini keys to their own sections before asking anyone', async () => {
    const { user, cookie } = await signedIn()
    const asked = vi.fn(stubs)
    for (const [provider, key, error] of [
      ['gemini', 'sk-ant-api03-a-test-key-that-is-long-enough-0001', 'anthropic'],
      ['gemini', openAiKey(), 'openai'],
      ['gemini', 'not-a-key-at-all-but-long', 'shape'],
      ['anthropic', geminiKey(), 'gemini'],
      ['openai', geminiKey(), 'gemini'],
    ] as const) {
      const response = await post(cookie, { intent: 'save', provider, key }, asked)
      expect(response.headers.get('location'), `${provider}:${key}`).toBe(
        at(`error=${error}&provider=${provider}`, provider),
      )
    }
    expect(asked).not.toHaveBeenCalled()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
  })

  it('maps what Gemini says about a key and checks at the configured base with x-goog-api-key', async () => {
    const { user, cookie } = await signedIn()
    const rejected = await save(cookie, 'gemini', 'AIzaSyFakeKeyThatIsRejectedByGemini00')
    expect(rejected.headers.get('location')).toBe(at('error=rejected&provider=gemini', 'gemini'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = await save(cookie, 'gemini', geminiKey(STUB_GEMINI_KEYS.down))
    expect(down.headers.get('location')).toBe(at('error=unavailable&provider=gemini', 'gemini'))
    const logged = errors.mock.calls.join(' ')
    errors.mockRestore()
    expect(logged).toContain('gemini check failed with status 503')
    expect(logged).not.toContain(geminiKey(STUB_GEMINI_KEYS.down))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])

    const seen: string[] = []
    const asked = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      seen.push(`${url} ${new Headers(init?.headers).get('x-goog-api-key')}`)
      return stubs(input, init)
    }) as typeof fetch
    await post(cookie, { intent: 'save', provider: 'gemini', key: geminiKey('9999') }, asked)
    expect(seen).toEqual([`${getConfig().geminiApiBase}/v1/models?pageSize=1 ${geminiKey('9999')}`])
  })

  it('saves, replaces and deletes a Readwise token Readwise accepts, sealed like the AI keys', async () => {
    const { user, cookie } = await signedIn()
    const seen: string[] = []
    const asked = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(`${String(input)} ${new Headers(init?.headers).get('authorization')}`)
      return stubs(input, init)
    }) as typeof fetch
    const saved = await post(
      cookie,
      { intent: 'save', provider: 'readwise', key: `  ${readwiseKey('', '1')}  ` },
      asked,
    )
    expect(saved.headers.get('location')).toBe(at('status=saved&provider=readwise', 'readwise'))
    expect(seen).toEqual([`${getConfig().readwiseApiBase}/api/v2/auth/ Token ${readwiseKey('', '1')}`])
    const [sealed] = await raw<{ ciphertext: Buffer }[]>`
      select ciphertext from api_keys where user_id = ${user.id} and provider = 'readwise'`
    expect(sealed?.ciphertext.toString('utf8')).not.toContain(readwiseKey('', '1'))

    const replaced = await save(cookie, 'readwise', readwiseKey('', '2'))
    expect(replaced.headers.get('location')).toBe(at('status=saved&provider=readwise', 'readwise'))
    expect(await withApiKey(user.id, 'readwise', async (k) => k)).toBe(readwiseKey('', '2'))

    const deleted = await post(cookie, { intent: 'delete', provider: 'readwise' })
    expect(deleted.headers.get('location')).toBe(at('status=deleted&provider=readwise', 'readwise'))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.saved', { provider: 'readwise' }],
      ['api_key.saved', { provider: 'readwise' }],
      ['api_key.deleted', { provider: 'readwise' }],
    ])
  })

  it('clears a pause and a wait when a new Readwise token is saved, and forgets how far it got when it is deleted', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into readwise_sync (user_id, sent, paused, last_error, next_attempt_at)
      values (${user.id}, 5, 'key_rejected', 'busy', now() + interval '1 hour')`
    await save(cookie, 'readwise', readwiseKey())
    expect(
      await raw`select sent, paused, last_error, next_attempt_at from readwise_sync where user_id = ${user.id}`,
    ).toEqual([{ sent: 5, paused: null, last_error: null, next_attempt_at: null }])
    await post(cookie, { intent: 'delete', provider: 'readwise' })
    expect(await raw`select 1 from readwise_sync where user_id = ${user.id}`).toEqual([])
  })

  it('leaves the Readwise sync alone when another provider’s key is saved or deleted', async () => {
    const { user, cookie } = await signedIn()
    await raw`insert into readwise_sync (user_id, paused) values (${user.id}, 'key_rejected')`
    await save(cookie, 'openai', openAiKey())
    await post(cookie, { intent: 'delete', provider: 'openai' })
    expect(await raw`select paused from readwise_sync where user_id = ${user.id}`).toEqual([{ paused: 'key_rejected' }])
  })

  it('asks for a push of every highlight when a Readwise token is saved, and for no other key', async () => {
    const { user, cookie } = await signedIn()
    vi.mocked(scheduleReadwisePush).mockClear()
    await save(cookie, 'openai', openAiKey())
    await save(cookie, 'readwise', readwiseKey(STUB_READWISE_KEYS.rejected))
    expect(scheduleReadwisePush).not.toHaveBeenCalled()
    await save(cookie, 'readwise', readwiseKey())
    expect(scheduleReadwisePush).toHaveBeenCalledExactlyOnceWith(user.id)
  })

  describe('Send now', () => {
    const sendNow = (cookie: string) => post(cookie, { intent: 'readwise-send', provider: 'readwise' })
    const aged = (userId: number, count: number) => raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color, updated_at)
      select ${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 5, 'x' || n, 'yellow', now() - interval '1 hour'
      from generate_series(1, ${count}) as n`

    it('sends what is waiting at once, and says so, or that nothing was', async () => {
      const { user, cookie } = await signedIn()
      await saveKey(db(), user.id, 'readwise', readwiseKey())
      await aged(user.id, 3)
      const sent = await sendNow(cookie)
      expect(sent.headers.get('location')).toBe(at('status=readwise-sent&provider=readwise', 'readwise'))
      expect(await raw`select sent from readwise_sync where user_id = ${user.id}`).toEqual([{ sent: 3 }])
      const nothing = await sendNow(cookie)
      expect(nothing.headers.get('location')).toBe(at('status=readwise-nothing&provider=readwise', 'readwise'))
    })

    it('says another push is already running', async () => {
      const { user, cookie } = await signedIn()
      await saveKey(db(), user.id, 'readwise', readwiseKey())
      await raw`insert into readwise_sync (user_id, running_since) values (${user.id}, now())`
      const running = await sendNow(cookie)
      expect(running.headers.get('location')).toBe(at('status=readwise-running&provider=readwise', 'readwise'))
    })

    it('says Readwise refused the token', async () => {
      const refused = await signedIn()
      await saveKey(db(), refused.user.id, 'readwise', readwiseKey(STUB_READWISE_KEYS.rejected))
      await aged(refused.user.id, 1)
      expect((await sendNow(refused.cookie)).headers.get('location')).toBe(
        at('error=readwise-refused&provider=readwise', 'readwise'),
      )
      expect((await sendNow(refused.cookie)).headers.get('location')).toBe(
        at('error=readwise-refused&provider=readwise', 'readwise'),
      )
    })

    it('says Readwise is busy, and still is while Folio waits', async () => {
      const busy = await signedIn()
      await saveKey(db(), busy.user.id, 'readwise', readwiseKey(STUB_READWISE_KEYS.busy))
      await aged(busy.user.id, 1)
      expect((await sendNow(busy.cookie)).headers.get('location')).toBe(
        at('error=readwise-busy&provider=readwise', 'readwise'),
      )
      expect((await sendNow(busy.cookie)).headers.get('location')).toBe(
        at('error=readwise-busy&provider=readwise', 'readwise'),
      )
    })

    it('refuses with no token saved, or for another provider', async () => {
      const { cookie } = await signedIn()
      expect((await sendNow(cookie)).headers.get('location')).toBe(at('error=invalid&provider=readwise', 'readwise'))
      const other = await post(cookie, { intent: 'readwise-send', provider: 'openai' })
      expect(other.headers.get('location')).toBe(at('error=invalid&provider=openai', 'openai'))
    })
  })

  it('refuses a Readwise token that isn’t letters and digits before asking Readwise', async () => {
    const { user, cookie } = await signedIn()
    const asked = vi.fn(stubs)
    for (const key of ['short1234', 'a token with spaces inside it, long', 'x'.repeat(101), openAiKey()]) {
      const response = await post(cookie, { intent: 'save', provider: 'readwise', key }, asked)
      expect(response.headers.get('location'), key).toBe(at('error=shape&provider=readwise', 'readwise'))
    }
    expect(asked).not.toHaveBeenCalled()
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
  })

  it('maps what Readwise says about a token: 401 rejected, anything else try again', async () => {
    const { user, cookie } = await signedIn()
    const rejected = await save(cookie, 'readwise', readwiseKey(STUB_READWISE_KEYS.rejected))
    expect(rejected.headers.get('location')).toBe(at('error=rejected&provider=readwise', 'readwise'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = await save(cookie, 'readwise', readwiseKey(STUB_READWISE_KEYS.down))
    expect(down.headers.get('location')).toBe(at('error=unavailable&provider=readwise', 'readwise'))
    const logged = errors.mock.calls.join(' ')
    errors.mockRestore()
    expect(logged).toContain('readwise check failed with status 502')
    expect(logged).not.toContain(readwiseKey(STUB_READWISE_KEYS.down))
    expect(await getKeyStatuses(db(), user.id)).toEqual([])
    expect((await keyEvents(user.id)).map((e) => [e.event, e.detail])).toEqual([
      ['api_key.rejected', { provider: 'readwise', outcome: 'rejected' }],
      ['api_key.rejected', { provider: 'readwise', outcome: 'unavailable' }],
    ])
  })

  it('lets a plain member with no grant save an Anthropic, an OpenAI and an ElevenLabs key, and delete one', async () => {
    const { user, cookie } = await signedIn()
    const keys = [
      ['anthropic', 'sk-ant-test-valid-xxxxxxxxxxxxxxxx1111'],
      ['openai', openAiKey('2222')],
      ['elevenlabs', elevenLabsKey('3333')],
    ] as const
    for (const [provider, key] of keys) {
      const saved = await save(cookie, provider, key)
      expect(saved.headers.get('location')).toBe(at(`status=saved&provider=${provider}`, provider))
    }
    expect((await getKeyStatuses(db(), user.id)).map((k) => [k.provider, k.last4])).toEqual([
      ['anthropic', '1111'],
      ['elevenlabs', '3333'],
      ['openai', '2222'],
    ])
    const deleted = await post(cookie, { intent: 'delete', provider: 'openai' })
    expect(deleted.headers.get('location')).toBe(at('status=deleted&provider=openai', 'openai'))
    expect((await getKeyStatuses(db(), user.id)).map((k) => k.provider)).toEqual(['anthropic', 'elevenlabs'])
  })

  it('counts OpenAI key changes against the same limit', async () => {
    const { user, cookie } = await signedIn()
    await spend(db(), user.id, 'api-key', API_KEY_LIMIT.max)
    const limited = await save(cookie, 'openai', openAiKey())
    expect(limited.headers.get('location')).toBe(at('error=limit&provider=openai', 'openai'))
  })

  it('counts both providers’ changes against the one limit', async () => {
    const { user, cookie } = await signedIn()
    await spend(db(), user.id, 'api-key', API_KEY_LIMIT.max)
    const limited = await save(cookie, 'elevenlabs', elevenLabsKey())
    expect(limited.headers.get('location')).toBe(at('error=limit&provider=elevenlabs', 'elevenlabs'))
  })

  it('answers failed in the provider’s section when the database does', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`alter table api_keys rename to api_keys_gone`
    try {
      const failed = await post(cookie, { intent: 'delete', provider: 'anthropic' })
      expect(failed.headers.get('location')).toBe(at('error=failed&provider=anthropic', 'anthropic'))
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[api keys\] /)])
    } finally {
      await raw`alter table api_keys_gone rename to api_keys`
      errors.mockRestore()
    }
  })
})

describe('the voice model for read aloud', () => {
  const post = (cookie: string, model: string) =>
    handleApiKeys(
      new Request(`${origin}/account/api-keys`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded', cookie },
        body: new URLSearchParams({ intent: 'speech-model', model }),
      }),
    )

  it('is a nullable column, read as Eleven v4 Turbo until chosen and for an id the code no longer lists', async () => {
    const [column] = await raw<{ is_nullable: string; data_type: string }[]>`
      select is_nullable, data_type from information_schema.columns
      where table_name = 'users' and column_name = 'speech_model'`
    expect(column).toEqual({ is_nullable: 'YES', data_type: 'text' })
    const user = await newUser()
    expect(await getSpeechModel(db(), user.id)).toBe('eleven_v4_turbo')
    expect(await getSpeechModel(db(), 999_999)).toBe('eleven_v4_turbo')
    await raw`update users set speech_model = 'eleven_v9_retired' where id = ${user.id}`
    expect(await getSpeechModel(db(), user.id)).toBe('eleven_v4_turbo')
  })

  it('saves a choice, audits a change but not a save that changes nothing, and refuses unknown models', async () => {
    const { user, cookie } = await signedIn()
    const saved = await post(cookie, 'eleven_v4')
    expect([saved.status, saved.headers.get('location')]).toEqual([
      303,
      '/account/api-keys?status=speech-model-saved&provider=elevenlabs#speech-model',
    ])
    expect(await getSpeechModel(db(), user.id)).toBe('eleven_v4')
    await post(cookie, 'eleven_v4')
    const events = await raw<{ detail: unknown }[]>`
      select detail from audit_events where event = 'speech_model.changed' and user_id = ${user.id}`
    expect(events.map((e) => e.detail)).toEqual([{ from: 'eleven_v4_turbo', to: 'eleven_v4' }])
    const bad = await post(cookie, 'eleven_made_up')
    expect(bad.headers.get('location')).toBe('/account/api-keys?error=invalid&provider=elevenlabs#speech-model')
    expect(await getSpeechModel(db(), user.id)).toBe('eleven_v4')
    await spend(db(), user.id, 'api-key', API_KEY_LIMIT.max)
    expect((await post(cookie, 'eleven_v4_turbo')).headers.get('location')).toContain('status=speech-model-saved')
  })

  it('answers failed when the database does', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`alter table users rename column speech_model to speech_model_gone`
    try {
      const response = await post(cookie, 'eleven_v4')
      expect(response.headers.get('location')).toBe('/account/api-keys?error=failed&provider=elevenlabs#speech-model')
    } finally {
      await raw`alter table users rename column speech_model_gone to speech_model`
      errors.mockRestore()
    }
  })
})

describe('cascades', () => {
  it('deleting a user removes their sessions and keys and keeps the audit trail', async () => {
    const user = await newUser()
    await newSession(user.id)
    await saveKey(db(), user.id, 'anthropic', KEY)
    await recordEvent(db(), 'user.created', { userId: user.id })
    await raw`delete from users where id = ${user.id}`
    expect((await raw`select 1 from sessions`).count).toBe(0)
    expect((await raw`select 1 from api_keys`).count).toBe(0)
    const events = await raw<{ user_id: string | null; event: string }[]>`select user_id, event from audit_events`
    expect(events).toEqual([{ user_id: null, event: 'user.created' }])
  })
})

describe('deleting your own account', () => {
  const PASSWORD = 'a long enough password for tests'

  async function signedIn(username = 'leaver', role: 'admin' | 'member' = 'member') {
    const user = await testUser(db(), username, await hashPassword(PASSWORD), role)
    return { user, cookie: await sessionCookie(db(), user.id) }
  }

  const post = (cookie: string, current: string, headers: Record<string, string> = {}) =>
    handleAccount(
      viaProxy(
        new Request(`${origin}/account`, {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded', ...headers },
          body: new URLSearchParams({ intent: 'delete-account', username: 'ignored', current }),
        }),
      ),
    )

  it('refuses a wrong password, and counts it towards the username’s lock', async () => {
    const { cookie } = await signedIn()
    const wrong = await post(cookie, 'not the password at all')
    expect([wrong.status, wrong.headers.get('location')]).toEqual([303, '/account?error=delete-current#delete'])
    expect(await findUserByUsername(db(), 'leaver')).not.toBeNull()
    for (let i = 0; i < 4; i++) await post(cookie, 'not the password at all')
    expect(await signInLockedUntil(db(), 'leaver', '127.0.0.1')).toBeInstanceOf(Date)
  })

  it('refuses a locked username even with the right password, and audits it', async () => {
    const { user, cookie } = await signedIn()
    for (let i = 0; i < 5; i++) await recordAttempt(db(), { username: 'leaver', ip: '127.0.0.1', succeeded: false })
    const locked = await post(cookie, PASSWORD)
    expect(locked.headers.get('location')).toBe('/account?error=delete-current#delete')
    expect(await findUserByUsername(db(), 'leaver')).not.toBeNull()
    const [event] = await raw<{ detail: unknown }[]>`
      select detail from audit_events where event = 'login.locked' and user_id = ${user.id}`
    expect(event?.detail).toEqual({ username: 'leaver', reason: 'username locked', via: 'delete account' })
  })

  it('refuses the only enabled admin', async () => {
    const { cookie } = await signedIn('boss', 'admin')
    const refused = await post(cookie, PASSWORD)
    expect(refused.headers.get('location')).toBe('/account?error=last-admin#delete')
    expect(await findUserByUsername(db(), 'boss')).not.toBeNull()
  })

  it('deletes the account, clears the cookie and sends the reader to the sign-in page', async () => {
    await signedIn('boss', 'admin')
    const { user, cookie } = await signedIn()
    const deleted = await post(cookie, PASSWORD, { 'x-real-ip': '198.51.100.20' })
    expect([deleted.status, deleted.headers.get('location')]).toEqual([303, '/login?status=account-deleted'])
    expect(deleted.headers.get('set-cookie')).toMatch(new RegExp(`^${cookieName}=; .*Max-Age=0`))
    expect(await findUserByUsername(db(), 'leaver')).toBeNull()
    expect((await raw`select 1 from sessions where user_id = ${user.id}`).count).toBe(0)
    const [event] = await raw<{ user_id: string | null; detail: unknown }[]>`
      select user_id, detail from audit_events where event = 'user.deleted'`
    expect(event).toEqual({ user_id: null, detail: { username: 'leaver', role: 'member', via: 'account page' } })
  })
})

describe('disconnecting an app', () => {
  const disconnect = async (userId: number, app: string) =>
    handleAccount(
      new Request(`${origin}/account`, {
        method: 'POST',
        headers: {
          origin,
          cookie: await sessionCookie(db(), userId),
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ intent: 'app-disconnect', app }),
      }),
    )
  const BACK = '/account?status=app-disconnected#connected-apps'

  it('ends the reader’s own connection at once, records it, and leaves another’s alone', async () => {
    const reader = await newUser()
    const other = await newUser('other')
    const mine = await connectedApp(reader.id)
    const theirs = await connectedApp(other.id)
    for (const id of [theirs.id, 'nonsense', mine.id]) {
      const response = await disconnect(reader.id, id)
      expect([response.status, response.headers.get('location')]).toEqual([303, BACK])
    }
    expect(await findAppToken(db(), hashToken(mine.accessToken))).toBeNull()
    expect(await findAppToken(db(), hashToken(theirs.accessToken))).not.toBeNull()
    const events = await raw<{ user_id: string; detail: object }[]>`
      select user_id, detail from audit_events where event = 'connected_app.removed'`
    expect(events.map((event) => [Number(event.user_id), event.detail])).toEqual([
      [reader.id, { id: mine.id, name: 'Claude', client: 'claude.ai', via: 'account page' }],
    ])
  })
})

describe('unlinking single sign-on', () => {
  const config = getConfig()
  const ISSUER = 'https://id.example.org'

  beforeEach(() => {
    config.oidc = {
      issuer: ISSUER,
      clientId: 'folio',
      clientSecret: null,
      name: 'Authentik',
      allowHttp: false,
      linkByEmail: false,
      newAccounts: false,
      groupsClaim: 'groups',
      adminGroups: [],
      allowedGroups: [],
    }
  })
  afterEach(() => {
    config.oidc = null
  })

  const unlink = (cookie: string) =>
    handleAccount(
      new Request(`${origin}/account`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ intent: 'sso-unlink' }),
      }),
    )

  it('removes the account’s identity from the provider, and records it', async () => {
    const { user, cookie } = await signedIn()
    await linkIdentity(db(), {
      userId: user.id,
      issuer: `${ISSUER}/`,
      subject: 'sub',
      email: 'r@id.example.org',
      via: 'account',
    })
    const response = await unlink(cookie)
    expect([response.status, response.headers.get('location')]).toEqual([303, '/account?status=sso-unlinked#sso'])
    expect(await identitiesOf(db(), user.id)).toEqual([])
    const events = await raw<{ user_id: string; detail: unknown }[]>`
      select user_id, detail from audit_events where event = 'identity.unlinked'`
    expect(events).toEqual([{ user_id: String(user.id), detail: { issuer: `${ISSUER}/`, via: 'account' } }])
  })

  it('leaves another account’s identity, and records nothing when there was none', async () => {
    const { cookie } = await signedIn()
    const other = await newUser('other')
    await linkIdentity(db(), { userId: other.id, issuer: ISSUER, subject: 'sub', email: null, via: 'account' })
    expect((await unlink(cookie)).headers.get('location')).toBe('/account?status=sso-unlinked#sso')
    expect(await identitiesOf(db(), other.id)).toHaveLength(1)
    expect(await raw`select 1 from audit_events where event = 'identity.unlinked'`).toHaveLength(0)
  })

  it('refuses to unlink single sign-on from an account with no password, even one with a passkey', async () => {
    const user = await testUser(db(), 'ssoonly', null)
    const cookie = await sessionCookie(db(), user.id)
    await linkIdentity(db(), { userId: user.id, issuer: ISSUER, subject: 'sub', email: null, via: 'account' })
    expect((await unlink(cookie)).headers.get('location')).toBe('/account?error=sso-last-way-in#sso')
    expect(await identitiesOf(db(), user.id)).toHaveLength(1)

    await raw`
      insert into passkeys (user_id, credential_id, public_key, backed_up, name)
      values (${user.id}, '\\x01', '\\x00', false, 'Phone')`
    expect((await unlink(cookie)).headers.get('location')).toBe('/account?error=sso-last-way-in#sso')
    expect(await identitiesOf(db(), user.id)).toHaveLength(1)
  })

  it('is not understood while single sign-on is off', async () => {
    config.oidc = null
    const { user, cookie } = await signedIn()
    await linkIdentity(db(), { userId: user.id, issuer: ISSUER, subject: 'sub', email: null, via: 'account' })
    expect((await unlink(cookie)).headers.get('location')).toBe('/account?error=invalid')
    expect(await identitiesOf(db(), user.id)).toHaveLength(1)
  })
})

describe('users.ts set-password', () => {
  const setPassword = (username: string) =>
    execFileSync(process.execPath, ['scripts/db/users.ts', 'set-password', username], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: 'utf8',
    })

  it('turns two-step sign-in off, says so and records it', async () => {
    const user = await testUser(db(), 'locked-out', PASSWORD_HASH)
    await turnOnTwoStep(db(), user.id)
    expect(setPassword('locked-out')).toContain('Two-step sign-in was turned off.')
    expect(await twoStepState(db(), user.id)).toBeNull()
    const [event] = await raw`select detail from audit_events where event = 'two_step.disabled'`
    expect(event?.detail).toMatchObject({ via: 'users script' })
  })

  it('says nothing of it for an account without it', async () => {
    await testUser(db(), 'plain', PASSWORD_HASH)
    expect(setPassword('plain')).not.toContain('wo-step')
  })
})
