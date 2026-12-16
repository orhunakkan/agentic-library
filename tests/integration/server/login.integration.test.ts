import { afterAll, describe, expect, vi } from 'vitest'
import { endUserAccess } from '~/server/access-tokens/store'
import { handleAccount, handleLogin, handleLogout } from '~/server/account-actions'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { checkCurrentPassword } from '~/server/current-password'
import { closeDb, getDb } from '~/server/db'
import { recordAttempt } from '~/server/login-attempts'
import { hashPassword, PARAMS, verifyPassword } from '~/server/passwords'
import { IP_LIMIT, USERNAME_CEILING, USERNAME_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession, findSession } from '~/server/sessions'
import { handleSignInCode } from '~/server/totp/sign-in'
import { beginSetup } from '~/server/totp/store'
import { createUser, findUserByUsername, setDisabled } from '~/server/users'
import { DEFAULT_AFTER_SIGN_IN } from '~/shared/lib/safe-next'
import { it, raw } from '../../support/server/db-test'
import { fromAddress, viaProxy } from '../../support/server/requests'
import { turnOnTwoStep } from '../../support/server/two-step'

const db = () => getDb()
const origin = getConfig().appOrigin
const secure = getConfig().cookieSecure
const cookieName = sessionCookieName(secure)
const PASSWORD = 'a long enough passphrase for tests'
const IP = '198.51.100.7'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }

afterAll(async () => {
  await closeDb()
})

async function newUser(username = 'reader', password = PASSWORD) {
  return createUser(db(), username, await hashPassword(password, CHEAP), 'member')
}

function formPost(
  path: string,
  body: Record<string, string>,
  { cookie, ip = IP, from = origin }: { cookie?: string; ip?: string; from?: string } = {},
): Request {
  return viaProxy(
    new Request(`${origin}${path}`, {
      method: 'POST',
      headers: {
        origin: from,
        'content-type': 'application/x-www-form-urlencoded',
        'x-real-ip': ip,
        'user-agent': 'login.integration.test',
        ...(cookie ? { cookie } : {}),
      },
      body: new URLSearchParams(body),
    }),
  )
}

const login = (body: Record<string, string>, options?: Parameters<typeof formPost>[2]) =>
  handleLogin(formPost('/login', body, options))

function tokenFrom(response: Response): string | undefined {
  const match = new RegExp(`^${cookieName}=([^;]*)`).exec(response.headers.get('set-cookie') ?? '')
  return match?.[1] || undefined
}

async function signedIn(username = 'reader') {
  const user = await newUser(username)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: IP, userAgent: 'test' })
  return { user, token, cookie: `${cookieName}=${token}` }
}

const sessionCount = async () => (await raw`select 1 from sessions`).count

const codeCookieName = secure ? '__Host-sign-in-code' : 'sign-in-code'

/** The cookie the code page posts back, from an answer that asks for a code. */
function codeCookie(response: Response): string {
  const cookie = response.headers.getSetCookie().find((set) => set.startsWith(`${codeCookieName}=`))
  return cookie?.split(';')[0] ?? ''
}

const sendCode = (code: string, cookie: string, options: Parameters<typeof formPost>[2] = {}) =>
  handleSignInCode(formPost('/login-code', { code }, { cookie, ...options }))

const attempts = () =>
  raw<{ succeeded: boolean }[]>`select succeeded from login_attempts order by id`.then((rows) =>
    rows.map((row) => row.succeeded),
  )

const audited = () => raw<{ event: string; detail: unknown }[]>`select event, detail from audit_events order by id`

const goesTo = (response: Response) => [response.status, response.headers.get('location')]

