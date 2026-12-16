import '@tanstack/react-start/server-only'
import { recordEvent } from './audit.ts'
import { getConfig } from './config.ts'
import type { Db } from './db.ts'
import {
  type Attempt,
  beginAttempt,
  discardAttempt,
  markSucceeded,
  markWrongCode,
  signInLockedUntil,
} from './login-attempts.ts'
import { verifyPassword } from './passwords.ts'
import { isReauthenticated, type SessionUser, takeReauthentication } from './sessions.ts'
import { checkSecondStep, twoStepOn } from './totp/store.ts'
import { findUserById } from './users.ts'

const MAX_FIELD = 1024

/**
 * How an account with no password confirms a change: the single sign-on provider's name, or null while the server has
 * none, and whether this session confirmed there in the last 5 minutes.
 */
export interface Confirmation {
  name: string | null
  confirmed: boolean
}

/** How the reader confirms in place of a password, for a form that asks for one; null when they have a password. */
export async function confirmationFor(db: Db, { userId, sessionTokenHash }: SessionUser): Promise<Confirmation | null> {
  if ((await findUserById(db, userId))?.passwordHash) return null
  return {
    name: getConfig().oidc?.name ?? null,
    confirmed: sessionTokenHash !== undefined && (await isReauthenticated(db, sessionTokenHash)),
  }
}

export type RecheckVia =
  | 'change password'
  | 'delete account'
  | 'email'
  | 'passkey'
  | 'sso link'
  | 'token'
  | 'opds key'
  | 'two-step'
  | 'webhook'
  | 'connected app'

/**
 * The checks below. Once the password is right, `settle` decides what the attempt counts as: a success clears the
 * username's failures, wrong two-step codes among them, so the password alone must not be one while two-step is on.
 */
async function recheck<Refusal extends string>(
  db: Db,
  session: SessionUser,
  password: string,
  ip: string | null,
  via: RecheckVia,
  settle: (attempt: Attempt) => Promise<'ok' | Refusal>,
): Promise<'ok' | 'wrong' | 'locked' | Refusal> {
  const attempt = await beginAttempt(db, { username: session.username, ip })
  if (await signInLockedUntil(db, session.username, ip, attempt)) {
    await discardAttempt(db, attempt)
    await recordEvent(db, 'login.locked', {
      userId: session.userId,
      ip,
      detail: { username: session.username, reason: 'username locked', via },
    })
    return 'locked'
  }
  const user = await findUserById(db, session.userId)
  /** An account with no password confirms at its single sign-on provider instead, once per change. */
  const passed =
    user?.passwordHash === null
      ? session.sessionTokenHash !== undefined && (await takeReauthentication(db, session.sessionTokenHash))
      : !!user?.passwordHash && password.length <= MAX_FIELD && (await verifyPassword(password, user.passwordHash))
  return passed ? settle(attempt) : 'wrong'
}

/**
 * Checks a signed-in reader's password again before a change that needs it, counting towards the username's lock as
 * a sign-in does. `locked` while the username is locked for a sign-in from `ip`, whatever the password. An account with
 * no password passes when its session confirmed at the single sign-on provider in the last 5 minutes, which uses the
 * confirmation up.
 */
export function recheckPassword(
  db: Db,
  session: SessionUser,
  password: string,
  ip: string | null,
  via: RecheckVia,
): Promise<'ok' | 'wrong' | 'locked'> {
  return recheck(db, session, password, ip, via, async (attempt) => {
    if (await twoStepOn(db, session.userId)) await discardAttempt(db, attempt)
    else await markSucceeded(db, attempt)
    return 'ok'
  })
}

/** As `recheckPassword`, and checks a two-step code with it, using the code up: both right, or one failed attempt. */
export function recheckPasswordAndCode(
  db: Db,
  session: SessionUser,
  { password, code }: { password: string; code: string },
  ip: string | null,
  via: RecheckVia,
): Promise<'ok' | 'wrong' | 'wrong code' | 'locked'> {
  return recheck(db, session, password, ip, via, async (attempt) => {
    if ((await checkSecondStep(db, session.userId, code, { ip })) === 'wrong') {
      await markWrongCode(db, attempt)
      return 'wrong code'
    }
    await markSucceeded(db, attempt)
    return 'ok'
  })
}

export async function checkCurrentPassword(
  db: Db,
  session: SessionUser,
  password: string,
  ip: string | null,
  via: RecheckVia,
): Promise<boolean> {
  return (await recheckPassword(db, session, password, ip, via)) === 'ok'
}
