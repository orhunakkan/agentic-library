import '@tanstack/react-start/server-only'
import { recordEvent } from './audit.ts'
import type { Db } from './db.ts'
import { beginAttempt, discardAttempt, markSucceeded, signInLockedUntil } from './login-attempts.ts'
import { verifyPassword } from './passwords.ts'
import { type SessionUser, takeReauthentication } from './sessions.ts'
import { findUserById } from './users.ts'

const MAX_FIELD = 1024

export type RecheckVia = 'change password' | 'delete account' | 'email' | 'passkey' | 'sso link' | 'token' | 'opds key'

/**
 * Checks a signed-in reader's password again before a change that needs it, counting towards the username's lock as
 * a sign-in does. `locked` while the username is locked for a sign-in from `ip`, whatever the password. An account with
 * no password passes when its session confirmed at the single sign-on provider in the last 5 minutes, which uses the
 * confirmation up.
 */
export async function recheckPassword(
  db: Db,
  session: SessionUser,
  password: string,
  ip: string | null,
  via: RecheckVia,
): Promise<'ok' | 'wrong' | 'locked'> {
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
  if (!passed) return 'wrong'
  await markSucceeded(db, attempt)
  return 'ok'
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