describe('signing in with two-step sign-in on', () => {
  /** A reader with two-step sign-in on, and the answer to their right password. */
  async function askedForCode(next = '') {
    const user = await newUser()
    const app = await turnOnTwoStep(db(), user.id)
    await raw`delete from audit_events`
    const asked = await login({ username: 'reader', password: PASSWORD, next })
    return { user, app, asked, cookie: codeCookie(asked) }
  }

  it('gives no session for the password alone, and asks for a code', async () => {
    const { asked } = await askedForCode()
    expect(goesTo(asked)).toEqual([303, '/login-code'])
    const [set, ...others] = asked.headers.getSetCookie()
    expect(others).toEqual([])
    const parts = (set ?? '').split('; ')
    expect(parts[0]).toMatch(new RegExp(`^${codeCookieName}=[0-9a-f-]{36}$`))
    expect(parts).toEqual(expect.arrayContaining(['Path=/', 'Max-Age=300', 'HttpOnly', 'SameSite=Lax']))
    expect(parts.includes('Secure')).toBe(secure)
    expect(await sessionCount()).toBe(0)
    expect(await attempts()).toEqual([false])
    expect(await audited()).toEqual([{ event: 'login.code_required', detail: {} }])
  })

  it('signs in with the app’s code, goes where the reader was going, and counts both attempts as right', async () => {
    const { user, app, cookie } = await askedForCode('/account/books')
    const response = await sendCode(app.code(), cookie)
    expect(goesTo(response)).toEqual([303, '/account/books'])
    const set = response.headers.getSetCookie()
    expect(set).toHaveLength(2)
    expect(set.find((one) => one.startsWith(`${codeCookieName}=;`))).toContain('Max-Age=0')
    const token = tokenFrom(response) ?? ''
    expect(await findSession(db(), hashToken(token))).toMatchObject({ userId: user.id })
    expect(await attempts()).toEqual([true, true])
    expect(await audited()).toEqual([
      { event: 'login.code_required', detail: {} },
      { event: 'login.succeeded', detail: { via: 'code' } },
    ])
  })

  it('takes a code and a page’s token once', async () => {
    const { app, cookie } = await askedForCode()
    const code = app.code()
    await sendCode(code, cookie)
    expect(goesTo(await sendCode(app.code(1), cookie))).toEqual([303, '/login?error=expired'])
    const again = codeCookie(await login({ username: 'reader', password: PASSWORD }))
    expect(goesTo(await sendCode(code, again))).toEqual([303, '/login-code?error=wrong'])
    expect(await sessionCount()).toBe(1)
  })

  it('takes each recovery code once', async () => {
    const { app, cookie } = await askedForCode()
    const recovery = app.recoveryCodes[0] ?? ''
    expect(tokenFrom(await sendCode(recovery.toLowerCase(), cookie))).toBeDefined()
    expect((await audited()).slice(1)).toEqual([
      { event: 'two_step.recovery_used', detail: { left: 9 } },
      { event: 'login.succeeded', detail: { via: 'recovery code' } },
    ])
    const again = codeCookie(await login({ username: 'reader', password: PASSWORD }))
    expect(goesTo(await sendCode(recovery, again))).toEqual([303, '/login-code?error=wrong'])
  })

  it('asks again after a wrong code, under a new token, and records the failure', async () => {
    const { app, cookie } = await askedForCode('/account/books')
    const wrong = await sendCode('000000', cookie)
    expect(goesTo(wrong)).toEqual([303, '/login-code?error=wrong'])
    expect(codeCookie(wrong)).not.toBe(cookie)
    expect(await attempts()).toEqual([false, false])
    expect((await audited()).at(-1)).toEqual({
      event: 'login.failed',
      detail: { username: 'reader', reason: 'wrong code' },
    })
    expect(goesTo(await sendCode(app.code(), codeCookie(wrong)))).toEqual([303, '/account/books'])
  })

  it('locks the username at that network after five wrong codes, even for the right one', async () => {
    const { app, cookie } = await askedForCode()
    let asked = cookie
    for (let i = 0; i < USERNAME_LIMIT.max; i++) {
      const wrong = await sendCode('000000', asked)
      asked = codeCookie(wrong)
      expect(goesTo(wrong)).toEqual([
        303,
        i < USERNAME_LIMIT.max - 1 ? '/login-code?error=wrong' : '/login?error=expired',
      ])
    }
    expect((await raw`select 1 from handoffs`).count).toBe(0)
    expect(goesTo(await login({ username: 'reader', password: PASSWORD }))).toEqual([303, '/login?error=invalid'])
    const elsewhere = codeCookie(await login({ username: 'reader', password: PASSWORD }, { ip: '203.0.113.9' }))
    expect(tokenFrom(await sendCode(app.code(), elsewhere, { ip: '203.0.113.9' }))).toBeDefined()
  })

  it('doesn’t check a code while its network is locked', async () => {
    const { app, cookie } = await askedForCode()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await recordAttempt(db(), { username: 'reader', ip: IP, succeeded: false })
    expect(goesTo(await sendCode(app.code(), cookie))).toEqual([303, '/login?error=expired'])
    expect(await sessionCount()).toBe(0)
    expect((await audited()).at(-1)).toEqual({
      event: 'login.locked',
      detail: { username: 'reader', reason: 'username locked' },
    })
  })

  it('lets a right password and code in after four wrong passwords, as without two-step', async () => {
    const user = await newUser()
    const app = await turnOnTwoStep(db(), user.id)
    for (let i = 0; i < USERNAME_LIMIT.max - 1; i++) await login({ username: 'reader', password: `wrong ${i} xxxxxxx` })
    const asked = await login({ username: 'reader', password: PASSWORD })
    expect(tokenFrom(await sendCode(app.code(), codeCookie(asked)))).toBeDefined()
  })

  it('counts a password with no code as a failure, so it can’t clear the wrong codes', async () => {
    await askedForCode()
    for (let i = 0; i < USERNAME_LIMIT.max - 1; i++) await login({ username: 'reader', password: PASSWORD })
    expect((await audited()).at(-1)).toEqual({
      event: 'login.locked',
      detail: { username: 'reader', reason: 'lock started' },
    })
    expect(goesTo(await login({ username: 'reader', password: PASSWORD }))).toEqual([303, '/login?error=invalid'])
  })

  it('sends a late code, or one with no sign-in behind it, back to sign in', async () => {
    const { app, cookie } = await askedForCode()
    await raw`update handoffs set at = at - interval '5 minutes'`
    expect(goesTo(await sendCode(app.code(), cookie))).toEqual([303, '/login?error=expired'])
    expect(goesTo(await sendCode(app.code(), ''))).toEqual([303, '/login?error=expired'])
    expect(await sessionCount()).toBe(0)
  })

  it('ends a half-finished sign-in when the account is disabled or its access ended', async () => {
    const { user, app, cookie } = await askedForCode()
    await setDisabled(db(), user.id, true)
    expect(goesTo(await sendCode(app.code(), cookie))).toEqual([303, '/login?error=expired'])
    await setDisabled(db(), user.id, false)
    const asked = codeCookie(await login({ username: 'reader', password: PASSWORD }))
    await endUserAccess(db(), user.id, { via: 'admin' })
    expect(goesTo(await sendCode(app.code(), asked))).toEqual([303, '/login?error=expired'])
    expect(await sessionCount()).toBe(0)
  })

  it('ends a sign-in whose password was changed after it was checked', async () => {
    const { user, app, cookie } = await askedForCode()
    await raw`update users set password_changed_at = now() where id = ${user.id}`
    expect(goesTo(await sendCode(app.code(), cookie))).toEqual([303, '/login?error=expired'])
    expect(await sessionCount()).toBe(0)
  })

  it('refuses another site’s form', async () => {
    const { app, cookie } = await askedForCode()
    expect((await sendCode(app.code(), cookie, { from: 'https://evil.example' })).status).toBe(403)
    expect(await sessionCount()).toBe(0)
  })

  it('says signing in isn’t working when the code can’t be checked, rather than that it was wrong', async () => {
    const { app, cookie } = await askedForCode()
    await raw`update totp_credentials set kek_id = kek_id + 1`
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(goesTo(await sendCode(app.code(), cookie))).toEqual([303, '/login?error=unavailable'])
      expect(logged).toHaveBeenCalled()
    } finally {
      logged.mockRestore()
    }
  })

  it('changes nothing for an account still setting it up', async () => {
    const user = await newUser()
    await beginSetup(db(), user.id)
    expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }))).toBeDefined()
  })
})

