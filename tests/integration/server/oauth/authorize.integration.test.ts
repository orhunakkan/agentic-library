import type { ReservedSql } from 'postgres'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { handleLogin } from '~/server/account-actions'
import { getConfig, type OidcConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleMcp } from '~/server/mcp/handler'
import { type ConsentShown, handleConsent, showConsent } from '~/server/oauth/authorize'
import { forgetClients } from '~/server/oauth/client-document'
import { handleProtectedResource, handleServerMetadata } from '~/server/oauth/metadata'
import { listApps } from '~/server/oauth/store'
import { handleOidcCallback, handleOidcStart } from '~/server/oidc/flow'
import { linkIdentity } from '~/server/oidc/store'
import { hashPassword } from '~/server/passwords'
import { OAUTH_AUTHORIZE_LIMIT, USERNAME_LIMIT } from '~/server/rate-limit'
import { hashToken } from '~/server/security'
import { markReauthenticated } from '~/server/sessions'
import { handleSignInCode } from '~/server/totp/sign-in'
import { authorize, oidcStubFetch, resetOidcStub, STUB_CLIENT_ID, STUB_ISSUER } from '../../../stubs/oidc-stub'
import { it, raw } from '../../../support/server/db-test'
import { askToken, CLIENT_ID, pkce, REDIRECT_URI } from '../../../support/server/oauth'
import { fillPace } from '../../../support/server/pace'
import { turnOnTwoStep } from '../../../support/server/two-step'
import { sessionCookie, testUser } from '../../../support/server/users'

const PASSWORD = 'a long enough passphrase for tests'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }
const config = getConfig()
const origin = config.appOrigin
const CLI = 'https://claude.ai/oauth/claude-code-client-metadata'
const OIDC: OidcConfig = {
  issuer: STUB_ISSUER,
  clientId: STUB_CLIENT_ID,
  clientSecret: null,
  name: 'Stub ID',
  allowHttp: false,
  linkByEmail: false,
  newAccounts: false,
  groupsClaim: 'groups',
  adminGroups: [],
  allowedGroups: [],
}

/** Claude's two documents, as it serves them. */
const DOCUMENTS: Record<string, object> = {
  [CLIENT_ID]: { client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [REDIRECT_URI] },
  [CLI]: {
    client_id: CLI,
    client_name: 'Claude Code',
    redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    token_endpoint_auth_method: 'none',
  },
}
const documents = vi.fn<typeof globalThis.fetch>(async (input) => {
  const document = DOCUMENTS[String(input)]
  return document ? Response.json(document) : new Response('Not found', { status: 404 })
})
const options = { fetch: documents }

let userId: number
let cookie: string
beforeEach(async () => {
  forgetClients()
  documents.mockClear()
  resetOidcStub()
  config.oidc = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  userId = (await testUser(getDb(), 'ada', await hashPassword(PASSWORD, CHEAP))).id
  cookie = await sessionCookie(getDb(), userId)
})
afterAll(async () => {
  config.oidc = null
  await closeDb()
})

const { verifier, challenge } = pkce()

