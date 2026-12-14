import { vi } from 'vitest'
import { sessionCookieName } from '~/server/auth.ts'
import { getConfig } from '~/server/config.ts'
import type { Db } from '~/server/db.ts'
import { hashToken, newSessionToken } from '~/server/security.ts'
import { createSession } from '~/server/sessions.ts'
import { createUser, type Role, type User } from '~/server/users.ts'
import { PASSWORD_HASH } from './user-rows'

export function testUser(db: Db, username: string, passwordHash: string | null, role: Role = 'member'): Promise<User> {
  return createUser(db, username, passwordHash, role)
}

/** Signs `userId` in with a new session, and answers the cookie a request sends it in. */
export async function sessionCookie(db: Db, userId: number): Promise<string> {
  const token = newSessionToken()
  await createSession(db, { tokenHash: hashToken(token), userId, ip: null, userAgent: 'test' })
  return `${sessionCookieName()}=${token}`
}

let readers = 0

/** A new member, `reader-<n>`, with a password hash no password matches. */
export function newReader(db: Db): Promise<User> {
  return testUser(db, `reader-${++readers}`, PASSWORD_HASH)
}

/** A new reader with a session: the user, and the cookie a request sends the session in. */
export async function signedInReader(db: Db): Promise<{ user: User; cookie: string }> {
  const user = await newReader(db)
  return { user, cookie: await sessionCookie(db, user.id) }
}

/**
 * A new reader, with the global `fetch` stubbed so the app's client code reaches `route` with each request it makes:
 * from the app's own origin and, unless `signedOut`, with the reader's cookie. A route throws for a path it doesn't
 * serve.
 */
export async function clientSignedIn(
  db: Db,
  { signedOut = false }: { signedOut?: boolean },
  route: (request: Request, path: string) => Promise<Response>,
): Promise<{ user: User; cookie: string }> {
  const reader = await signedInReader(db)
  const origin = getConfig().appOrigin
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    headers.set('origin', origin)
    if (!signedOut) headers.set('cookie', reader.cookie)
    return route(new Request(`${origin}${path}`, { ...init, headers }), path)
  })
  return reader
}
