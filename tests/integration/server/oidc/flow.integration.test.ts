import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { getConfig, type OidcConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleAccount } from '~/server/account-actions'
import { sessionCookieName } from '~/server/auth'
import { checkCurrentPassword } from '~/server/current-password'
import { recordAttempt } from '~/server/login-attempts'
import { handleOidcCallback, handleOidcStart } from '~/server/oidc/flow'
import { findIdentity, linkIdentity } from '~/server/oidc/store'
import { handleAddOptions } from '~/server/passkeys/actions'
import { hashPassword } from '~/server/passwords'
import { OIDC_START_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession, findSession, isReauthenticated } from '~/server/sessions'
import { createUser, findUserById, type User } from '~/server/users'
import {
  authorize,
  oidcStubFetch,
  oidcStubState,
  resetOidcStub,
  STUB_CLIENT_ID,
  STUB_ISSUER,
} from '../../../stubs/oidc-stub'
import { brokenPool } from '../../../support/server/broken-db'
import { it, raw } from '../../../support/server/db-test'
import { viaProxy } from '../../../support/server/requests'
import { turnOnTwoStep } from '../../../support/server/two-step'

const config = getConfig()
const origin = config.appOrigin
const sessionName = sessionCookieName()
const stateName = config.cookieSecure ? '__Host-oidc' : 'oidc'
const IP = '203.0.113.9'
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

beforeEach(() => {
  config.oidc = { ...OIDC }
  resetOidcStub()
})
afterAll(async () => {
  config.oidc = null
  await closeDb()
})

/** The password of every account `signedIn` makes, which linking asks for again. */
const PASSWORD = 'a long enough password for tests'
let passwordHash = ''
beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD)
})

