import { randomBytes } from 'node:crypto'
import { afterAll, beforeEach, describe, expect } from 'vitest'
import { getConfig, kekId } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { hashToken } from '~/server/security'
import {
  beginSetup,
  checkSecondStep,
  confirmSetup,
  RECOVERY_CODES,
  renewRecoveryCodes,
  rotateTotpSecrets,
  sweepTwoStepSetups,
  turnOff,
  twoStepState,
} from '~/server/totp/store'
import { base32Encode, stepOf, totpAt } from '~/server/totp/totp'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const IP = '198.51.100.7'
const now = new Date()
/** A time `steps` codes later than `now`. */
const later = (steps: number) => new Date(now.getTime() + steps * 30_000)

let userId: number
beforeEach(async () => {
  userId = (await newReader(db())).id
})

async function setUp(id = userId) {
  const secret = await beginSetup(db(), id)
  if (!secret) throw new Error('two-step sign-in is already on')
  return secret
}

const confirm = (secret: Uint8Array, code: string, at = now) =>
  confirmSetup(db(), userId, { secret: base32Encode(secret), code, ip: IP, now: at })

async function turnedOn() {
  const secret = await setUp()
  const codes = await confirm(secret, totpAt(secret, stepOf(now)))
  if (!Array.isArray(codes)) throw new Error(`setup answered ${codes}`)
  return { secret, codes }
}

const check = (typed: string, at: Date) => checkSecondStep(db(), userId, typed, { ip: IP, now: at })
const events = () => raw<{ event: string; detail: unknown }[]>`select event, detail from audit_events order by id`

describe('setting up two-step sign-in', () => {
  it('is off until the app’s first code is confirmed', async () => {
    expect(await twoStepState(db(), userId)).toBeNull()
    const secret = await setUp()
    expect(secret).toHaveLength(20)
    expect(await twoStepState(db(), userId)).toBeNull()
    expect(await check(totpAt(secret, stepOf(now)), now)).toBe('wrong')
  })

  it('stores the secret sealed, never as it is', async () => {
    const secret = await setUp()
    const [row] = await raw<{ ciphertext: Buffer; kek_id: number }[]>`select ciphertext, kek_id from totp_credentials`
    expect(row?.ciphertext.includes(Buffer.from(secret))).toBe(false)
    expect(row?.ciphertext.toString('latin1')).not.toContain(base32Encode(secret))
    expect(row?.kek_id).toBe(getConfig().kek?.id)
  })

  it('turns on with the right code, and answers ten recovery codes it keeps only as hashes', async () => {
    const { codes } = await turnedOn()
    expect(new Set(codes).size).toBe(RECOVERY_CODES)
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/)
    expect(await twoStepState(db(), userId)).toEqual({ since: now, recoveryCodesLeft: 10 })
    const stored = await raw<{ code_hash: Buffer }[]>`select code_hash from totp_recovery_codes`
    expect(stored.map((row) => row.code_hash.toString('hex')).sort()).toEqual(
      codes.map((code) => hashToken(code.replace('-', '')).toString('hex')).sort(),
    )
    expect(await events()).toEqual([{ event: 'two_step.enabled', detail: {} }])
  })

  it('stays off after a wrong code, and takes the right one next', async () => {
    const secret = await setUp()
    expect(await confirm(secret, totpAt(secret, stepOf(now) + 5))).toBe('wrong')
    expect(await twoStepState(db(), userId)).toBeNull()
    expect(await confirm(secret, totpAt(secret, stepOf(now)))).toHaveLength(10)
  })

  it('confirms only for who was shown the secret, so a setup can’t be guessed into', async () => {
    const secret = await setUp()
    expect(await confirm(randomBytes(20), totpAt(secret, stepOf(now)))).toBe('expired')
    expect(await twoStepState(db(), userId)).toBeNull()
  })

  it('starts over with a new secret, and the one before no longer confirms', async () => {
    const first = await setUp()
    const second = await setUp()
    expect(await confirm(first, totpAt(first, stepOf(now)))).toBe('expired')
    expect(await confirm(second, totpAt(second, stepOf(now)))).toHaveLength(10)
  })

  it('runs out after an hour, and the sweep deletes it', async () => {
    const secret = await setUp()
    await raw`update totp_credentials set created_at = ${now}::timestamptz - interval '61 minutes'`
    expect(await confirm(secret, totpAt(secret, stepOf(now)))).toBe('expired')
    await sweepTwoStepSetups(db())
    expect((await raw`select 1 from totp_credentials`).count).toBe(0)
  })

  it('never replaces, confirms again or sweeps one that is on', async () => {
    const { secret } = await turnedOn()
    await raw`update totp_credentials set created_at = created_at - interval '2 hours'`
    expect(await beginSetup(db(), userId)).toBeNull()
    expect(await confirm(secret, totpAt(secret, stepOf(now) + 1))).toBe('expired')
    await sweepTwoStepSetups(db())
    expect(await twoStepState(db(), userId)).toEqual({ since: now, recoveryCodesLeft: 10 })
  })
})

