import { sessionCookieName } from '~/server/auth.ts'
import type { Db } from '~/server/db.ts'
import { hashToken, newSessionToken } from '~/server/security.ts'
import { createSession } from '~/server/sessions.ts'
import { createUser, type Role, type User } from '~/server/users.ts'

export function testUser(db: Db, username: string, passwordHash: string | null, role: Role = 'member'): Promise<User> {
  return createUser(db, username, passwordHash, role)
}

/** Signs `userId` in with a new session, and answers the cookie a request sends it in. */
export async function sessionCookie(db: Db, userId: number): Promise<string> {
  const token = newSessionToken()
  await createSession(db, { tokenHash: hashToken(token), userId, ip: null, userAgent: 'test' })
  return `${sessionCookieName()}=${token}`
}