describe('handleLogin', () => {
  it('signs in with the right password and sets a session cookie with the right flags', async () => {
    const user = await newUser()
    const response = await login({ username: 'Reader', password: PASSWORD })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(DEFAULT_AFTER_SIGN_IN)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const cookie = response.headers.get('set-cookie') ?? ''
    const parts = cookie.split('; ')
    expect(parts).toEqual(expect.arrayContaining(['Path=/', 'HttpOnly', 'SameSite=Lax']))
    expect(parts.includes('Secure')).toBe(secure)
    const maxAge = Number(parts.find((p) => p.startsWith('Max-Age='))?.slice(8))
    expect(maxAge).toBeGreaterThan(30 * 24 * 60 * 60 - 60)
    expect(maxAge).toBeLessThanOrEqual(30 * 24 * 60 * 60)

    const token = tokenFrom(response)
    expect(token).toBeDefined()
    expect(await findSession(db(), hashToken(token ?? ''))).toMatchObject({ userId: user.id, username: 'reader' })
    const [row] = await raw<{ ip: string; ua: string }[]>`select host(ip) as ip, user_agent as ua from sessions`
    expect(row).toEqual({ ip: IP, ua: 'login.integration.test' })
    const events = await raw<{ event: string }[]>`select event from audit_events`
    expect(events.map((e) => e.event)).toEqual(['login.succeeded'])
  })

  it('replaces the session the browser already had', async () => {
    const { token, cookie } = await signedIn()
    const response = await login({ username: 'reader', password: PASSWORD }, { cookie })
    expect(tokenFrom(response)).not.toBe(token)
    expect(await findSession(db(), hashToken(token))).toBeNull()
    expect(await sessionCount()).toBe(1)
  })

  it('upgrades a hash made with weaker parameters', async () => {
    await newUser()
    const cheap = (await findUserByUsername(db(), 'reader'))?.passwordHash ?? ''
    expect(cheap).toContain(`m=${CHEAP.memory},`)
    await login({ username: 'reader', password: PASSWORD })
    const stored = (await findUserByUsername(db(), 'reader'))?.passwordHash ?? ''
    expect(stored).toContain(`m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}`)
    expect(await verifyPassword(PASSWORD, stored)).toBe(true)
  })

  it('gives a wrong password, an unknown username and a malformed one the same answer', async () => {
    await newUser()
    const answers = await Promise.all([
      login({ username: 'reader', password: 'not the password at all' }),
      login({ username: 'nobody-here', password: PASSWORD }),
      login({ username: 'x', password: PASSWORD }),
      login({ username: 'reader', password: 'p'.repeat(2000) }),
    ])
    const shapes = answers.map((r) => [r.status, r.headers.get('location'), r.headers.get('set-cookie')])
    expect(shapes).toEqual(Array(4).fill([303, '/login?error=invalid', null]))
    expect(await sessionCount()).toBe(0)
    const reasons = await raw<{ reason: string }[]>`
      select detail->>'reason' as reason from audit_events where event = 'login.failed' order by reason`
    expect(reasons.map((r) => r.reason)).toEqual(['malformed', 'malformed', 'unknown user', 'wrong password'])
  })

  it('refuses a disabled account with the same answer, even with the right password', async () => {
    const user = await newUser()
    await raw`update users set disabled_at = now() where id = ${user.id}`
    const response = await login({ username: 'reader', password: PASSWORD })
    expect(response.headers.get('location')).toBe('/login?error=invalid')
    expect(await sessionCount()).toBe(0)
  })

  it('refuses an account with no password, which signs in only by single sign-on or passkey, and records why', async () => {
    const user = await createUser(db(), 'ssoonly', null, 'member')
    const response = await login({ username: 'ssoonly', password: PASSWORD })
    expect(response.headers.get('location')).toBe('/login?error=invalid')
    expect(await sessionCount()).toBe(0)
    const [event] = await raw<{ user_id: string; detail: unknown }[]>`
      select user_id, detail from audit_events where event = 'login.failed'`
    expect(event).toEqual({ user_id: String(user.id), detail: { username: 'ssoonly', reason: 'no password' } })
  })

  it('never takes a password as current for an account with none', async () => {
    const user = await createUser(db(), 'ssoonly', null, 'member')
    const session = {
      userId: user.id,
      username: 'ssoonly',
      role: 'member' as const,
      expiresAt: new Date(),
      locale: null,
    }
    expect(await checkCurrentPassword(db(), session, '', null, 'delete account')).toBe(false)
    expect(await checkCurrentPassword(db(), session, PASSWORD, null, 'delete account')).toBe(false)
  })

  it('locks the username at the address that failed, even for the right password', async () => {
    await newUser()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await login({ username: 'reader', password: `wrong password number ${i}` }, { ip: '203.0.113.1' })
    const locked = await login({ username: 'reader', password: PASSWORD }, { ip: '203.0.113.1' })
    expect(locked.headers.get('location')).toBe('/login?error=invalid')
    expect(locked.headers.get('set-cookie')).toBeNull()
    const lockEvents = await raw<{ reason: string }[]>`
      select detail->>'reason' as reason from audit_events where event = 'login.locked' order by id`
    expect(lockEvents.map((e) => e.reason)).toEqual(['lock started', 'username locked'])
    const attempts = await raw`select 1 from login_attempts where username = 'reader'`
    expect(attempts.count).toBe(USERNAME_LIMIT.max)
  })

  it('lets the right password in from another address while one address is locked out (#159)', async () => {
    await newUser()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await login({ username: 'reader', password: `wrong password number ${i}` }, { ip: '203.0.113.1' })
    expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '198.51.100.40' }))).toBeDefined()
  })

  it('counts an IPv6 /64 as one address for the lock', async () => {
    await newUser()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await login({ username: 'reader', password: `wrong password number ${i}` }, { ip: `2001:db8:1:2::${i + 1}` })
    expect(
      tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '2001:db8:1:2::99' })),
    ).toBeUndefined()
    expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '2001:db8:1:3::1' }))).toBeDefined()
  })

  it('checks the current password at the address it comes from, like a sign-in (#159)', async () => {
    const user = await newUser()
    for (let i = 0; i < USERNAME_LIMIT.max; i++)
      await recordAttempt(db(), { username: 'reader', ip: '203.0.113.1', succeeded: false })
    const session = {
      userId: user.id,
      username: 'reader',
      role: 'member' as const,
      expiresAt: new Date(),
      locale: null,
    }
    expect(await checkCurrentPassword(db(), session, PASSWORD, '203.0.113.1', 'delete account')).toBe(false)
    expect(await checkCurrentPassword(db(), session, PASSWORD, '198.51.100.40', 'delete account')).toBe(true)
  })

  it('never takes passkey and single sign-on attempts, kept under no username, as failures of an empty one', async () => {
    for (let i = 0; i < USERNAME_CEILING.max; i++)
      await recordAttempt(db(), { username: '', ip: `203.0.113.${i + 1}`, succeeded: false })
    await login({ username: '', password: 'anything at all here' })
    const events = await raw<{ event: string; reason: string }[]>`
      select event, detail->>'reason' as reason from audit_events order by id`
    expect(events).toEqual([{ event: 'login.failed', reason: 'malformed' }])
  })

  it('does not lock after one failure fewer than the limit', async () => {
    await newUser()
    for (let i = 0; i < USERNAME_LIMIT.max - 1; i++) await login({ username: 'reader', password: `wrong ${i} xxxxxxx` })
    expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }))).toBeDefined()
  })

  describe('guessing one username from many addresses (#159)', () => {
    const fromMany = async (count: number) => {
      for (let i = 0; i < count; i++)
        await recordAttempt(db(), { username: 'reader', ip: `203.0.113.${i + 1}`, succeeded: false })
    }

    it('locks the username everywhere after the ceiling, even for the right password', async () => {
      await newUser()
      await fromMany(USERNAME_CEILING.max)
      const locked = await login({ username: 'reader', password: PASSWORD }, { ip: '198.51.100.40' })
      expect(tokenFrom(locked)).toBeUndefined()
      const [event] = await raw<{ reason: string }[]>`
        select detail->>'reason' as reason from audit_events where event = 'login.locked'`
      expect(event?.reason).toBe('username locked')
    })

    it('does not lock one failure short of the ceiling', async () => {
      await newUser()
      await fromMany(USERNAME_CEILING.max - 1)
      expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '198.51.100.40' }))).toBeDefined()
    })

    it('still lets the reader in from a network that signed in to the account in the last 30 days', async () => {
      await newUser()
      await recordAttempt(db(), { username: 'reader', ip: '2001:db8:5:6::1', succeeded: true })
      await raw`update login_attempts set at = now() - interval '29 days'`
      await fromMany(USERNAME_CEILING.max)
      expect(
        tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '2001:db8:5:6::77' })),
      ).toBeDefined()
    })

    it('still lets the reader in from a network one of their sessions came from, however it signed in', async () => {
      const user = await newUser()
      await createSession(db(), {
        tokenHash: hashToken(newSessionToken()),
        userId: user.id,
        ip: '198.51.100.60',
        userAgent: 'passkey',
      })
      await fromMany(USERNAME_CEILING.max)
      expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '198.51.100.60' }))).toBeDefined()
    })

    it('checks the current password from a known network past the ceiling too', async () => {
      const user = await newUser()
      await createSession(db(), {
        tokenHash: hashToken(newSessionToken()),
        userId: user.id,
        ip: '198.51.100.60',
        userAgent: 'test',
      })
      await fromMany(USERNAME_CEILING.max)
      const session = {
        userId: user.id,
        username: 'reader',
        role: 'member' as const,
        expiresAt: new Date(),
        locale: null,
      }
      expect(await checkCurrentPassword(db(), session, PASSWORD, '192.0.2.70', 'delete account')).toBe(false)
      expect(await checkCurrentPassword(db(), session, PASSWORD, '198.51.100.60', 'delete account')).toBe(true)
    })

    it('forgets a network that signed in more than 30 days ago', async () => {
      await newUser()
      await recordAttempt(db(), { username: 'reader', ip: '198.51.100.40', succeeded: true })
      await raw`update login_attempts set at = now() - interval '31 days'`
      await fromMany(USERNAME_CEILING.max)
      expect(
        tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '198.51.100.40' })),
      ).toBeUndefined()
    })
  })

  it('blocks an IP after the configured number of failures, whatever the username', async () => {
    await newUser()
    for (let i = 0; i < IP_LIMIT.max; i++) {
      await recordAttempt(db(), { username: `someone-${i}`, ip: IP, succeeded: false })
    }
    const blocked = await login({ username: 'reader', password: PASSWORD })
    expect(blocked.headers.get('location')).toBe('/login?error=invalid')
    expect(blocked.headers.get('set-cookie')).toBeNull()
    const [event] = await raw<{ reason: string }[]>`
      select detail->>'reason' as reason from audit_events where event = 'login.locked'`
    expect(event?.reason).toBe('ip blocked')
    expect(tokenFrom(await login({ username: 'reader', password: PASSWORD }, { ip: '192.0.2.50' }))).toBeDefined()
  })

  it('knows a client that reaches Folio directly by its socket, whatever X-Real-IP it sends (#157)', async () => {
    await newUser()
    const direct = (username: string, password: string, claimed: string) =>
      handleLogin(
        fromAddress(
          new Request(`${origin}/login`, {
            method: 'POST',
            headers: { origin, 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': claimed },
            body: new URLSearchParams({ username, password }),
          }),
          '192.0.2.9',
        ),
      )
    for (let i = 0; i < IP_LIMIT.max; i++) await direct(`someone-${i}`, `wrong password ${i}`, `203.0.113.${i + 1}`)
    const blocked = await direct('reader', PASSWORD, '203.0.113.200')
    expect(blocked.headers.get('set-cookie')).toBeNull()
    const ips = await raw<{ ip: string }[]>`select distinct host(ip) as ip from login_attempts`
    expect(ips.map((row) => row.ip)).toEqual(['192.0.2.9'])
    const [event] = await raw<{ reason: string; ip: string }[]>`
      select detail->>'reason' as reason, host(ip) as ip from audit_events where event = 'login.locked'`
    expect(event).toEqual({ reason: 'ip blocked', ip: '192.0.2.9' })
  })

  it('follows a same-site next, and sends anything else to the library', async () => {
    await newUser()
    const to = async (next: string) =>
      (await login({ username: 'reader', password: PASSWORD, next })).headers.get('location')
    expect(await to('/account/books?tab=1#top')).toBe('/account/books?tab=1#top')
    expect(await to('https://evil.example/')).toBe(DEFAULT_AFTER_SIGN_IN)
    expect(await to('//evil.example/')).toBe(DEFAULT_AFTER_SIGN_IN)
    expect(await to('/\\evil.example')).toBe(DEFAULT_AFTER_SIGN_IN)
    expect(await to('javascript:alert(1)')).toBe(DEFAULT_AFTER_SIGN_IN)
  })

  it('keeps a safe next on the error redirect, and drops an unsafe one', async () => {
    await newUser()
    const failed = await login({ username: 'reader', password: 'not the password at all', next: '/account' })
    expect(failed.headers.get('location')).toBe('/login?error=invalid&next=%2Faccount')
    const unsafe = await login({ username: 'reader', password: 'not the password at all', next: '//evil.example' })
    expect(unsafe.headers.get('location')).toBe('/login?error=invalid')
  })

  it('refuses a post from another origin before reading it', async () => {
    await newUser()
    const response = await login({ username: 'reader', password: PASSWORD }, { from: 'https://evil.example' })
    expect(response.status).toBe(403)
    expect((await raw`select 1 from login_attempts`).count).toBe(0)
  })

  it('refuses a form over 16 KiB with the invalid error, before reading it (#158)', async () => {
    await newUser()
    const padded = { username: 'reader', password: PASSWORD, padding: 'x'.repeat(16 * 1024) }
    const refused = await login(padded)
    expect(refused.headers.get('location')).toBe('/login?error=invalid')
    expect(refused.headers.get('set-cookie')).toBeNull()
    expect((await raw`select 1 from login_attempts`).count).toBe(0)
    const fits = { username: 'reader', password: PASSWORD, padding: 'x'.repeat(15 * 1024) }
    expect(tokenFrom(await login(fits))).toBeDefined()
  })

  it('answers a body that is not a form with the invalid error', async () => {
    const request = new Request(`${origin}/login`, {
      method: 'POST',
      headers: { origin, 'content-type': 'multipart/form-data; boundary=x' },
      body: 'not multipart',
    })
    expect((await handleLogin(request)).headers.get('location')).toBe('/login?error=invalid')
  })

  it('leaves old activity to the scheduled sweeps, which run with or without a sign-in (#148)', async () => {
    await newUser()
    await raw`
      insert into audit_events (event, at, detail) values ('logout', now() - interval '366 days', '{"age": "old"}')`
    expect((await login({ username: 'reader', password: PASSWORD })).status).toBe(303)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await raw`select 1 from audit_events where event = 'logout'`).count).toBe(1)
  })
})