describe('checking the second step', () => {
  it('takes each code of the app once, and never the one that confirmed the setup', async () => {
    const { secret } = await turnedOn()
    expect(await check(totpAt(secret, stepOf(now)), now)).toBe('wrong')
    const next = totpAt(secret, stepOf(later(2)))
    expect(await check(next, later(2))).toBe('code')
    expect(await check(next, later(2))).toBe('wrong')
    expect(await check(totpAt(secret, stepOf(later(1))), later(2))).toBe('wrong')
  })

  it('lets one of two requests with the same code through', async () => {
    const { secret } = await turnedOn()
    const code = totpAt(secret, stepOf(later(2)))
    const answers = await Promise.all([check(code, later(2)), check(code, later(2)), check(code, later(2))])
    expect(answers.sort()).toEqual(['code', 'wrong', 'wrong'])
  })

  it('takes a recovery code once, however it is typed, and records how many are left', async () => {
    const { codes } = await turnedOn()
    const typed = (codes[0] ?? '').replace('-', ' ').toLowerCase()
    expect(await check(typed, now)).toBe('recovery')
    expect(await check(typed, now)).toBe('wrong')
    expect((await twoStepState(db(), userId))?.recoveryCodesLeft).toBe(9)
    expect((await events()).at(-1)).toEqual({ event: 'two_step.recovery_used', detail: { left: 9 } })
  })

  it('refuses another reader’s codes, and everything for an account without it', async () => {
    const { secret, codes } = await turnedOn()
    const other = (await newReader(db())).id
    await setUp(other)
    expect(await checkSecondStep(db(), other, codes[0] ?? '', { ip: IP, now })).toBe('wrong')
    expect(await checkSecondStep(db(), other, totpAt(secret, stepOf(later(2))), { ip: IP, now: later(2) })).toBe(
      'wrong',
    )
    expect(await check('', now)).toBe('wrong')
  })
})

describe('renewing and turning off', () => {
  it('replaces the recovery codes, used and unused', async () => {
    const { codes } = await turnedOn()
    await check(codes[0] ?? '', now)
    const renewed = await renewRecoveryCodes(db(), userId, IP)
    expect(renewed).toHaveLength(10)
    expect((await twoStepState(db(), userId))?.recoveryCodesLeft).toBe(10)
    expect(await check(codes[1] ?? '', now)).toBe('wrong')
    expect(await check(renewed?.[0] ?? '', now)).toBe('recovery')
    expect((await events()).map((row) => row.event)).toContain('two_step.recovery_renewed')
  })

  it('leaves ten codes after two renewals at once, and none when it is turned off meanwhile', async () => {
    await turnedOn()
    await Promise.all([renewRecoveryCodes(db(), userId, IP), renewRecoveryCodes(db(), userId, IP)])
    expect((await raw`select 1 from totp_recovery_codes`).count).toBe(10)
    await Promise.all([
      renewRecoveryCodes(db(), userId, IP),
      db().begin((tx) => turnOff(tx, userId, { detail: { via: 'account' } })),
    ])
    expect((await raw`select 1 from totp_recovery_codes`).count).toBe(0)
  })

  it('renews nothing for an account without it', async () => {
    expect(await renewRecoveryCodes(db(), userId, IP)).toBeNull()
    expect((await raw`select 1 from totp_recovery_codes`).count).toBe(0)
  })

  it('turns off with everything it stored, saying who did it', async () => {
    await turnedOn()
    expect(await turnOff(db(), userId, { ip: IP, detail: { via: 'account' } })).toBe(true)
    expect(await twoStepState(db(), userId)).toBeNull()
    expect((await raw`select 1 from totp_credentials`).count).toBe(0)
    expect((await raw`select 1 from totp_recovery_codes`).count).toBe(0)
    expect((await events()).at(-1)).toEqual({ event: 'two_step.disabled', detail: { via: 'account' } })
  })

  it('records nothing when it wasn’t on, and drops a setup under way', async () => {
    expect(await turnOff(db(), userId, { detail: { via: 'account' } })).toBe(false)
    await setUp()
    expect(await turnOff(db(), userId, { detail: { via: 'account' } })).toBe(false)
    expect((await raw`select 1 from totp_credentials`).count).toBe(0)
    expect(await events()).toEqual([])
  })
})

describe('rotateTotpSecrets', () => {
  const newKek = () => {
    const key = randomBytes(32)
    return { key, id: kekId(key) }
  }

  it('re-seals secrets from the previous KEK with the current one, and they still work', async () => {
    const { kek } = getConfig()
    if (!kek) throw new Error('the tests run with a KEK')
    const old = newKek()
    const secret = await beginSetup(db(), userId, old)
    if (!secret) throw new Error('no setup')
    expect(await rotateTotpSecrets(db(), kek, null)).toEqual({ rotated: 0, unreadable: 1 })
    expect(await rotateTotpSecrets(db(), kek, old)).toEqual({ rotated: 1, unreadable: 0 })
    expect(await rotateTotpSecrets(db(), kek, old)).toEqual({ rotated: 0, unreadable: 0 })
    expect(await confirm(secret, totpAt(secret, stepOf(now)))).toHaveLength(10)
  })

  it('fails loudly rather than calling a code wrong when the secret’s KEK is gone, and recovery codes still work', async () => {
    const { secret, codes } = await turnedOn()
    await raw`update totp_credentials set kek_id = kek_id + 1`
    await expect(check(totpAt(secret, stepOf(later(2))), later(2))).rejects.toThrow('unknown KEK')
    expect(await check(codes[0] ?? '', now)).toBe('recovery')
  })
})