/** The query an app sends the reader with; `over` changes it, and leaves out what it makes null. */
function query(over: Record<string, string | null> = {}): string {
  const fields = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${origin}/api/mcp`,
    scope: 'read write',
    state: '0123',
    ...over,
  }
  return `?${new URLSearchParams(Object.entries(fields).filter((field): field is [string, string] => field[1] !== null))}`
}

const open = (search: string, as: string | null = cookie) =>
  showConsent(new Request(`${origin}/oauth/authorize${search}`, { headers: as ? { cookie: as } : {} }), options)

const post = (fields: Record<string, string>, { from = origin, as = cookie }: { from?: string; as?: string } = {}) =>
  handleConsent(
    new Request(`${origin}/oauth/authorize`, {
      method: 'POST',
      headers: { origin: from, cookie: as, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    }),
    options,
  )

const allow = (over: Record<string, string> = {}, search = query()) =>
  post({ intent: 'allow', request: search, scope: 'read', current: PASSWORD, ...over })

/** Where an answer sends the browser: its status, the address without its query, and the query. */
function sent(answer: Response | ConsentShown): [number, string, Record<string, string>] {
  if (!(answer instanceof Response)) throw new Error(`shows the page: ${JSON.stringify(answer)}`)
  const to = new URL(answer.headers.get('location') ?? '', origin)
  return [answer.status, `${to.origin}${to.pathname}`, Object.fromEntries(to.searchParams)]
}

/** The link a faulty request's page goes back to the app by: the address without its query, and the query. */
function wayBack(answer: Response | ConsentShown): [string, Record<string, string>] {
  if (answer instanceof Response || answer.kind !== 'fault') throw new Error('not the page of a faulty request')
  const to = new URL(answer.back)
  return [`${to.origin}${to.pathname}`, Object.fromEntries(to.searchParams)]
}

const asked = (answer: Response | ConsentShown) => {
  if (answer instanceof Response || answer.kind !== 'ask') throw new Error('not the consent page')
  return answer
}

const events = () =>
  raw<{ event: string; detail: Record<string, unknown> }[]>`
    select event, detail from audit_events where event like 'connected_app.%' order by id`

const initialize = (headers: Record<string, string>, method = 'tools/list') =>
  handleMcp(
    new Request(`${origin}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }),
    }),
  )