async function signedIn(username = 'ann'): Promise<{ user: User; cookie: string }> {
  const user = await createUser(getDb(), username, passwordHash, 'member')
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${sessionName}=${token}` }
}

const options = { fetch: oidcStubFetch }

const start = (form: Record<string, string>, cookie: string | null = null, headers: Record<string, string> = {}) =>
  handleOidcStart(
    viaProxy(
      new Request(`${origin}/oidc/start`, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/x-www-form-urlencoded',
          'x-real-ip': IP,
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body: new URLSearchParams(form),
      }),
    ),
    options,
  )

const callback = (query: string, cookie: string | null, headers: Record<string, string> = {}) =>
  handleOidcCallback(
    viaProxy(
      new Request(`${origin}/oidc/callback?${query}`, {
        headers: { 'x-real-ip': IP, ...(cookie ? { cookie } : {}), ...headers },
      }),
    ),
    options,
  )

/** The `name=value` of the cookie called `name` that `response` sets. */
function setCookie(response: Response, name: string): string | undefined {
  return response.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
}

/** Starts a trip to the stub and has it answer: the query the provider sends back, and the browser's state cookie. */
async function toProvider(form: Record<string, string>, cookie: string | null = null) {
  const started = await start(form, cookie)
  expect(started.status).toBe(303)
  const stateCookie = setCookie(started, stateName) ?? ''
  const { code, state, params } = authorize(started.headers.get('location') ?? '')
  return { code, state, params, stateCookie, query: new URLSearchParams({ code, state }).toString() }
}

const both = (...cookies: (string | null)[]) => cookies.filter(Boolean).join('; ')

const events = async (event: string) =>
  (
    await raw<{ user_id: string | null; detail: Record<string, unknown> }[]>`
      select user_id, detail from audit_events where event = ${event} order by id`
  ).map((e) => ({ userId: e.user_id === null ? null : Number(e.user_id), detail: e.detail }))

const sessions = async () => (await raw<{ n: string }[]>`select count(*) as n from sessions`)[0]?.n

async function linked(username = 'ann', subject = 'sub-1') {
  const user = await createUser(getDb(), username, 'hash', 'member')
  await linkIdentity(getDb(), { userId: user.id, issuer: STUB_ISSUER, subject, email: null, via: 'account' })
  return user
}

describe('starting', () => {
  it('sends the browser to the provider with PKCE, a state and a nonce, and binds the state to it by a cookie', async () => {
    const started = await start({ intent: 'sign-in', next: '/library/1' })
    expect(started.status).toBe(303)
    expect(started.headers.get('cache-control')).toBe('private, no-store')
    const location = new URL(started.headers.get('location') ?? '')
    expect(`${location.origin}${location.pathname}`).toBe(`${STUB_ISSUER}/authorize`)
    expect(location.searchParams.get('redirect_uri')).toBe(`${origin}/oidc/callback`)
    expect(location.searchParams.get('scope')).toBe('openid email profile')
    const cookie = started.headers.getSetCookie()[0] ?? ''
    expect(cookie).toMatch(new RegExp(`^${stateName}=${location.searchParams.get('state')};`))
    expect(cookie).toContain('HttpOnly')
    expect(await raw`select intent, user_id, next from oidc_states`).toEqual([
      { intent: 'sign-in', user_id: null, next: '/library/1' },
    ])
  })

  it('refuses a cross-site form', async () => {
    expect((await start({ intent: 'sign-in' }, null, { origin: 'https://evil.test' })).status).toBe(403)
    expect(await raw`select 1 from oidc_states`).toHaveLength(0)
  })

  it('sends an unknown intent back to sign in, failed', async () => {
    const started = await start({ intent: 'logout' })
    expect(started.headers.get('location')).toBe('/login?error=sso-failed')
  })

  it('needs a session to link, and keeps its user', async () => {
    expect((await start({ intent: 'link', current: PASSWORD })).headers.get('location')).toBe('/login?next=%2Faccount')
    const { user, cookie } = await signedIn()
    expect((await start({ intent: 'link', current: PASSWORD }, cookie)).status).toBe(303)
    expect(await raw`select intent, user_id, next from oidc_states`).toEqual([
      { intent: 'link', user_id: String(user.id), next: '/account' },
    ])
  })

  it('keeps a safe next only', async () => {
    await start({ intent: 'sign-in', next: 'https://evil.test/' })
    expect(await raw`select next from oidc_states`).toEqual([{ next: '/library' }])
  })

  it(`allows ${OIDC_START_LIMIT.max} starts per IP in 15 minutes`, async () => {
    for (let i = 0; i < OIDC_START_LIMIT.max; i++) expect((await start({ intent: 'sign-in' })).status).toBe(303)
    expect((await start({ intent: 'sign-in' })).headers.get('location')).toBe('/login?error=unavailable')
    expect((await start({ intent: 'sign-in' }, null, { 'x-real-ip': '198.51.100.1' })).status).toBe(303)
  })

  it('says unavailable when the provider can’t be reached, on the page the reader came from', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    config.oidc = { ...OIDC, issuer: 'https://down.test' }
    expect((await start({ intent: 'sign-in' })).headers.get('location')).toBe('/login?error=unavailable')
    const { cookie } = await signedIn()
    expect((await start({ intent: 'link', current: PASSWORD }, cookie)).headers.get('location')).toBe(
      '/account?error=unavailable#sso',
    )
    expect(await raw`select 1 from oidc_states`).toHaveLength(0)
  })
})

describe('signing in', () => {
  it('starts a session for a linked identity, and records it as by oidc', async () => {
    const ann = await linked()
    const trip = await toProvider({ intent: 'sign-in', next: '/library/1' })
    const response = await callback(trip.query, trip.stateCookie)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/library/1')
    const session = setCookie(response, sessionName)?.split('=')[1] ?? ''
    expect((await findSession(getDb(), hashToken(session)))?.userId).toBe(ann.id)
    expect(response.headers.getSetCookie().some((c) => c.startsWith(`${stateName}=;`))).toBe(true)
    expect(await events('login.succeeded')).toEqual([{ userId: ann.id, detail: { via: 'oidc' } }])
    expect((await findIdentity(getDb(), STUB_ISSUER, 'sub-1'))?.lastUsedAt).toBeInstanceOf(Date)
    expect(await raw`select succeeded from login_attempts`).toEqual([{ succeeded: true }])
  })

  it('asks for no code from an account with two-step sign-in on', async () => {
    const ann = await linked()
    await turnOnTwoStep(getDb(), ann.id)
    const trip = await toProvider({ intent: 'sign-in', next: '/library/1' })
    const response = await callback(trip.query, trip.stateCookie)
    expect(response.headers.get('location')).toBe('/library/1')
    expect(setCookie(response, sessionName)).toBeDefined()
  })

  it('works with a confidential client, which authenticates with its secret', async () => {
    config.oidc = { ...OIDC, clientSecret: 'stub-secret' }
    oidcStubState.clientSecret = 'stub-secret'
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/library')
  })

  it('refuses an identity no account is linked to', async () => {
    const trip = await toProvider({ intent: 'sign-in' })
    const response = await callback(trip.query, trip.stateCookie)
    expect(response.headers.get('location')).toBe('/login?error=sso-unlinked')
    expect(setCookie(response, sessionName)).toBeUndefined()
    expect(await events('login.failed')).toEqual([{ userId: null, detail: { reason: 'unlinked', via: 'oidc' } }])
  })

  it('refuses a disabled account', async () => {
    const ann = await linked()
    await raw`update users set disabled_at = now() where id = ${ann.id}`
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/login?error=sso-failed')
    expect(await events('login.failed')).toEqual([
      { userId: ann.id, detail: { username: 'ann', reason: 'disabled', via: 'oidc' } },
    ])
    expect(await sessions()).toBe('0')
  })

  it('reads the email from UserInfo when the ID token has none', async () => {
    await linked()
    oidcStubState.fault = 'no-email-in-token'
    oidcStubState.claims = { sub: 'sub-1', email: 'ann@idp.test', email_verified: true }
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/library')
    expect(oidcStubState.requests).toContain('GET /userinfo')
  })

  it('stops at an IP blocked by failed sign-ins, before asking the provider', async () => {
    await linked()
    for (let i = 0; i < 30; i++) await recordAttempt(getDb(), { username: `name-${i}`, ip: IP, succeeded: false })
    const trip = await toProvider({ intent: 'sign-in' })
    oidcStubState.requests = []
    const response = await callback(trip.query, trip.stateCookie)
    expect(response.headers.get('location')).toBe('/login?error=unavailable')
    expect(oidcStubState.requests).toEqual([])
    expect(await events('login.locked')).toEqual([{ userId: null, detail: { reason: 'ip blocked', via: 'oidc' } }])
    expect(await sessions()).toBe('0')
  })

  it('counts refusals towards the IP’s block', async () => {
    for (let i = 0; i < 30; i++) {
      const trip = await toProvider({ intent: 'sign-in' })
      expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/login?error=sso-unlinked')
    }
    await linked()
    await raw`delete from oidc_states`
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/login?error=unavailable')
  })
})

describe('refusing a callback that doesn’t check out', () => {
  const refusedWithoutSession = async (response: Response) => {
    expect(response.headers.get('location')).toBe('/login?error=sso-failed')
    expect(setCookie(response, sessionName)).toBeUndefined()
    expect(response.headers.getSetCookie().some((c) => c.startsWith(`${stateName}=;`))).toBe(true)
    expect(await sessions()).toBe('0')
  }

  it('a state used before', async () => {
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/library')
    await raw`delete from sessions`
    await refusedWithoutSession(await callback(trip.query, trip.stateCookie))
  })

  it('a missing or different state cookie', async () => {
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    await refusedWithoutSession(await callback(trip.query, null))
    await refusedWithoutSession(await callback(trip.query, `${stateName}=${'x'.repeat(43)}`))
    const other = await toProvider({ intent: 'sign-in' })
    await refusedWithoutSession(await callback(trip.query, other.stateCookie))
  })

  it('a state that has expired', async () => {
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    await raw`update oidc_states set expires_at = now() - interval '1 second'`
    await refusedWithoutSession(await callback(trip.query, trip.stateCookie))
  })

  for (const fault of ['wrong-nonce', 'wrong-audience', 'expired', 'bad-signature', 'error'] as const)
    it(`an ID token or answer that fails its checks: ${fault}`, async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      await linked()
      const trip = await toProvider({ intent: 'sign-in' })
      oidcStubState.fault = fault
      await refusedWithoutSession(await callback(trip.query, trip.stateCookie))
      expect(await events('login.succeeded')).toEqual([])
      const logged = errors.mock.calls.flat().join(' ')
      expect(logged).not.toContain(trip.code)
    })

  it('the provider’s own error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    const query = new URLSearchParams({ error: 'access_denied', state: trip.state }).toString()
    await refusedWithoutSession(await callback(query, trip.stateCookie))
  })

  it('a callback without a state', async () => {
    await refusedWithoutSession(await callback('code=abc', `${stateName}=abc`))
  })

  it('says unavailable when the provider can’t be reached for the exchange', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await linked()
    const trip = await toProvider({ intent: 'sign-in' })
    const tokenDown = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/token')) throw new TypeError('fetch failed')
      return oidcStubFetch(input, init)
    }) as typeof fetch
    const response = await handleOidcCallback(
      viaProxy(
        new Request(`${origin}/oidc/callback?${trip.query}`, {
          headers: { cookie: trip.stateCookie, 'x-real-ip': IP },
        }),
      ),
      { fetch: tokenDown },
    )
    expect(response.headers.get('location')).toBe('/login?error=unavailable')
    expect(await raw`select 1 from login_attempts`).toHaveLength(0)
  })

  it('fails when UserInfo answers with an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await linked()
    oidcStubState.fault = 'userinfo-down'
    const trip = await toProvider({ intent: 'sign-in' })
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/login?error=sso-failed')
  })
})

describe('linking', () => {
  it('links the provider’s identity to the signed-in account, and records it without tokens', async () => {
    const { user, cookie } = await signedIn()
    oidcStubState.claims = { sub: 'sub-ann', email: 'ann@idp.test', email_verified: true }
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    const response = await callback(trip.query, both(cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?status=sso-linked#sso')
    expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-ann')).toMatchObject({
      userId: user.id,
      email: 'ann@idp.test',
    })
    expect(await events('identity.linked')).toEqual([
      { userId: user.id, detail: { issuer: STUB_ISSUER, email: 'ann@idp.test', via: 'account' } },
    ])
    expect(setCookie(response, sessionName)).toBeUndefined()
  })

  it('asks for the current password before going to the provider', async () => {
    const { cookie } = await signedIn()
    for (const current of ['wrong password', '']) {
      const response = await start({ intent: 'link', current }, cookie)
      expect(response.headers.get('location')).toBe('/account?error=sso-current#sso')
      expect(setCookie(response, stateName)).toBeUndefined()
    }
    expect(await raw`select 1 from oidc_states`).toHaveLength(0)
    expect(oidcStubState.requests).toEqual([])
  })

  it('refuses an identity another account holds', async () => {
    await linked('bob', 'sub-1')
    const { user, cookie } = await signedIn()
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    const response = await callback(trip.query, both(cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?error=sso-taken#sso')
    expect((await findIdentity(getDb(), STUB_ISSUER, 'sub-1'))?.username).toBe('bob')
    expect(await raw`select 1 from user_identities where user_id = ${user.id}`).toHaveLength(0)
  })

  it('refuses a second identity from the same provider', async () => {
    const { user, cookie } = await signedIn()
    await linkIdentity(getDb(), { userId: user.id, issuer: STUB_ISSUER, subject: 'older', email: null, via: 'account' })
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    const response = await callback(trip.query, both(cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?error=sso-failed#sso')
  })

  it('refuses a link finished by another account’s session, so no one can be made to link', async () => {
    const ann = await signedIn('ann')
    const bob = await signedIn('bob')
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, ann.cookie)
    const response = await callback(trip.query, both(bob.cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?error=sso-failed#sso')
    expect(await raw`select 1 from user_identities`).toHaveLength(0)
  })

  it('refuses a link finished after signing out', async () => {
    const { cookie } = await signedIn()
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    const response = await callback(trip.query, trip.stateCookie)
    expect(response.headers.get('location')).toBe('/login?error=sso-failed')
    expect(await raw`select 1 from user_identities`).toHaveLength(0)
  })

  it('sends a link’s failure back to the account page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cookie } = await signedIn()
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    oidcStubState.fault = 'wrong-nonce'
    const response = await callback(trip.query, both(cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?error=sso-failed#sso')
  })
})

describe('with single sign-on off', () => {
  it('answers 404 on both routes', async () => {
    config.oidc = null
    expect((await start({ intent: 'sign-in' })).status).toBe(404)
    expect((await callback('code=a&state=b', `${stateName}=b`)).status).toBe(404)
  })
})

describe('when the database fails', () => {
  it('says unavailable, on starting and on the way back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const trip = await toProvider({ intent: 'sign-in' })
    vi.mocked(getDb).mockReturnValueOnce(brokenPool)
    expect((await start({ intent: 'sign-in' })).headers.get('location')).toBe('/login?error=unavailable')
    vi.mocked(getDb).mockReturnValueOnce(brokenPool)
    expect((await callback(trip.query, trip.stateCookie)).headers.get('location')).toBe('/login?error=unavailable')
  })
})

describe('a first sign-in that no account is linked to', () => {
  async function withEmail(username: string, email: string | null, verified = true) {
    const user = await createUser(getDb(), username, 'hash', 'member')
    await raw`
      update users set email = ${email}, email_verified_at = ${verified ? new Date() : null} where id = ${user.id}`
    return user
  }

  async function signInAs(claims: typeof oidcStubState.claims) {
    oidcStubState.claims = claims
    const trip = await toProvider({ intent: 'sign-in', next: '/library/1' })
    return callback(trip.query, trip.stateCookie)
  }

  const verified = { sub: 'sub-new', email: 'Ada@Example.org', email_verified: true }

  describe('with OIDC_LINK_BY_EMAIL', () => {
    beforeEach(() => {
      config.oidc = { ...OIDC, linkByEmail: true }
    })

    it('links the one enabled account whose confirmed address matches the verified email, and signs in', async () => {
      const ada = await withEmail('ada', 'ada@example.org')
      const response = await signInAs(verified)
      expect(response.headers.get('location')).toBe('/library/1')
      expect(setCookie(response, sessionName)).toBeDefined()
      expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-new')).toMatchObject({ userId: ada.id })
      expect(await events('identity.linked')).toEqual([
        { userId: ada.id, detail: { issuer: STUB_ISSUER, email: 'Ada@Example.org', via: 'email' } },
      ])
      expect(await events('login.succeeded')).toEqual([{ userId: ada.id, detail: { via: 'oidc' } }])
    })

    it('doesn’t trust an email the provider hasn’t verified', async () => {
      await withEmail('ada', 'ada@example.org')
      for (const email_verified of [false, 'true', undefined]) {
        const response = await signInAs({ ...verified, email_verified })
        expect(response.headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
      }
      expect(await raw`select 1 from user_identities`).toHaveLength(0)
    })

    it('links neither of two accounts that share the address', async () => {
      await withEmail('ada', 'ada@example.org')
      await withEmail('bea', 'ADA@example.org')
      expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
      expect(await raw`select 1 from user_identities`).toHaveLength(0)
    })

    it('links neither, even when one of two sharing the address already has an identity here', async () => {
      const ada = await withEmail('ada', 'ada@example.org')
      await withEmail('bea', 'ada@example.org')
      await linkIdentity(getDb(), {
        userId: ada.id,
        issuer: STUB_ISSUER,
        subject: 'ada-sub',
        email: null,
        via: 'account',
      })
      expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
      expect(await raw`select 1 from user_identities`).toHaveLength(1)
    })

    it('never links an admin or auditor by email, records the refusal, and makes no account instead', async () => {
      config.oidc = { ...OIDC, linkByEmail: true, newAccounts: true }
      for (const role of ['admin', 'auditor'] as const) {
        await raw`delete from users`
        await raw`delete from oidc_states`
        const held = await withEmail('ada', 'ada@example.org')
        await raw`update users set role = ${role} where id = ${held.id}`
        expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
        expect(await raw`select 1 from user_identities`).toHaveLength(0)
        expect(await raw`select username from users`).toEqual([{ username: 'ada' }])
        expect(await events('identity.link_refused')).toEqual([
          { userId: held.id, detail: { issuer: STUB_ISSUER, email: 'Ada@Example.org', reason: 'role' } },
        ])
        expect(await events('identity.linked')).toEqual([])
        await raw`delete from audit_events`
      }
    })

    it('still lets an admin link single sign-on from the account page, with their password', async () => {
      const { user, cookie } = await signedIn('ada')
      await raw`update users set role = 'admin', email = 'ada@example.org', email_verified_at = now()`
      oidcStubState.claims = verified
      const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
      const response = await callback(trip.query, both(cookie, trip.stateCookie))
      expect(response.headers.get('location')).toBe('/account?status=sso-linked#sso')
      expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-new')).toMatchObject({ userId: user.id, role: 'admin' })
      await raw`delete from oidc_states`
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
    })

    it('refuses a link made by email once its account may do more than a member, until linked with the password', async () => {
      const ada = await createUser(getDb(), 'ada', passwordHash, 'member')
      await raw`update users set email = 'ada@example.org', email_verified_at = now() where id = ${ada.id}`
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
      await raw`update users set role = 'admin' where id = ${ada.id}`
      await raw`delete from oidc_states`
      await raw`delete from audit_events`

      expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
      expect(await events('identity.link_refused')).toEqual([
        { userId: ada.id, detail: { issuer: STUB_ISSUER, email: 'Ada@Example.org', reason: 'role' } },
      ])
      expect(await events('login.succeeded')).toEqual([])

      const token = newSessionToken()
      await createSession(getDb(), { tokenHash: hashToken(token), userId: ada.id, ip: null, userAgent: 'test' })
      const cookie = `${sessionName}=${token}`
      await raw`delete from oidc_states`
      const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
      expect((await callback(trip.query, both(cookie, trip.stateCookie))).headers.get('location')).toBe(
        '/account?status=sso-linked#sso',
      )
      await raw`delete from oidc_states`
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
    })

    it('keeps signing in an account single sign-on made, once it is made an admin', async () => {
      config.oidc = { ...OIDC, linkByEmail: true, newAccounts: true }
      expect((await signInAs(verified)).headers.get('location')).toBe('/account?status=welcome')
      await raw`update users set role = 'admin'`
      await raw`delete from oidc_states`
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
    })

    it('doesn’t link an account that already has another identity from this provider', async () => {
      const ada = await withEmail('ada', 'ada@example.org')
      await linkIdentity(getDb(), {
        userId: ada.id,
        issuer: STUB_ISSUER,
        subject: 'ada-sub',
        email: null,
        via: 'account',
      })
      expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
    })

    it('doesn’t link a disabled account, or one whose address isn’t confirmed', async () => {
      const ada = await withEmail('ada', 'ada@example.org')
      await raw`update users set disabled_at = now() where id = ${ada.id}`
      await withEmail('bea', 'bea@example.org', false)
      expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
      const bea = { ...verified, email: 'bea@example.org' }
      expect((await signInAs(bea)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
    })
  })

  it('doesn’t link by email unless the operator turned it on', async () => {
    await withEmail('ada', 'ada@example.org')
    expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
  })

  describe('with OIDC_NEW_ACCOUNTS', () => {
    beforeEach(() => {
      config.oidc = { ...OIDC, newAccounts: true }
    })

    it('makes a member with no password, the verified email confirmed, links it and signs in', async () => {
      const response = await signInAs({ ...verified, preferred_username: 'Ada.L' })
      expect(response.headers.get('location')).toBe('/account?status=welcome')
      const session = setCookie(response, sessionName)?.split('=')[1] ?? ''
      const user = await findSession(getDb(), hashToken(session))
      expect(user).toMatchObject({ username: 'ada-l', role: 'member' })
      const [row] = await raw<{ password_hash: string | null; email: string | null; verified: boolean }[]>`
        select password_hash, email, email_verified_at is not null as verified from users`
      expect(row).toEqual({ password_hash: null, email: 'Ada@example.org', verified: true })
      expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-new')).toMatchObject({ username: 'ada-l' })
      expect(await events('user.created')).toEqual([
        { userId: user?.userId ?? 0, detail: { via: 'oidc', role: 'member', issuer: STUB_ISSUER } },
      ])
      expect(await events('login.succeeded')).toEqual([{ userId: user?.userId ?? 0, detail: { via: 'oidc' } }])
    })

    it('keeps no email the provider hasn’t verified', async () => {
      await signInAs({ ...verified, email_verified: false })
      expect(await raw`select username, email, email_verified_at from users`).toEqual([
        { username: 'ada', email: null, email_verified_at: null },
      ])
    })

    it('takes another username when the claim’s is taken', async () => {
      await createUser(getDb(), 'ada', 'hash', 'member')
      await signInAs({ sub: 'sub-new', preferred_username: 'ada' })
      expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-new')).toMatchObject({ username: 'ada-2' })
    })

    it('signs the same identity in to the account it made, the second time', async () => {
      await signInAs(verified)
      await raw`delete from oidc_states`
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
      expect(await raw`select 1 from users`).toHaveLength(1)
    })

    it('links by email first, when that is on too', async () => {
      config.oidc = { ...OIDC, newAccounts: true, linkByEmail: true }
      const ada = await withEmail('ada', 'ada@example.org')
      expect((await signInAs(verified)).headers.get('location')).toBe('/library/1')
      expect(await findIdentity(getDb(), STUB_ISSUER, 'sub-new')).toMatchObject({ userId: ada.id })
      expect(await raw`select 1 from users`).toHaveLength(1)
    })
  })

  it('makes no account unless the operator turned it on', async () => {
    expect((await signInAs(verified)).headers.get('location')).toBe('/login?error=sso-unlinked&next=%2Flibrary%2F1')
    expect(await raw`select 1 from users`).toHaveLength(0)
  })
})

describe('confirming with single sign-on', () => {
  /** An account single sign-on made: no password, linked to `subject`, signed in. */
  async function passwordless(username = 'ann', subject = 'sub-1') {
    const user = await createUser(getDb(), username, null, 'member')
    await linkIdentity(getDb(), { userId: user.id, issuer: STUB_ISSUER, subject, email: null, via: 'account' })
    const token = newSessionToken()
    const tokenHash = hashToken(token)
    await createSession(getDb(), { tokenHash, userId: user.id, ip: null, userAgent: 'test' })
    return { user, tokenHash, cookie: `${sessionName}=${token}` }
  }

  const confirmedAt = async (tokenHash: Buffer) =>
    (await raw<{ at: Date | null }[]>`select reauthenticated_at as at from sessions where token_hash = ${tokenHash}`)[0]
      ?.at ?? null

  async function confirm(cookie: string, next = '/account#delete') {
    const trip = await toProvider({ intent: 'confirm', next }, cookie)
    return { trip, back: await callback(trip.query, both(cookie, trip.stateCookie)) }
  }

  const deleteAccount = (cookie: string) =>
    handleAccount(
      new Request(`${origin}/account`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ intent: 'delete-account', current: '' }),
      }),
    )

  const recheck = async (tokenHash: Buffer, password = '') => {
    const session = await findSession(getDb(), tokenHash)
    if (!session) throw new Error('signed out')
    return checkCurrentPassword(getDb(), session, password, IP, 'email')
  }

  it('asks the provider for a fresh sign-in, then lets an account with no password delete itself', async () => {
    const { user, tokenHash, cookie } = await passwordless()
    const { trip, back } = await confirm(cookie)
    expect(trip.params.get('prompt')).toBe('login')
    expect(trip.params.get('max_age')).toBe('0')
    expect([back.status, back.headers.get('location')]).toEqual([303, '/account#delete'])
    expect(await confirmedAt(tokenHash)).toBeInstanceOf(Date)

    expect((await deleteAccount(cookie)).headers.get('location')).toBe('/login?status=account-deleted')
    expect(await findUserById(getDb(), user.id)).toBeNull()
  })

  it('refuses a sign-in in none of the allowed groups', async () => {
    config.oidc = { ...OIDC, allowedGroups: ['readers'] }
    const { tokenHash, cookie } = await passwordless()
    oidcStubState.claims = { sub: 'sub-1', groups: ['others'] }
    const { back } = await confirm(cookie)
    expect(back.headers.get('location')).toBe('/account?error=sso-not-allowed#sso')
    expect(await confirmedAt(tokenHash)).toBeNull()
  })

  it('lets an account with no password, once confirmed, start adding a passkey', async () => {
    const { cookie } = await passwordless()
    const askOptions = () =>
      handleAddOptions(
        new Request(`${origin}/account/passkeys/options`, {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ password: '' }),
        }),
      )
    expect((await askOptions()).status).toBe(400)
    await confirm(cookie, '/account#passkeys')
    expect((await askOptions()).status).toBe(200)
  })

  it('needs a session to start', async () => {
    expect((await start({ intent: 'confirm', next: '/account#delete' })).headers.get('location')).toBe(
      '/login?next=%2Faccount',
    )
    expect(await raw`select 1 from oidc_states`).toHaveLength(0)
  })

  it('refuses a sign-in at the provider more than 5 minutes old, or of no known time', async () => {
    const { tokenHash, cookie } = await passwordless()
    oidcStubState.claims = { sub: 'sub-1', auth_time: Math.floor(Date.now() / 1000) - 301 }
    expect((await confirm(cookie)).back.headers.get('location')).toBe('/account?error=sso-failed#sso')
    oidcStubState.claims = { sub: 'sub-1', auth_time: undefined }
    expect((await confirm(cookie)).back.headers.get('location')).toBe('/account?error=sso-failed#sso')
    expect(await confirmedAt(tokenHash)).toBeNull()
    expect((await deleteAccount(cookie)).headers.get('location')).toBe('/account?error=delete-current#delete')
  })

  it('refuses a sign-in by an identity that isn’t this account’s', async () => {
    const { tokenHash, cookie } = await passwordless('ann', 'sub-1')
    await linked('bob', 'sub-2')
    for (const sub of ['sub-2', 'sub-3']) {
      oidcStubState.claims = { sub }
      expect((await confirm(cookie)).back.headers.get('location')).toBe('/account?error=sso-failed#sso')
    }
    expect(await confirmedAt(tokenHash)).toBeNull()
  })

  it('covers one action, within 5 minutes', async () => {
    const { tokenHash, cookie } = await passwordless()
    expect(await isReauthenticated(getDb(), tokenHash)).toBe(false)
    await confirm(cookie)
    expect(await isReauthenticated(getDb(), tokenHash)).toBe(true)
    expect(await recheck(tokenHash)).toBe(true)
    expect(await isReauthenticated(getDb(), tokenHash)).toBe(false)
    expect(await recheck(tokenHash)).toBe(false)

    await confirm(cookie)
    await raw`update sessions set reauthenticated_at = now() - interval '301 seconds' where token_hash = ${tokenHash}`
    expect(await recheck(tokenHash)).toBe(false)
  })

  it('covers only the session that confirmed', async () => {
    const { user, cookie } = await passwordless()
    const other = hashToken(newSessionToken())
    await createSession(getDb(), { tokenHash: other, userId: user.id, ip: null, userAgent: 'test' })
    await confirm(cookie)
    expect(await recheck(other)).toBe(false)
  })

  it('still asks an account with a password for it', async () => {
    const { user, cookie } = await signedIn()
    await linkIdentity(getDb(), { userId: user.id, issuer: STUB_ISSUER, subject: 'sub-1', email: null, via: 'account' })
    await confirm(cookie)
    const tokenHash = hashToken(cookie.split('=')[1] ?? '')
    expect(await confirmedAt(tokenHash)).toBeInstanceOf(Date)
    expect(await recheck(tokenHash)).toBe(false)
  })
})

describe('groups', () => {
  const signIn = async () => {
    const trip = await toProvider({ intent: 'sign-in' })
    return callback(trip.query, trip.stateCookie)
  }
  const roleOf = async (username: string) =>
    (await raw<{ role: string }[]>`select role from users where username = ${username}`)[0]?.role

  it('refuse a reader in none of the allowed groups, linked or not, before any account is made', async () => {
    config.oidc = { ...OIDC, allowedGroups: ['readers'], newAccounts: true }
    const ann = await linked('ann', 'sub-1')
    oidcStubState.claims = { sub: 'sub-1', groups: ['others'] }
    const refused = await signIn()
    expect(refused.headers.get('location')).toBe('/login?error=sso-not-allowed')
    expect(setCookie(refused, sessionName)).toBeUndefined()

    oidcStubState.claims = { sub: 'sub-2', preferred_username: 'newcomer' }
    expect((await signIn()).headers.get('location')).toBe('/login?error=sso-not-allowed')
    expect(await raw`select 1 from users where username = 'newcomer'`).toHaveLength(0)
    expect(await events('login.failed')).toEqual([
      { userId: ann.id, detail: { username: 'ann', reason: 'group', via: 'oidc' } },
      { userId: null, detail: { reason: 'group', via: 'oidc' } },
    ])
    expect(await sessions()).toBe('0')
  })

  it('keep a reader in none of the allowed groups from linking', async () => {
    config.oidc = { ...OIDC, allowedGroups: ['readers'] }
    const { user, cookie } = await signedIn()
    oidcStubState.claims = { sub: 'sub-ann', groups: ['others'] }
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    const response = await callback(trip.query, both(cookie, trip.stateCookie))
    expect(response.headers.get('location')).toBe('/account?error=sso-not-allowed#sso')
    expect(await raw`select 1 from user_identities where user_id = ${user.id}`).toHaveLength(0)
  })

  it('let in a reader in an allowed group, read from UserInfo when the ID token has none', async () => {
    config.oidc = { ...OIDC, allowedGroups: ['readers'] }
    await linked()
    oidcStubState.claims = { sub: 'sub-1', email: 'ann@idp.test', email_verified: true }
    oidcStubState.userinfo = { groups: ['readers'] }
    expect((await signIn()).headers.get('location')).toBe('/library')
    expect(oidcStubState.requests).toContain('GET /userinfo')
  })

  it('make a reader in an admin group an admin, and a member once they leave it, recording each change', async () => {
    config.oidc = { ...OIDC, adminGroups: ['admins'] }
    await createUser(getDb(), 'boss', 'hash', 'admin')
    const ann = await linked()
    oidcStubState.claims = { sub: 'sub-1', groups: ['readers', 'admins'] }
    await signIn()
    expect(await roleOf('ann')).toBe('admin')
    oidcStubState.claims = { sub: 'sub-1', groups: ['readers'] }
    await signIn()
    expect(await roleOf('ann')).toBe('member')
    expect(await events('user.role_changed')).toEqual([
      { userId: ann.id, detail: { username: 'ann', from: 'member', to: 'admin', via: 'oidc' } },
      { userId: ann.id, detail: { username: 'ann', from: 'admin', to: 'member', via: 'oidc' } },
    ])
  })

  it('keep an auditor outside the admin groups an auditor, and make them an admin inside one (#147)', async () => {
    config.oidc = { ...OIDC, adminGroups: ['admins'] }
    await createUser(getDb(), 'boss', 'hash', 'admin')
    const ann = await linked()
    await raw`update users set role = 'auditor' where id = ${ann.id}`
    oidcStubState.claims = { sub: 'sub-1', groups: ['readers'] }
    await signIn()
    expect(await roleOf('ann')).toBe('auditor')
    expect(await events('user.role_changed')).toEqual([])
    oidcStubState.claims = { sub: 'sub-1', groups: ['admins'] }
    await signIn()
    expect(await roleOf('ann')).toBe('admin')
  })

  it('never demote the last enabled admin, and log that it was kept', async () => {
    config.oidc = { ...OIDC, adminGroups: ['admins'] }
    const ann = await createUser(getDb(), 'ann', 'hash', 'admin')
    await linkIdentity(getDb(), { userId: ann.id, issuer: STUB_ISSUER, subject: 'sub-1', email: null, via: 'account' })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    oidcStubState.claims = { sub: 'sub-1', groups: [] }
    expect((await signIn()).headers.get('location')).toBe('/library')
    expect(await roleOf('ann')).toBe('admin')
    expect(await events('user.role_changed')).toEqual([])
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('kept the last enabled admin'))
  })

  it('leave roles alone without admin groups, and change them only at sign-in', async () => {
    const boss = await createUser(getDb(), 'boss', 'hash', 'admin')
    await linkIdentity(getDb(), { userId: boss.id, issuer: STUB_ISSUER, subject: 'sub-1', email: null, via: 'account' })
    await createUser(getDb(), 'other', 'hash', 'admin')
    oidcStubState.claims = { sub: 'sub-1', groups: [] }
    await signIn()
    expect(await roleOf('boss')).toBe('admin')

    config.oidc = { ...OIDC, adminGroups: ['admins'] }
    const { user, cookie } = await signedIn('ann')
    oidcStubState.claims = { sub: 'sub-9', groups: ['admins'] }
    const trip = await toProvider({ intent: 'link', current: PASSWORD }, cookie)
    await callback(trip.query, both(cookie, trip.stateCookie))
    expect((await findIdentity(getDb(), STUB_ISSUER, 'sub-9'))?.userId).toBe(user.id)
    expect(await roleOf('ann')).toBe('member')
  })
})
