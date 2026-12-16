import { afterAll, beforeEach, describe, expect } from 'vitest'
import { handleTokenCreateSignedIn } from '~/server/access-tokens/actions'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { hashPassword } from '~/server/passwords'
import { USERNAME_LIMIT } from '~/server/rate-limit'
import { hashToken } from '~/server/security'
import { markReauthenticated } from '~/server/sessions'
import { handleTwoStep, type TwoStepShown } from '~/server/totp/actions'
import { twoStepState } from '~/server/totp/store'
import { base32Decode, stepOf, totpAt } from '~/server/totp/totp'
import { twoStepView } from '~/server/totp/view'
import { it, raw } from '../../../support/server/db-test'
import { viaProxy } from '../../../support/server/requests'
import { sessionCookie, testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const PASSWORD = 'a long enough passphrase for tests'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }
const origin = getConfig().appOrigin

let userId: number
let cookie: string
beforeEach(async () => {
  userId = (await testUser(getDb(), 'ada', await hashPassword(PASSWORD, CHEAP))).id
  cookie = await sessionCookie(getDb(), userId)
})

const post = (fields: Record<string, string>, { from = origin, as = cookie }: { from?: string; as?: string } = {}) =>
  handleTwoStep(
    viaProxy(
      new Request(`${origin}/account/two-step`, {
        method: 'POST',
        headers: {
          origin: from,
          cookie: as,
          'content-type': 'application/x-www-form-urlencoded',
          'x-real-ip': '198.51.100.7',
        },
        body: new URLSearchParams(fields),
      }),
    ),
  )

/** Where an answer sends the browser, or null when it shows the page itself. */
const sentTo = (answer: Response | TwoStepShown) =>
  answer instanceof Response ? [answer.status, answer.headers.get('location')] : null

function shownSetup(answer: Response | TwoStepShown) {
  if (answer instanceof Response || answer.step !== 'setup') throw new Error('expected the setup')
  return answer
}

function shownCodes(answer: Response | TwoStepShown) {
  if (answer instanceof Response || answer.step !== 'codes') throw new Error('expected recovery codes')
  return answer
}

/** The app's code for `secret`, `steps` codes from now. */
const appCode = (secret: string, steps = 0) =>
  totpAt(base32Decode(secret) ?? new Uint8Array(), stepOf(new Date()) + steps)
const start = () => post({ intent: 'start', current: PASSWORD })

async function turnedOn() {
  const { secret } = shownSetup(await start())
  const { codes } = shownCodes(await post({ intent: 'confirm', secret, code: appCode(secret) }))
  return { secret, codes }
}

const failures = async () => (await raw`select 1 from login_attempts where not succeeded`).count

describe('turning two-step sign-in on', () => {
  it('shows the secret and its QR code after the password, then the recovery codes after the app’s code', async () => {
    const setup = shownSetup(await start())
    expect(setup).toMatchObject({ step: 'setup', wrong: false })
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(setup.qr.path).toMatch(/^M\d+ \d+h/)
    expect(await twoStepState(getDb(), userId)).toBeNull()

    const shown = shownCodes(await post({ intent: 'confirm', secret: setup.secret, code: appCode(setup.secret) }))
    expect(shown).toMatchObject({ step: 'codes', renewed: false })
    expect(shown.codes).toHaveLength(10)
    expect(await twoStepState(getDb(), userId)).toMatchObject({ recoveryCodesLeft: 10 })
  })

  it('asks for the password again when it is wrong, and shows nothing', async () => {
    expect(sentTo(await post({ intent: 'start', current: 'not the password' }))).toEqual([
      303,
      '/account?error=two-step-current#two-step',
    ])
    expect((await raw`select 1 from totp_credentials`).count).toBe(0)
    expect(await failures()).toBe(1)
  })

  it('shows the same setup again after a wrong code', async () => {
    const setup = shownSetup(await start())
    const again = shownSetup(await post({ intent: 'confirm', secret: setup.secret, code: '12345' }))
    expect(again).toEqual({ ...setup, wrong: true })
  })

  it('never shows a pending secret to a request that doesn’t hold it', async () => {
    const { secret } = shownSetup(await start())
    const answer = await post({ intent: 'confirm', secret: '', code: '000000' })
    expect(sentTo(answer)).toEqual([303, '/account?error=two-step-expired#two-step'])
    expect(sentTo(await post({ intent: 'confirm', secret: 'A'.repeat(32), code: appCode(secret) }))).toEqual([
      303,
      '/account?error=two-step-expired#two-step',
    ])
  })

  it('goes back to the section when it is already on, as after reloading the page with the codes', async () => {
    const { secret } = await turnedOn()
    expect(sentTo(await post({ intent: 'confirm', secret, code: appCode(secret) }))).toEqual([303, '/account#two-step'])
    expect(sentTo(await start())).toEqual([303, '/account#two-step'])
  })

  it('isn’t offered to an account with no password, even one that confirmed at its provider', async () => {
    const sso = await testUser(getDb(), 'ssoonly', null)
    const ssoCookie = await sessionCookie(getDb(), sso.id)
    await markReauthenticated(getDb(), hashToken(ssoCookie.slice(`${sessionCookieName()}=`.length)))
    expect(sentTo(await post({ intent: 'start', current: '' }, { as: ssoCookie }))).toEqual([
      303,
      '/account?error=invalid',
    ])
    expect(await twoStepView(getDb(), sso.id, false)).toBeNull()
  })
})

