import { afterAll, describe, expect, vi } from 'vitest'
import { endedDetail, endUserAccess } from '~/server/access-tokens/store'
import { handleApiShelves } from '~/server/api/v1/shelves'
import { handleMe } from '~/server/auth'
import { closeDb, getDb } from '~/server/db'
import { handleMcp } from '~/server/mcp/handler'
import { endApp, findAppToken, listApps, MAX_CONNECTED_APPS, sweepApps } from '~/server/oauth/store'
import { handleRevoke, handleToken } from '~/server/oauth/token'
import { OAUTH_REFRESH_LIMIT } from '~/server/rate-limit'
import { hashToken } from '~/server/security'
import { get, origin } from '../../../support/server/api'
import { it, raw } from '../../../support/server/db-test'
import { allowedApp, askToken, CLIENT_ID, codeGrant, connectedApp, formPost } from '../../../support/server/oauth'
import { fillPace } from '../../../support/server/pace'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const refreshGrant = (token: string) => ({
  grant_type: 'refresh_token',
  refresh_token: token,
  client_id: CLIENT_ID,
})
const REFUSED = [400, { error: 'invalid_grant' }]
const appCount = async (userId: number) => (await raw`select 1 from connected_apps where user_id = ${userId}`).length
const ended = (userId: number) =>
  raw<{ detail: Record<string, unknown> }[]>`
    select detail from audit_events where user_id = ${userId} and event = 'connected_app.removed' order by id`.then(
    (rows) => rows.map((row) => row.detail),
  )

/** Makes the token of this kind look `seconds` older than it is. */
const age = (token: string, seconds: number) => raw`
  update oauth_tokens set expires_at = expires_at - make_interval(secs => ${seconds}),
    used_at = used_at - make_interval(secs => ${seconds})
  where token_hash = ${hashToken(token)}`