describe('a database failure', () => {
  it('answers a sign-in with unavailable, logged without the password', async () => {
    await newUser()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`alter table login_attempts rename to login_attempts_away`
    try {
      const response = await login({ username: 'reader', password: PASSWORD })
      expect([response.status, response.headers.get('location')]).toEqual([303, '/login?error=unavailable'])
      expect(response.headers.get('set-cookie')).toBeNull()
      const lines = error.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[sign-in\] /)])
      expect(lines.join('\n')).not.toContain(PASSWORD)
    } finally {
      await raw`alter table login_attempts_away rename to login_attempts`
      error.mockRestore()
    }
  })

  it('still clears the cookie on sign-out, and logs it', async () => {
    const { cookie } = await signedIn()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`alter table sessions rename to sessions_away`
    try {
      const response = await handleLogout(formPost('/logout', {}, { cookie }))
      expect([response.status, response.headers.get('location')]).toEqual([303, '/'])
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
      expect(error.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[session lookup\] /),
        expect.stringMatching(/^\[sign-out\] /),
      ])
    } finally {
      await raw`alter table sessions_away rename to sessions`
      error.mockRestore()
    }
  })
})

describe('handleLogout', () => {
  it('deletes the session row, clears the cookie and goes to the home page', async () => {
    const { user, token, cookie } = await signedIn()
    const response = await handleLogout(formPost('/logout', {}, { cookie }))
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/')
    const cleared = response.headers.get('set-cookie') ?? ''
    expect(cleared).toMatch(new RegExp(`^${cookieName}=;`))
    expect(cleared).toContain('Max-Age=0')
    expect(await findSession(db(), hashToken(token))).toBeNull()
    const events = await raw<{ event: string; user_id: string }[]>`select event, user_id from audit_events`
    expect(events).toEqual([{ event: 'logout', user_id: String(user.id) }])
  })

  it('ends only the session it was sent with', async () => {
    const mine = await signedIn()
    const other = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(other), userId: mine.user.id, ip: null, userAgent: 'other' })
    await handleLogout(formPost('/logout', {}, { cookie: mine.cookie }))
    expect(await findSession(db(), hashToken(other))).not.toBeNull()
  })

  it('clears the cookie even without a session', async () => {
    const response = await handleLogout(formPost('/logout', {}))
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
    expect((await raw`select 1 from audit_events`).count).toBe(0)
  })

  it('refuses another origin and leaves the session alone', async () => {
    const { token, cookie } = await signedIn()
    const response = await handleLogout(formPost('/logout', {}, { cookie, from: 'https://evil.example' }))
    expect(response.status).toBe(403)
    expect(await findSession(db(), hashToken(token))).not.toBeNull()
  })
})

