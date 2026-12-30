import '@tanstack/react-start/server-only'
import { recordEvent } from './audit.ts'
import type { Db } from './db.ts'
import {
  type Attempt,
  beginAttempt,
  discardAttempt,
  ipBlockedUntil,
  markSucceeded,
  markWrongCode,
  signInLockedUntil,
} from './login-attempts.ts'
import { dummyHash, hashPassword, needsRehash, verifyPassword } from './passwords.ts'
import { checkSecondStep } from './totp/store.ts'
import { findUserByUsername, isValidUsername, setPasswordHash, type User } from './users.ts'

const MAX_PASSWORD_FIELD = 1024

export type SignInRefusal = 'ip blocked' | 'username locked' | 'invalid'

export type SignInCheck = { ok: true; user: User; attempt: Attempt } | { ok: false; refusal: SignInRefusal }

/**
 * Why a sign-in is refused before its password is checked, if it is. A malformed username has no lock of its own: it is
 * refused as malformed anyway, and passkey and single sign-on attempts are kept under the empty one.
 */
async function lockReason(
  db: Db,
  username: string,
  ip: string | null,
  attempt: Attempt,
): Promise<'ip blocked' | 'username locked' | null> {
  if (await ipBlockedUntil(db, ip, attempt)) return 'ip blocked'
  if (isValidUsername(username) && (await signInLockedUntil(db, username, ip, attempt))) return 'username locked'
  return null
}

interface Tried {
  username: string
  ip: string | null
  /** What an event adds when the sign-in isn't the form's, as `{ via: 'token' }`. */
  tag: { via?: string }
}

/** Records an attempt and answers it, or why it is refused before anything is checked. */
async function begin(
  db: Db,
  { username, ip, tag }: Tried,
  passwordId?: string,
): Promise<{ attempt: Attempt; refusal: null } | { refusal: 'ip blocked' | 'username locked' }> {
  const attempt = await beginAttempt(db, { username, ip, passwordId })
  const refusal = await lockReason(db, username, ip, attempt)
  if (!refusal) return { attempt, refusal }
  await discardAttempt(db, attempt)
  await recordEvent(db, 'login.locked', { ip, detail: { username, reason: refusal, ...tag } })
  return { refusal }
}

/** Records why an attempt failed, and that the username is locked from here on when it is. */
async function failed(
  db: Db,
  { username, ip, tag }: Tried,
  userId: number | null,
  reason: string,
): Promise<{ ok: false; refusal: 'invalid' }> {
  await recordEvent(db, 'login.failed', { userId, ip, detail: { username, reason, ...tag } })
  await recordLockStart(db, { username, ip, tag }, userId)
  return { ok: false, refusal: 'invalid' }
}

async function recordLockStart(db: Db, { username, ip, tag }: Tried, userId: number | null): Promise<void> {
  if (isValidUsername(username) && (await signInLockedUntil(db, username, ip)))
    await recordEvent(db, 'login.locked', { userId, ip, detail: { username, reason: 'lock started', ...tag } })
}

/**
 * Records that a sign-in gave the right password and still needs a two-step code, which is how a stolen password shows
 * in the activity log when no code follows. The attempt is a failure until one does, so it may start a lock.
 */
export async function recordCodeRequired(
  db: Db,
  { user, ip, via }: { user: User; ip: string | null; via?: string },
): Promise<void> {
  const tag = via === undefined ? {} : { via }
  await recordEvent(db, 'login.code_required', { userId: user.id, ip, detail: tag })
  await recordLockStart(db, { username: user.username, ip, tag }, user.id)
}

/**
 * Checks a username and password. The attempt stays a failure until `finishSignIn`: for an account with two-step
 * sign-in on, only a right code (`checkSignInCode`) may come before that.
 */
export async function checkSignIn(
  db: Db,
  { username, password, ip, via }: { username: string; password: string; ip: string | null; via?: string },
): Promise<SignInCheck> {
  const tried: Tried = { username, ip, tag: via === undefined ? {} : { via } }
  const begun = await begin(db, tried)
  if (begun.refusal) return { ok: false, refusal: begun.refusal }
  const { attempt } = begun
  const fail = (userId: number | null, reason: string) => failed(db, tried, userId, reason)

  if (!isValidUsername(username) || password.length > MAX_PASSWORD_FIELD) {
    await verifyPassword(password.slice(0, MAX_PASSWORD_FIELD), await dummyHash())
    return fail(null, 'malformed')
  }

  const user = await findUserByUsername(db, username)
  if (!user || user.disabledAt) {
    await verifyPassword(password, await dummyHash())
    return fail(user?.id ?? null, user ? 'disabled' : 'unknown user')
  }
  if (user.passwordHash === null) {
    await verifyPassword(password, await dummyHash())
    return fail(user.id, 'no password')
  }
  if (!(await verifyPassword(password, user.passwordHash))) return fail(user.id, 'wrong password')

  if (needsRehash(user.passwordHash)) await setPasswordHash(db, user.id, await hashPassword(password), false)
  return { ok: true, user, attempt }
}

/**
 * Checks the two-step code of a sign-in whose password was right in `passwordAttempt`, using the code up. It is an
 * attempt of its own, under the same locks, so six digits can't be tried one after another.
 */
export async function checkSignInCode(
  db: Db,
  {
    user,
    code,
    passwordAttempt,
    ip,
    via,
  }: { user: User; code: string; passwordAttempt: Attempt; ip: string | null; via?: string },
): Promise<{ ok: true; attempt: Attempt; used: 'code' | 'recovery code' } | { ok: false; refusal: SignInRefusal }> {
  const tried: Tried = { username: user.username, ip, tag: via === undefined ? {} : { via } }
  const begun = await begin(db, tried, passwordAttempt.id)
  if (begun.refusal) return { ok: false, refusal: begun.refusal }
  const step = await checkSecondStep(db, user.id, code, { ip })
  if (step === 'wrong') {
    await markWrongCode(db, begun.attempt)
    return failed(db, tried, user.id, 'wrong code')
  }
  return { ok: true, attempt: begun.attempt, used: step === 'code' ? 'code' : 'recovery code' }
}

/**
 * Records a passwordless sign-in attempt (passkey or single sign-on) under the empty username and answers it, or null
 * when the IP is blocked (discarding the attempt and auditing `login.locked`).
 */
export async function beginPasswordlessSignIn(db: Db, ip: string | null, via: string): Promise<Attempt | null> {
  const attempt = await beginAttempt(db, { username: '', ip })
  if (await ipBlockedUntil(db, ip, attempt)) {
    await discardAttempt(db, attempt)
    await recordEvent(db, 'login.locked', { ip, detail: { reason: 'ip blocked', via } })
    return null
  }
  return attempt
}

/** Records a refused passwordless sign-in, attaching the account when one was identified. */
export async function recordPasswordlessFailure(
  db: Db,
  {
    ip,
    via,
    reason,
    user,
  }: { ip: string | null; via: string; reason: string; user?: { userId: number; username: string } },
): Promise<void> {
  await recordEvent(db, 'login.failed', {
    userId: user ? user.userId : null,
    ip,
    detail: { ...(user ? { username: user.username } : {}), reason, via },
  })
}

export async function finishSignIn(
  db: Db,
  { attempt, userId, ip, via }: { attempt: Attempt; userId: number; ip: string | null; via?: string },
): Promise<void> {
  await markSucceeded(db, attempt)
  await recordEvent(db, 'login.succeeded', { userId, ip, ...(via === undefined ? {} : { detail: { via } }) })
}