/** Whether a token is let in to the MCP endpoint. */
async function worksAtMcp(token: string): Promise<boolean> {
  const response = await handleMcp(
    new Request(`${origin}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
  )
  if (response.status === 200) return true
  expect(response.status).toBe(401)
  return false
}

describe('POST /oauth/token with a code', () => {
  it('answers an access and a refresh token once, kept only as hashes, and the app is connected', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id, { scope: 'write' })
    expect(await listApps(db(), reader.id)).toEqual([])
    const response = await handleToken(formPost('/oauth/token', codeGrant(app)))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    const body = (await response.json()) as { access_token: string; refresh_token: string }
    expect(body).toEqual({
      access_token: expect.stringMatching(/^folio_oa_[A-Za-z0-9_-]{43}$/),
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: expect.stringMatching(/^folio_or_[A-Za-z0-9_-]{43}$/),
      scope: 'read write',
    })
    expect(await listApps(db(), reader.id)).toEqual([
      {
        id: app.id,
        clientId: CLIENT_ID,
        name: 'Claude',
        scope: 'write',
        connectedAt: expect.any(Date),
        lastUsedAt: null,
      },
    ])
    const stored = await raw`select encode(token_hash, 'hex') as hash, kind from oauth_tokens order by kind`
    expect(stored.map((row) => [row.kind, row.hash])).toEqual([
      ['access', hashToken(body.access_token).toString('hex')],
      ['code', hashToken(app.code).toString('hex')],
      ['refresh', hashToken(body.refresh_token).toString('hex')],
    ])
    expect(await worksAtMcp(body.access_token)).toBe(true)
  })

  it('refuses a wrong verifier, redirect or client, and leaves the code to the app it was made for', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    const good = codeGrant(app)
    for (const wrong of [
      { code_verifier: 'v'.repeat(43) },
      { redirect_uri: 'https://claude.ai/elsewhere' },
      { client_id: 'https://evil.example/client' },
      { code: `folio_oc_${'c'.repeat(43)}` },
      { code: 'nonsense' },
    ])
      expect(await askToken({ ...good, ...wrong }), JSON.stringify(wrong)).toEqual(REFUSED)
    expect((await askToken(good))[0]).toBe(200)
  })

  it('takes a code with no redirect_uri, as OAuth 2.1 sends one, since the verifier binds it', async () => {
    const reader = await newReader(db())
    const { redirect_uri: _, ...grant } = codeGrant(await allowedApp(reader.id))
    expect((await askToken(grant))[0]).toBe(200)
  })

  it('refuses a code after two minutes', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    await age(app.code, 119)
    expect((await raw`select 1 from oauth_tokens where expires_at > now()`).length).toBe(1)
    await age(app.code, 1)
    expect(await askToken(codeGrant(app))).toEqual(REFUSED)
    expect(await listApps(db(), reader.id)).toEqual([])
  })

  it('ends the connection when a code is used twice, with the tokens it gave', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    const [, tokens] = await askToken(codeGrant(app))
    expect(await askToken(codeGrant(app))).toEqual(REFUSED)
    expect(await worksAtMcp(tokens.access_token as string)).toBe(false)
    expect(await askToken(refreshGrant(tokens.refresh_token as string))).toEqual(REFUSED)
    expect(await ended(reader.id)).toEqual([{ id: app.id, name: 'Claude', client: 'claude.ai', via: 'reused code' }])
  })

  it('gives one code to one of two requests at once, and ends the connection for the other', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    const answers = await Promise.all([askToken(codeGrant(app)), askToken(codeGrant(app))])
    expect(answers.map(([status]) => status).sort()).toEqual([200, 400])
    expect(await appCount(reader.id)).toBe(0)
  })

  it('refuses a disabled reader’s code', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    await raw`update users set disabled_at = now() where id = ${reader.id}`
    expect(await askToken(codeGrant(app))).toEqual(REFUSED)
  })

  it('redeems whatever Origin the request carries: it holds the code and its verifier', async () => {
    const reader = await newReader(db())
    for (const from of ['https://claude.ai', 'https://evil.example', null]) {
      const response = await handleToken(
        formPost('/oauth/token', codeGrant(await allowedApp(reader.id)), from === null ? {} : { origin: from }),
      )
      expect(response.status, String(from)).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    }
  })

  it('ends the longest unused connection past the most a reader may have, and nobody else’s', async () => {
    const reader = await newReader(db())
    const other = await newReader(db())
    const theirs = await connectedApp(other.id)
    const ids: string[] = []
    for (let i = 0; i < MAX_CONNECTED_APPS; i++) ids.push((await connectedApp(reader.id)).id)
    for (const [i, id] of ids.entries())
      await raw`update connected_apps set connected_at = now() - make_interval(days => ${i + 1}) where id = ${id}`
    /** The first connected, the last id, was used today, so the one connected next is the longest unused. */
    await raw`update connected_apps set last_used_at = now() where id = ${ids.at(-1) as string}`
    const waiting = await allowedApp(reader.id)
    expect(await appCount(reader.id)).toBe(MAX_CONNECTED_APPS + 1)
    expect((await askToken(codeGrant(waiting)))[0]).toBe(200)
    const left = (await listApps(db(), reader.id)).map((app) => app.id)
    expect(left).toHaveLength(MAX_CONNECTED_APPS)
    expect(left).toContain(waiting.id)
    expect(left).not.toContain(ids.at(-2))
    expect(await ended(reader.id)).toEqual([expect.objectContaining({ id: ids.at(-2), via: 'limit' })])
    expect((await listApps(db(), other.id)).map((app) => app.id)).toEqual([theirs.id])
  })
})

describe('POST /oauth/token with a refresh token', () => {
  it('answers a new pair each time, and the old access token works until it expires', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    const [status, next] = await askToken(refreshGrant(app.refreshToken))
    expect([status, next.scope]).toEqual([200, 'read'])
    expect(next.refresh_token).not.toBe(app.refreshToken)
    expect(await worksAtMcp(app.accessToken)).toBe(true)
    expect(await worksAtMcp(next.access_token as string)).toBe(true)
    await age(app.accessToken, 3600)
    expect(await worksAtMcp(app.accessToken)).toBe(false)
    expect((await askToken(refreshGrant(next.refresh_token as string)))[0]).toBe(200)
  })

  it('takes a used one again for 60 seconds, then ends the connection as stolen', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    const [, first] = await askToken(refreshGrant(app.refreshToken))
    await age(app.refreshToken, 50)
    const [status, again] = await askToken(refreshGrant(app.refreshToken))
    expect(status).toBe(200)
    expect(again.refresh_token).not.toBe(first.refresh_token)
    /** The grace runs from the first use, so using it in the grace doesn't make it longer. */
    await age(app.refreshToken, 11)
    expect(await askToken(refreshGrant(app.refreshToken))).toEqual(REFUSED)
    expect(await worksAtMcp(again.access_token as string)).toBe(false)
    expect(await askToken(refreshGrant(first.refresh_token as string))).toEqual(REFUSED)
    expect(await ended(reader.id)).toEqual([expect.objectContaining({ id: app.id, via: 'reused refresh token' })])
  })

  it('answers both of two refreshes at once', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    const answers = await Promise.all([
      askToken(refreshGrant(app.refreshToken)),
      askToken(refreshGrant(app.refreshToken)),
    ])
    expect(answers.map(([status]) => status)).toEqual([200, 200])
    for (const [, pair] of answers) expect(await worksAtMcp(pair.access_token as string)).toBe(true)
  })

  it('lets a connection refresh 60 times an hour, then says when to try again and leaves it as it is', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    const other = await connectedApp(reader.id)
    await fillPace('oauth-refresh', app.id, OAUTH_REFRESH_LIMIT.max - 1)
    const [status, next] = await askToken(refreshGrant(app.refreshToken))
    expect(status).toBe(200)
    const limited = await handleToken(formPost('/oauth/token', refreshGrant(next.refresh_token as string)))
    expect([limited.status, await limited.json()]).toEqual([429, { error: 'temporarily_unavailable' }])
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await worksAtMcp(next.access_token as string)).toBe(true)
    /** The refused one wasn't used, so it isn't taken as stolen once its minute would have passed. */
    const [unused] = await raw`
      select used_at from oauth_tokens where token_hash = ${hashToken(next.refresh_token as string)}`
    expect(unused?.used_at).toBeNull()
    expect((await askToken(refreshGrant(other.refreshToken)))[0]).toBe(200)
  })

  it('takes turns with a password reset when a stolen one is used, rather than one stopping the other', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    await askToken(refreshGrant(app.refreshToken))
    await age(app.refreshToken, 61)
    const reset = await raw.reserve()
    try {
      await reset`begin`
      await reset`select id from users where id = ${reader.id} for update`
      const reused = askToken(refreshGrant(app.refreshToken))
      /** Waits until the refresh waits for a lock the reset holds. */
      await vi.waitFor(async () =>
        expect(
          await db()`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
        ).not.toHaveLength(0),
      )
      await reset`delete from connected_apps where user_id = ${reader.id}`
      await reset`commit`
      expect(await reused).toEqual(REFUSED)
    } finally {
      await reset`rollback`
      reset.release()
    }
    expect(await appCount(reader.id)).toBe(0)
  })

  it('refuses one after 30 days, another client’s, an access token and a disabled reader’s', async () => {
    const reader = await newReader(db())
    const app = await connectedApp(reader.id)
    const other = { ...refreshGrant(app.refreshToken), client_id: 'https://evil.example/client' }
    expect(await askToken(other)).toEqual(REFUSED)
    expect(await askToken(refreshGrant(app.accessToken))).toEqual(REFUSED)
    await age(app.refreshToken, 30 * 86_400 - 60)
    await raw`update users set disabled_at = now() where id = ${reader.id}`
    expect(await askToken(refreshGrant(app.refreshToken))).toEqual(REFUSED)
    await raw`update users set disabled_at = null where id = ${reader.id}`
    await age(app.refreshToken, 60)
    expect(await askToken(refreshGrant(app.refreshToken))).toEqual(REFUSED)
  })
})

