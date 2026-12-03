import '@tanstack/react-start/server-only'
import { recordEvent } from './audit.ts'
import type { Db } from './db.ts'
import { beginAttempt, discardAttempt, markSucceeded, usernameLockedUntil } from './login-attempts.ts'
import { verifyPassword } from './passwords.ts'
import type { SessionUser } from './sessions.ts'
import { findUserById } from './users.ts'

const MAX_FIELD = 1024

export type RecheckVia = 'change password' | 'delete account' | 'email' | 'passkey' | 'token'

/**
 * Checks a signed-in reader's password again before a change that needs it, counting towards the username's lock as
 * a sign-in does. `locked` while the username is locked, whatever the password.
 */
export async function recheckPassword(
  db: Db,
  session: SessionUser,
  password: string,
  ip: string | null,
  via: RecheckVia,
): Promise<'ok' | 'wrong' | 'locked'> {
  const attempt = await beginAttempt(db, { username: session.username, ip })
  if (await usernameLockedUntil(db, session.username, attempt)) {
    await discardAttempt(db, attempt)
    await recordEvent(db, 'login.locked', {
      userId: session.userId,
      ip,
      detail: { username: session.username, reason: 'username locked', via },
    })
    return 'locked'
  }
  const user = await findUserById(db, session.userId)
  if (!user?.passwordHash || password.length > MAX_FIELD || !(await verifyPassword(password, user.passwordHash)))
    return 'wrong'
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
