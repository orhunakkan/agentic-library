import '@tanstack/react-start/server-only'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { recordEvent } from '../audit.ts'
import { getConfig, type Kek } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { associatedData, open, seal } from '../key-crypto.ts'
import { hashToken } from '../security.ts'
import { base32Decode, base32Encode, matchStep, readTypedCode } from './totp.ts'

/**
 * Two-step sign-in: an account's authenticator app secret, sealed with the KEK, and its recovery codes, kept as
 * hashes. It is on once the app's first code is confirmed.
 */

const SECRET_BYTES = 20
export const RECOVERY_CODES = 10
const RECOVERY_CODE_LENGTH = 10
/** How long a setup waits for the app's first code. */
const SETUP_MS = 60 * 60 * 1000

interface SecretRow {
  user_id: string
  ciphertext: Buffer
  iv: Buffer
  auth_tag: Buffer
  kek_id: number
}

function currentKek(): Kek {
  const { kek } = getConfig()
  if (!kek) throw new Error('No KEK is configured, so two-step sign-in cannot be set up')
  return kek
}

const sealSecret = (secret: string, userId: number | string, kek: Kek) =>
  seal(secret, kek, associatedData(userId, 'totp'))

/** The secret a row holds, as base32. Throws when its KEK is neither of `keks`: that is no wrong code. */
function openSecret(row: SecretRow, keks: readonly (Kek | null)[]): string {
  const kek = keks.find((known) => known?.id === row.kek_id)
  if (!kek) throw new Error(`The two-step secret of user ${row.user_id} is under an unknown KEK (id ${row.kek_id})`)
  return open(
    { ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag },
    kek,
    associatedData(row.user_id, 'totp'),
  )
}

function secretOf(row: SecretRow): { text: string; bytes: Uint8Array } {
  const { kek, kekPrevious } = getConfig()
  const text = openSecret(row, [kek, kekPrevious])
  const bytes = base32Decode(text)
  if (!bytes) throw new Error(`The two-step secret of user ${row.user_id} is not base32`)
  return { text, bytes }
}

/**
 * Makes a secret for the reader's app, replacing a setup they didn't finish, and answers it; null when two-step
 * sign-in is already on.
 */
export async function beginSetup(db: Db, userId: number, kek = currentKek()): Promise<Uint8Array | null> {
  const secret = randomBytes(SECRET_BYTES)
  const sealed = sealSecret(base32Encode(secret), userId, kek)
  const { count } = await db`
    insert into totp_credentials (user_id, ciphertext, iv, auth_tag, kek_id)
    values (${userId}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.authTag}, ${sealed.kekId})
    on conflict (user_id) do update set
      ciphertext = excluded.ciphertext, iv = excluded.iv, auth_tag = excluded.auth_tag, kek_id = excluded.kek_id,
      created_at = now()
    where totp_credentials.confirmed_at is null`
  return count > 0 ? secret : null
}

/** A code of 50 random bits, as a reader types it: `ABCDE-FGHIJ`. */
function newRecoveryCode(): string {
  const code = base32Encode(randomBytes(7)).slice(0, RECOVERY_CODE_LENGTH)
  return `${code.slice(0, 5)}-${code.slice(5)}`
}

/** Replaces the reader's recovery codes and answers the new ones, the only time they can be read. */
async function replaceRecoveryCodes(tx: Db, userId: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode)
  await tx`delete from totp_recovery_codes where user_id = ${userId}`
  const rows = codes.map((code) => ({ user_id: userId, code_hash: hashToken(readTypedCode(code).code) }))
  await tx`insert into totp_recovery_codes ${tx(rows)}`
  return codes
}

/**
 * Turns two-step sign-in on once `code` is the app's, and answers the recovery codes. `secret` is the one the reader
 * was shown, as base32: only who was shown it may confirm, so a session on its own can't finish another's setup by
 * trying codes. `expired` when that setup is over: an hour old, started again since, or already confirmed.
 */
export function confirmSetup(
  pool: Pool,
  userId: number,
  { secret: shown, code, ip, now = new Date() }: { secret: string; code: string; ip: string | null; now?: Date },
): Promise<string[] | 'wrong' | 'expired'> {
  return pool.begin(async (tx): Promise<string[] | 'wrong' | 'expired'> => {
    const [row] = await tx<SecretRow[]>`
      select user_id, ciphertext, iv, auth_tag, kek_id from totp_credentials
      where user_id = ${userId} and confirmed_at is null
        and created_at > ${new Date(now.getTime() - SETUP_MS)}::timestamptz
      for update`
    if (!row) return 'expired'
    const secret = secretOf(row)
    if (!timingSafeEqual(hashToken(shown), hashToken(secret.text))) return 'expired'
    const typed = readTypedCode(code)
    const step = matchStep(secret.bytes, typed.code, now, null)
    if (step === null) return 'wrong'
    await tx`update totp_credentials set confirmed_at = ${now}, last_step = ${step} where user_id = ${userId}`
    const codes = await replaceRecoveryCodes(tx, userId)
    await recordEvent(tx, 'two_step.enabled', { userId, ip })
    return codes
  })
}