describe('changing it once it is on', () => {
  it('shows new recovery codes for the password and a code', async () => {
    const { secret, codes } = await turnedOn()
    const shown = shownCodes(await post({ intent: 'renew', current: PASSWORD, code: appCode(secret, 1) }))
    expect(shown.renewed).toBe(true)
    expect(shown.codes).not.toContain(codes[0])
    expect(await twoStepView(getDb(), userId, true)).toEqual({ since: expect.any(String), recoveryCodesLeft: 10 })
  })

  it('turns off for the password and a recovery code', async () => {
    const { codes } = await turnedOn()
    expect(sentTo(await post({ intent: 'turn-off', current: PASSWORD, code: codes[3] ?? '' }))).toEqual([
      303,
      '/account?status=two-step-off#two-step',
    ])
    expect(await twoStepView(getDb(), userId, true)).toEqual({ since: null, recoveryCodesLeft: 0 })
    const [event] = await raw`select detail from audit_events where event = 'two_step.disabled'`
    expect(event?.detail).toEqual({ via: 'account' })
  })

  it.each(['renew', 'turn-off'])('refuses to %s without both, and says which was wrong', async (intent) => {
    const { secret, codes } = await turnedOn()
    expect(sentTo(await post({ intent, current: 'wrong', code: appCode(secret, 1) }))).toEqual([
      303,
      '/account?error=two-step-current#two-step',
    ])
    expect(sentTo(await post({ intent, current: PASSWORD, code: 'nonsense' }))).toEqual([
      303,
      '/account?error=two-step-code#two-step',
    ])
    expect(await twoStepState(getDb(), userId)).toMatchObject({ recoveryCodesLeft: 10 })
    expect(shownCodes(await post({ intent: 'renew', current: PASSWORD, code: codes[0] ?? '' })).codes).toHaveLength(10)
  })

  it('counts a wrong code beside the right password as a failed sign-in', async () => {
    const { secret } = await turnedOn()
    for (let i = 0; i < USERNAME_LIMIT.max; i++) await post({ intent: 'turn-off', current: PASSWORD, code: '000000' })
    expect(await failures()).toBe(USERNAME_LIMIT.max)
    expect(sentTo(await post({ intent: 'turn-off', current: PASSWORD, code: appCode(secret, 1) }))).toEqual([
      303,
      '/account?error=two-step-locked#two-step',
    ])
    expect(await twoStepState(getDb(), userId)).not.toBeNull()
  })

  it('keeps counting wrong codes through a change that takes the password alone', async () => {
    const { secret } = await turnedOn()
    const makeToken = () =>
      handleTokenCreateSignedIn(
        viaProxy(
          new Request(`${origin}/account/tokens`, {
            method: 'POST',
            headers: { origin, cookie, 'content-type': 'application/json', 'x-real-ip': '198.51.100.7' },
            body: JSON.stringify({ password: PASSWORD }),
          }),
        ),
      )
    for (let i = 0; i < USERNAME_LIMIT.max - 1; i++)
      await post({ intent: 'turn-off', current: PASSWORD, code: '000000' })
    expect((await makeToken()).status).toBe(201)
    expect(await failures()).toBe(USERNAME_LIMIT.max - 1)
    await post({ intent: 'turn-off', current: PASSWORD, code: '000000' })
    expect(sentTo(await post({ intent: 'turn-off', current: PASSWORD, code: appCode(secret, 1) }))).toEqual([
      303,
      '/account?error=two-step-locked#two-step',
    ])
  })

  it('still shows, and turns off with a recovery code, on a server that lost its KEK', async () => {
    const { codes } = await turnedOn()
    const config = getConfig()
    const { kek } = config
    config.kek = null
    try {
      expect(await twoStepView(getDb(), userId, true)).toMatchObject({ recoveryCodesLeft: 10 })
      await post({ intent: 'turn-off', current: PASSWORD, code: codes[0] ?? '' })
      expect(await twoStepState(getDb(), userId)).toBeNull()
      expect(await twoStepView(getDb(), userId, true)).toBeNull()
    } finally {
      config.kek = kek
    }
  })

  it('has nothing to renew or turn off while it is off', async () => {
    for (const intent of ['renew', 'turn-off'])
      expect(sentTo(await post({ intent, current: PASSWORD, code: '000000' }))).toEqual([
        303,
        '/account?error=two-step-code#two-step',
      ])
    expect((await raw`select 1 from totp_recovery_codes`).count).toBe(0)
  })
})

describe('what reaches it', () => {
  it('refuses another site’s form, a signed-out reader and an unknown intent', async () => {
    expect(sentTo(await post({ intent: 'start', current: PASSWORD }, { from: 'https://evil.example' }))).toEqual([
      403,
      null,
    ])
    expect(sentTo(await post({ intent: 'start', current: PASSWORD }, { as: '' }))).toEqual([
      303,
      '/login?next=%2Faccount',
    ])
    expect(sentTo(await post({ intent: 'dance' }))).toEqual([303, '/account?error=invalid'])
  })
})