describe('a token request that isn’t one', () => {
  it('answers the error RFC 6749 and RFC 8707 name', async () => {
    const reader = await newReader(db())
    const app = await allowedApp(reader.id)
    const good = codeGrant(app)
    const { code: _, ...noCode } = good
    const { client_id: __, ...noClient } = good
    const { code_verifier: ___, ...noVerifier } = good
    for (const [fields, error] of [
      [{}, 'invalid_request'],
      [{ grant_type: 'password' }, 'unsupported_grant_type'],
      [{ grant_type: 'refresh_token' }, 'invalid_request'],
      [noCode, 'invalid_request'],
      [noClient, 'invalid_request'],
      [noVerifier, 'invalid_request'],
      [{ ...good, code_verifier: '' }, 'invalid_request'],
      [{ ...good, resource: 'https://other.example/api/mcp' }, 'invalid_target'],
      [{ ...good, resource: 'nonsense' }, 'invalid_target'],
      [[...Object.entries(good), ['code', 'twice']], 'invalid_request'],
    ] as [Record<string, string>, string][])
      expect(await askToken(fields), JSON.stringify(fields)).toEqual([400, { error }])
    expect((await askToken({ ...good, resource: `${origin}/api/mcp` }))[0]).toBe(200)
  })

  it('refuses a body that isn’t a form, or is too large', async () => {
    const reader = await newReader(db())
    const good = codeGrant(await allowedApp(reader.id))
    const json = new Request(`${origin}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(good),
    })
    for (const request of [json, formPost('/oauth/token', { ...good, padding: 'x'.repeat(17 * 1024) })]) {
      const response = await handleToken(request)
      expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_request' }])
    }
  })

  it('answers 500 server_error when the database fails, and logs it without the tokens', async () => {
    const reader = await newReader(db())
    const good = codeGrant(await allowedApp(reader.id))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`alter table oauth_tokens rename to oauth_tokens_away`
    try {
      expect(await askToken(good)).toEqual([500, { error: 'server_error' }])
      const revoked = await handleRevoke(formPost('/oauth/revoke', { token: good.code.replace('_oc_', '_oa_') }))
      expect(revoked.status).toBe(500)
    } finally {
      await raw`alter table oauth_tokens_away rename to oauth_tokens`
    }
    expect(errors).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(errors.mock.calls)).not.toContain(good.code)
  })
})

describe('POST /oauth/revoke', () => {
  it('ends the connection of either token, and answers 200 for one it doesn’t know', async () => {
    const reader = await newReader(db())
    for (const kind of ['accessToken', 'refreshToken'] as const) {
      const app = await connectedApp(reader.id)
      const response = await handleRevoke(formPost('/oauth/revoke', { token: app[kind], token_type_hint: 'whatever' }))
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(await worksAtMcp(app.accessToken)).toBe(false)
      expect((await ended(reader.id)).at(-1)).toMatchObject({ id: app.id, via: 'app' })
    }
    for (const token of [`folio_oa_${'x'.repeat(43)}`, 'nonsense'])
      expect((await handleRevoke(formPost('/oauth/revoke', { token }))).status).toBe(200)
    const none = await handleRevoke(formPost('/oauth/revoke', {}))
    expect([none.status, await none.json()]).toEqual([400, { error: 'invalid_request' }])
  })
})

describe('a connection', () => {
  it('reaches /api/mcp alone: its token is refused everywhere else', async () => {
    const reader = await newReader(db())
    const { accessToken } = await connectedApp(reader.id, { scope: 'write' })
    for (const response of [
      await handleMe(get('/api/me', { bearer: accessToken })),
      await handleApiShelves(get('/api/v1/shelves', { bearer: accessToken })),
    ]) {
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"')
    }
    expect(await worksAtMcp(accessToken)).toBe(true)
  })

  it('is refused for a disabled reader, and notes its use at most every 10 minutes', async () => {
    const reader = await newReader(db())
    const { id, accessToken } = await connectedApp(reader.id)
    const found = () => findAppToken(db(), hashToken(accessToken))
    expect(await found()).toMatchObject({ appId: id, userId: reader.id, username: reader.username, scope: 'read' })
    const usedAt = async () => (await listApps(db(), reader.id))[0]?.lastUsedAt
    const first = await usedAt()
    expect(first).toBeInstanceOf(Date)
    await found()
    expect(await usedAt()).toEqual(first)
    await raw`update connected_apps set last_used_at = now() - interval '11 minutes'`
    await found()
    expect((await usedAt())?.getTime()).toBeGreaterThanOrEqual(first?.getTime() ?? Number.NaN)
    await raw`update users set disabled_at = now() where id = ${reader.id}`
    expect(await found()).toBeNull()
  })

  it('ends with a password change, a reset or signing out everywhere, and says how many did', async () => {
    const reader = await newReader(db())
    const { id, accessToken } = await connectedApp(reader.id)
    const result = await endUserAccess(db(), reader.id, { via: 'password change', ip: '198.51.100.9' })
    expect(result).toEqual({ sessionsEnded: 0, tokensEnded: 0, opdsKeysEnded: 0, appsEnded: 1 })
    expect(endedDetail(result)).toEqual({ sessionsEnded: 0, appsEnded: 1 })
    expect(await worksAtMcp(accessToken)).toBe(false)
    expect(await ended(reader.id)).toEqual([{ id, name: 'Claude', client: 'claude.ai', via: 'password change' }])
  })

  it('is ended by its own reader alone', async () => {
    const reader = await newReader(db())
    const other = await newReader(db())
    const { id } = await connectedApp(reader.id)
    expect(await endApp(db(), other.id, id, null)).toBeNull()
    expect(await endApp(db(), reader.id, 'nonsense', null)).toBeNull()
    expect(await endApp(db(), reader.id, id, null)).toBe('Claude')
    expect(await listApps(db(), reader.id)).toEqual([])
  })

  it('is swept once its tokens have all expired, with the approvals no app came for', async () => {
    const reader = await newReader(db())
    const live = await connectedApp(reader.id)
    const idle = await connectedApp(reader.id)
    const unused = await allowedApp(reader.id)
    await age(live.accessToken, 3600)
    await age(idle.accessToken, 3600)
    await age(idle.refreshToken, 30 * 86_400)
    await age(unused.code, 120)
    expect((await listApps(db(), reader.id)).map((app) => app.id)).toEqual([live.id])
    await raw`update oauth_tokens set expires_at = now() where kind = 'code'`
    await sweepApps(db())
    const rows = await raw<{ id: string }[]>`select id from connected_apps`
    expect(rows.map((row) => row.id)).toEqual([live.id])
    expect((await raw`select kind from oauth_tokens`).map((row) => row.kind)).toEqual(['refresh'])
    expect(await ended(reader.id)).toEqual([])
  })
})