describe('handleAccount', () => {
  const account = (body: Record<string, string>, cookie?: string) =>
    handleAccount(formPost('/account', body, cookie ? { cookie } : {}))

  it('sends a visitor without a session to sign-in, coming back to /account', async () => {
    const response = await account({ intent: 'revoke-others' })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/login?next=%2Faccount')
  })

  it('treats an expired or forged cookie as no session', async () => {
    const { token, cookie } = await signedIn()
    await raw`update sessions set expires_at = now() - interval '1 second' where token_hash = ${hashToken(token)}`
    expect((await account({ intent: 'revoke-others' }, cookie)).headers.get('location')).toBe('/login?next=%2Faccount')
    const forged = `${cookieName}=${newSessionToken()}`
    expect((await account({ intent: 'revoke-others' }, forged)).headers.get('location')).toBe('/login?next=%2Faccount')
  })

  it('refuses another origin', async () => {
    const { cookie } = await signedIn()
    expect((await handleAccount(formPost('/account', {}, { cookie, from: 'https://evil.example' }))).status).toBe(403)
  })

  it('signs out every other session and keeps this one', async () => {
    const { user, token, cookie } = await signedIn()
    const other = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(other), userId: user.id, ip: null, userAgent: 'other' })
    const response = await account({ intent: 'revoke-others' }, cookie)
    expect(response.headers.get('location')).toBe('/account?status=signed-out-others#sessions')
    expect(await findSession(db(), hashToken(token))).not.toBeNull()
    expect(await findSession(db(), hashToken(other))).toBeNull()
  })

  it('changes the password only with the current one, and ends the other sessions', async () => {
    const { user, token, cookie } = await signedIn()
    const other = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(other), userId: user.id, ip: null, userAgent: 'other' })
    const next = 'an entirely new passphrase here'
    const change = (fields: Record<string, string>) => account({ intent: 'change-password', ...fields }, cookie)

    expect((await change({ current: PASSWORD, password: next, confirm: `${next}!` })).headers.get('location')).toBe(
      '/account?error=mismatch#password',
    )
    expect((await change({ current: PASSWORD, password: 'short', confirm: 'short' })).headers.get('location')).toBe(
      '/account?error=policy&reason=short#password',
    )
    expect(
      (await change({ current: 'not the current one at all', password: next, confirm: next })).headers.get('location'),
    ).toBe('/account?error=current#password')
    expect(await verifyPassword(PASSWORD, (await findUserByUsername(db(), 'reader'))?.passwordHash ?? '')).toBe(true)

    expect((await change({ current: PASSWORD, password: next, confirm: next })).headers.get('location')).toBe(
      '/account?status=password-changed',
    )
    expect(await verifyPassword(next, (await findUserByUsername(db(), 'reader'))?.passwordHash ?? '')).toBe(true)
    expect(await findSession(db(), hashToken(token))).not.toBeNull()
    expect(await findSession(db(), hashToken(other))).toBeNull()
  })

  it('answers an unknown intent with the invalid error', async () => {
    const { cookie } = await signedIn()
    expect((await account({ intent: 'delete-everything' }, cookie)).headers.get('location')).toBe(
      '/account?error=invalid',
    )
  })
})