describe('an app that has only the server’s address', () => {
  it('finds its way from a 401 through consent to a tool call, and refreshes', async () => {
    const refused = await initialize({})
    expect(refused.status).toBe(401)
    const challengeText = refused.headers.get('www-authenticate') ?? ''
    const metadataAt = /resource_metadata="([^"]+)"/.exec(challengeText)?.[1]
    expect(metadataAt).toBe(`${origin}/.well-known/oauth-protected-resource/api/mcp`)
    const scope = /scope="([^"]+)"/.exec(challengeText)?.[1] ?? ''
    const resource = (await handleProtectedResource().json()) as { resource: string; authorization_servers: string[] }
    expect(resource.authorization_servers).toEqual([origin])
    const server = (await handleServerMetadata().json()) as { issuer: string; authorization_endpoint: string }

    const at = new URL(server.authorization_endpoint)
    at.search = query({ scope, resource: resource.resource })
    const page = asked(await showConsent(new Request(at, { headers: { cookie } }), options))
    expect(page).toEqual({
      kind: 'ask',
      request: at.search,
      clientId: CLIENT_ID,
      clientHost: 'claude.ai',
      name: 'Claude',
      returnHost: 'claude.ai',
      loopback: false,
      asksWrite: true,
      scope: 'read',
      username: 'ada',
      confirmation: null,
      problem: null,
    })
    const [status, back, answer] = sent(await allow({ request: page.request, scope: 'write' }))
    expect([status, back]).toEqual([303, REDIRECT_URI])
    expect(answer).toEqual({ code: expect.stringMatching(/^folio_oc_/), state: '0123', iss: server.issuer })

    const [, tokens] = await askToken({
      grant_type: 'authorization_code',
      code: answer.code as string,
      code_verifier: verifier,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource: resource.resource,
    })
    expect(tokens.scope).toBe('read write')
    const tools = await initialize({ authorization: `Bearer ${tokens.access_token}`, origin: 'https://claude.ai' })
    expect(tools.status).toBe(200)
    expect(await tools.text()).toContain('save_highlight')
    const [refreshed] = await askToken({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token as string,
      client_id: CLIENT_ID,
    })
    expect(refreshed).toBe(200)
    const [app] = await listApps(getDb(), userId)
    expect([...(await events())]).toEqual([
      { event: 'connected_app.added', detail: { id: app?.id, name: 'Claude', client: 'claude.ai', scope: 'write' } },
    ])
  })

  it('is told again where to look when its token is no good', async () => {
    const response = await initialize({ authorization: `Bearer folio_oa_${'x'.repeat(43)}` })
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="read write"`,
    )
  })
})

describe('the consent page', () => {
  it('offers reading alone to an app that didn’t ask to write, and never gives it more', async () => {
    for (const scope of ['read', 'profile', null])
      expect(asked(await open(query({ scope }))).asksWrite, String(scope)).toBe(false)
    const [, , answer] = sent(await allow({ request: query({ scope: 'read' }), scope: 'write' }))
    expect(answer.code).toBeDefined()
    expect(await raw`select scope from connected_apps`).toEqual([{ scope: 'read' }])
  })

  it('warns for an address on the reader’s own computer, on any port', async () => {
    for (const host of ['localhost:53123', '127.0.0.1:8080', 'localhost']) {
      const search = query({ client_id: CLI, redirect_uri: `http://${host}/callback` })
      expect(asked(await open(search))).toMatchObject({ loopback: true, returnHost: host, name: 'Claude Code' })
      expect(sent(await allow({}, search))[1]).toBe(`http://${host}/callback`)
    }
  })

  it('counts a missing resource as Folio’s', async () => {
    expect(asked(await open(query({ resource: null }))).kind).toBe('ask')
  })

  it('shows an error, and sends nobody anywhere, for an app or address it can’t trust', async () => {
    const untrusted: Record<string, string | null>[] = [
      { client_id: null },
      { client_id: 'claude' },
      { client_id: 'https://nowhere.example/client' },
      { redirect_uri: null },
      { redirect_uri: 'https://evil.example/callback' },
      { redirect_uri: `${REDIRECT_URI}?x=1` },
    ]
    for (const over of untrusted) {
      expect(await open(query(over)), JSON.stringify(over)).toEqual({ kind: 'error', problem: 'request' })
      expect(await allow({}, query(over))).toEqual({ kind: 'error', problem: 'request' })
    }
    const twice = `${query()}&redirect_uri=${encodeURIComponent('https://evil.example/')}`
    expect(await open(twice)).toEqual({ kind: 'error', problem: 'request' })
    expect(await raw`select 1 from connected_apps`).toHaveLength(0)
  })

  it('tells the reader of any other fault, with a way back that tells the app, and sends nobody on by itself', async () => {
    const faults: [Record<string, string | null>, string][] = [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ response_type: null }, 'unsupported_response_type'],
      [{ code_challenge: null }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge_method: null }, 'invalid_request'],
      [{ resource: 'https://other.example/api/mcp' }, 'invalid_target'],
    ]
    for (const [over, error] of faults) {
      const answer = await open(query(over))
      expect(answer, JSON.stringify(over)).toMatchObject({
        kind: 'fault',
        clientHost: 'claude.ai',
        returnHost: 'claude.ai',
      })
      expect(wayBack(answer)).toEqual([REDIRECT_URI, { error, state: '0123', iss: origin }])
    }
    const long = 's'.repeat(2001)
    expect(wayBack(await open(query({ state: long })))[1]).toEqual({
      error: 'invalid_request',
      state: long,
      iss: origin,
    })
    expect(wayBack(await open(`${query()}&state=again`))[1]).toMatchObject({ error: 'invalid_request' })
    expect(wayBack(await allow({}, query({ response_type: 'token' })))[1].error).toBe('unsupported_response_type')
  })

  it('keeps the state exactly, whatever it looks like, or leaves it out when there was none', async () => {
    for (const state of ['0123', '1e3', '12345678901234567890123', 'true', 'a b+c%20&d=é"', '{"a":1}'])
      expect(sent(await allow({}, query({ state })))[2].state).toBe(state)
    expect(sent(await allow({}, query({ state: null })))[2]).toEqual({ code: expect.any(String), iss: origin })
  })

  it('answers access_denied to Cancel, with no password and no connection', async () => {
    expect(sent(await post({ intent: 'cancel', request: query() }))).toEqual([
      303,
      REDIRECT_URI,
      { error: 'access_denied', state: '0123', iss: origin },
    ])
    expect(await raw`select 1 from connected_apps`).toHaveLength(0)
  })

  it('shows itself again for a wrong password, the choice kept, and for a locked username', async () => {
    expect(await allow({ current: 'wrong', scope: 'write' })).toMatchObject({
      kind: 'ask',
      problem: 'current',
      scope: 'write',
      request: query(),
    })
    for (let i = 1; i < USERNAME_LIMIT.max; i++) await allow({ current: 'wrong' })
    expect(await allow()).toMatchObject({ kind: 'ask', problem: 'locked' })
    expect(await raw`select 1 from connected_apps`).toHaveLength(0)
  })

  it('refuses a post from another site, and one that says neither Allow nor Cancel', async () => {
    const forged = await post(
      { intent: 'allow', request: query(), current: PASSWORD },
      { from: 'https://evil.example' },
    )
    expect(forged instanceof Response && forged.status).toBe(403)
    expect(await post({ request: query(), current: PASSWORD })).toEqual({ kind: 'error', problem: 'request' })
    expect(await raw`select 1 from connected_apps`).toHaveLength(0)
  })

  it('lets a reader open it 30 times in 15 minutes, then fetches nothing more', async () => {
    await fillPace('oauth-authorize', String(userId), OAUTH_AUTHORIZE_LIMIT.max - 1)
    expect(asked(await open(query())).kind).toBe('ask')
    forgetClients()
    documents.mockClear()
    expect(await open(query())).toEqual({ kind: 'error', problem: 'limited' })
    expect(await allow()).toEqual({ kind: 'error', problem: 'limited' })
    expect(documents).not.toHaveBeenCalled()
  })

  it('asks for the password, and no code, with two-step sign-in on', async () => {
    await turnOnTwoStep(getDb(), userId)
    expect(asked(await open(query())).confirmation).toBeNull()
    expect(sent(await allow())[2].code).toBeDefined()
  })

  it('says so when the database fails', async () => {
    await raw`alter table pace_events rename to pace_events_away`
    try {
      expect(await open(query())).toEqual({ kind: 'error', problem: 'unavailable' })
      expect(await allow()).toEqual({ kind: 'error', problem: 'unavailable' })
    } finally {
      await raw`alter table pace_events_away rename to pace_events`
    }
  })
})