/** Whether the account's password sign-ins need a second step. */
export async function twoStepOn(db: Db, userId: number): Promise<boolean> {
  const rows = await db`select 1 from totp_credentials where user_id = ${userId} and confirmed_at is not null`
  return rows.length > 0
}

export interface TwoStepState {
  since: Date
  recoveryCodesLeft: number
}

/** Since when two-step sign-in is on and how many recovery codes are left, or null while it is off. */
export async function twoStepState(db: Db, userId: number): Promise<TwoStepState | null> {
  const [row] = await db<{ confirmed_at: Date; codes_left: number }[]>`
    select confirmed_at,
      (select count(*)::int from totp_recovery_codes where user_id = ${userId} and used_at is null) as codes_left
    from totp_credentials where user_id = ${userId} and confirmed_at is not null`
  return row ? { since: row.confirmed_at, recoveryCodesLeft: row.codes_left } : null
}

/**
 * Checks what a reader typed for the second step, using it up: an app's code, once, since each moves `last_step` on
 * and only a later step does; or a recovery code not used before. Always `wrong` for an account without two-step
 * sign-in. The caller counts a wrong one as a failed sign-in.
 */
export async function checkSecondStep(
  db: Db,
  userId: number,
  typed: string,
  { ip, now = new Date() }: { ip: string | null; now?: Date },
): Promise<'code' | 'recovery' | 'wrong'> {
  const { kind, code } = readTypedCode(typed)
  if (kind === 'recovery') {
    const used = await db`
      update totp_recovery_codes set used_at = ${now}
      where user_id = ${userId} and code_hash = ${hashToken(code)} and used_at is null
        and exists (select 1 from totp_credentials where user_id = ${userId} and confirmed_at is not null)`
    if (used.count === 0) return 'wrong'
    const state = await twoStepState(db, userId)
    await recordEvent(db, 'two_step.recovery_used', { userId, ip, detail: { left: state?.recoveryCodesLeft ?? 0 } })
    return 'recovery'
  }
  const [row] = await db<(SecretRow & { last_step: string | null })[]>`
    select user_id, ciphertext, iv, auth_tag, kek_id, last_step from totp_credentials
    where user_id = ${userId} and confirmed_at is not null`
  if (!row) return 'wrong'
  const step = matchStep(secretOf(row).bytes, code, now, row.last_step === null ? null : Number(row.last_step))
  if (step === null) return 'wrong'
  const moved = await db`
    update totp_credentials set last_step = ${step}
    where user_id = ${userId} and confirmed_at is not null and (last_step is null or last_step < ${step})`
  return moved.count > 0 ? 'code' : 'wrong'
}

/** Replaces the recovery codes and answers the new ones, or null when two-step sign-in is off. */
export function renewRecoveryCodes(pool: Pool, userId: number, ip: string | null): Promise<string[] | null> {
  return pool.begin(async (tx) => {
    /** Locked, so of two renewals at once the second replaces the first's codes rather than adding to them. */
    const [on] = await tx`
      select 1 from totp_credentials where user_id = ${userId} and confirmed_at is not null for update`
    if (!on) return null
    const codes = await replaceRecoveryCodes(tx, userId)
    await recordEvent(tx, 'two_step.recovery_renewed', { userId, ip })
    return codes
  })
}

/**
 * Turns two-step sign-in off, deleting the secret and the recovery codes, and records who did it in `detail`. Answers
 * whether it was on; a setup under way goes too, unrecorded. Call it in a transaction.
 */
export async function turnOff(
  db: Db,
  userId: number,
  { ip = null, detail }: { ip?: string | null; detail: Record<string, unknown> },
): Promise<boolean> {
  const rows = await db<{ was_on: boolean }[]>`
    delete from totp_credentials where user_id = ${userId} returning confirmed_at is not null as was_on`
  /** After the secret, whose delete waits for a renewal under way, so that renewal's codes go too. */
  await db`delete from totp_recovery_codes where user_id = ${userId}`
  const wasOn = rows[0]?.was_on === true
  if (wasOn) await recordEvent(db, 'two_step.disabled', { userId, ip, detail })
  return wasOn
}

/** Deletes setups nobody finished within the hour. */
export async function sweepTwoStepSetups(db: Db): Promise<void> {
  await db`
    delete from totp_credentials
    where confirmed_at is null and created_at < ${new Date(Date.now() - SETUP_MS)}::timestamptz`
}

/** Re-seals every secret under `previous` with `current`, as `rotateKeys` does for API keys. */
export async function rotateTotpSecrets(db: Db, current: Kek, previous: Kek | null) {
  const rows = await db<SecretRow[]>`
    select user_id, ciphertext, iv, auth_tag, kek_id from totp_credentials where kek_id <> ${current.id}`
  let rotated = 0
  let unreadable = 0
  for (const row of rows) {
    if (!previous || row.kek_id !== previous.id) {
      unreadable++
      continue
    }
    const sealed = sealSecret(openSecret(row, [previous]), row.user_id, current)
    await db`
      update totp_credentials set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, auth_tag = ${sealed.authTag},
        kek_id = ${sealed.kekId}
      where user_id = ${row.user_id} and kek_id = ${row.kek_id}`
    rotated++
  }
  return { rotated, unreadable }
}