describe('signing in on the way', () => {
  /** An address as a browser writes it in the sign-in page's own. */
  const nextOf = (response: Response | ConsentShown) => {
    if (!(response instanceof Response)) throw new Error('shows the page')
    const at = new URL(response.headers.get('location') ?? '', origin)
    expect([response.status, at.pathname]).toEqual([302, '/login'])
    return at.searchParams.get('next') ?? ''
  }

  const form = (path: string, fields: Record<string, string>, as = '') =>
    new Request(`${origin}${path}`, {
      method: 'POST',
      headers: { origin, cookie: as, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    })

  const cookieIn = (response: Response, name: string) =>
    response.headers
      .getSetCookie()
      .find((line) => line.split('=')[0]?.endsWith(name))
      ?.split(';')[0] ?? ''

  it('comes back with the same request after a password, and after a two-step code', async () => {
    const search = query({ state: `0123${'s'.repeat(1900)}` })
    const next = nextOf(await open(search, null))
    expect(next).toBe(`/oauth/authorize${search}`)
    const signedIn = await handleLogin(form('/login', { username: 'ada', password: PASSWORD, next }))
    expect(signedIn.headers.get('location')).toBe(next)

    const two = await turnOnTwoStep(getDb(), userId)
    const waiting = await handleLogin(form('/login', { username: 'ada', password: PASSWORD, next }))
    expect(waiting.headers.get('location')).toBe('/login-code')
    const coded = await handleSignInCode(form('/login-code', { code: two.code() }, cookieIn(waiting, 'sign-in-code')))
    expect(coded.headers.get('location')).toBe(next)
    const page = asked(await open(next.slice('/oauth/authorize'.length), cookieIn(coded, 'session')))
    expect(page.request).toBe(search)
  })

  it('comes back with the same request after single sign-on', async () => {
    config.oidc = { ...OIDC }
    const sso = await testUser(getDb(), 'sso', null)
    await linkIdentity(getDb(), { userId: sso.id, issuer: STUB_ISSUER, subject: 'sub-1', email: null, via: 'created' })
    const next = nextOf(await open(query({ state: `0123${'s'.repeat(1900)}` }), null))
    const started = await handleOidcStart(form('/oidc/start', { intent: 'sign-in', next }), { fetch: oidcStubFetch })
    const { code, state } = authorize(started.headers.get('location') ?? '')
    const back = await handleOidcCallback(
      new Request(`${origin}/oidc/callback?${new URLSearchParams({ code, state })}`, {
        headers: { cookie: cookieIn(started, 'oidc') },
      }),
      { fetch: oidcStubFetch },
    )
    expect(back.headers.get('location')).toBe(next)
  })

  it('refuses an Allow whose password was changed, or whose session was ended, while it was being checked', async () => {
    const changes = [
      (db: ReservedSql) => db`update users set password_changed_at = now() + interval '1 second' where id = ${userId}`,
      (db: ReservedSql) => db`delete from sessions where user_id = ${userId}`,
    ]
    for (const change of changes) {
      const holder = await raw.reserve()
      try {
        await holder`begin`
        await holder`select id from users where id = ${userId} for update`
        const allowing = allow()
        await vi.waitFor(async () =>
          expect(
            await getDb()`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%for no key update%'`,
          ).not.toHaveLength(0),
        )
        await change(holder)
        await holder`commit`
        expect(await allowing).toEqual({ kind: 'error', problem: 'request' })
      } finally {
        await holder`rollback`
        holder.release()
      }
    }
    expect(await raw`select 1 from connected_apps`).toHaveLength(0)
  })

  it('refuses an address too long to come back to, before sending anyone to sign in', async () => {
    const search = query({ state: 's'.repeat(4000) })
    for (const as of [null, cookie]) expect(await open(search, as)).toEqual({ kind: 'error', problem: 'too-long' })
    expect(await allow({}, search)).toEqual({ kind: 'error', problem: 'too-long' })
  })

  it('has a signed-out reader’s Allow start again from the app', async () => {
    const answer = await post({ intent: 'allow', request: query(), current: PASSWORD }, { as: '' })
    expect(sent(answer)).toEqual([303, `${origin}/login`, { next: '/oauth/authorize' }])
    expect(await open('')).toEqual({ kind: 'error', problem: 'request' })
  })

  it('has an account with no password confirm at its provider, once for each app', async () => {
    config.oidc = { ...OIDC }
    const sso = await testUser(getDb(), 'sso', null)
    await linkIdentity(getDb(), { userId: sso.id, issuer: STUB_ISSUER, subject: 'sub-1', email: null, via: 'created' })
    const as = await sessionCookie(getDb(), sso.id)
    const page = asked(await open(query(), as))
    expect(page.confirmation).toEqual({ name: 'Stub ID', confirmed: false })
    expect(await post({ intent: 'allow', request: query(), scope: 'read' }, { as })).toMatchObject({
      kind: 'ask',
      problem: 'current',
    })

    const next = `/oauth/authorize${query()}`
    const started = await handleOidcStart(form('/oidc/start', { intent: 'confirm', next }, as), {
      fetch: oidcStubFetch,
    })
    const { code, state } = authorize(started.headers.get('location') ?? '')
    const back = await handleOidcCallback(
      new Request(`${origin}/oidc/callback?${new URLSearchParams({ code, state })}`, {
        headers: { cookie: `${as}; ${cookieIn(started, 'oidc')}` },
      }),
      { fetch: oidcStubFetch },
    )
    expect(back.headers.get('location')).toBe(next)
    expect(asked(await open(query(), as)).confirmation).toEqual({ name: 'Stub ID', confirmed: true })
    /** A request that can't be allowed leaves the confirmation for one that can. */
    const faulty = await post({ intent: 'allow', request: query({ response_type: 'token' }) }, { as })
    expect(wayBack(faulty)[1].error).toBe('unsupported_response_type')
    const answer = await post({ intent: 'allow', request: query(), scope: 'read' }, { as })
    expect(sent(answer)[2].code).toBeDefined()
    expect(asked(await open(query(), as)).confirmation).toEqual({ name: 'Stub ID', confirmed: false })
  })

  it('says a server with no single sign-on has no way to confirm', async () => {
    const passkeyOnly = await testUser(getDb(), 'passkey', null)
    const as = await sessionCookie(getDb(), passkeyOnly.id)
    await markReauthenticated(getDb(), hashToken('another session'))
    expect(asked(await open(query(), as)).confirmation).toEqual({ name: null, confirmed: false })
  })
})
