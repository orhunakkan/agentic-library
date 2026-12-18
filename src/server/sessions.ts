import '@tanstack/react-start/server-only'
import type { Db } from './db.ts'
import type { Role } from './users.ts'

const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60
export const SESSION_IDLE = '7 days'
const TOUCH_EVERY = '10 minutes'

export interface SessionUser {
  userId: number
  username: string
  role: Role
  expiresAt: Date
  /** The language the account chose for its pages, or null to follow the browser's. */
  locale: string | null
  /** The session's own token hash, when the reader came by the session cookie rather than an access token. */
  sessionTokenHash?: Buffer
}

/** The columns a session's, access token's or app token's lookup reads about its reader. */
export interface SessionUserRow {
  user_id: string
  username: string
  role: Role
  locale: string | null
  expires_at: Date
}

/** The reader a session or token row stands for. */
export function sessionUserOf(row: SessionUserRow): SessionUser {
  return {
    userId: Number(row.user_id),
    username: row.username,
    role: row.role,
    locale: row.locale,
    expiresAt: row.expires_at,
  }
}

/** How long a confirmation at the single sign-on provider stands in for the password, for one change. */
const REAUTH_WINDOW = '5 minutes'

export async function createSession(
  db: Db,
  { tokenHash, userId, ip, userAgent }: { tokenHash: Buffer; userId: number; ip: string | null; userAgent: string },
): Promise<{ expiresAt: Date }> {
  const [row] = await db<{ expires_at: Date }[]>`
    insert into sessions (token_hash, user_id, expires_at, ip, user_agent)
    values (${tokenHash}, ${userId}, now() + make_interval(secs => ${SESSION_MAX_AGE_SECONDS}), ${ip},
      ${userAgent.slice(0, 300)})
    returning expires_at`
  if (!row) throw new Error('insert returned no row')
  return { expiresAt: row.expires_at }
}

export async function findSession(db: Db, tokenHash: Buffer): Promise<SessionUser | null> {
  const [row] = await db<(SessionUserRow & { ended: boolean; stale: boolean })[]>`
    select s.user_id, u.username, u.role, u.locale, s.expires_at,
      (s.expires_at <= now() or s.last_seen_at <= now() - ${SESSION_IDLE}::interval or u.disabled_at is not null)
        as ended,
      s.last_seen_at <= now() - ${TOUCH_EVERY}::interval as stale
    from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash}`
  if (!row) return null
  if (row.ended) {
    await deleteSession(db, tokenHash)
    return null
  }
  if (row.stale) await db`update sessions set last_seen_at = now() where token_hash = ${tokenHash}`
  return { ...sessionUserOf(row), sessionTokenHash: tokenHash }
}

/** Notes that the session's reader just signed in again at the single sign-on provider. */
export async function markReauthenticated(db: Db, tokenHash: Buffer): Promise<void> {
  await db`update sessions set reauthenticated_at = now() where token_hash = ${tokenHash}`
}

/** Whether the session confirmed at the provider in the last 5 minutes, and hasn't used it yet. */
export async function isReauthenticated(db: Db, tokenHash: Buffer): Promise<boolean> {
  const [row] = await db`
    select 1 from sessions
    where token_hash = ${tokenHash} and reauthenticated_at > now() - ${REAUTH_WINDOW}::interval`
  return row !== undefined
}

/** Uses up the session's confirmation, if it has a fresh one: true once per confirmation. */
export async function takeReauthentication(db: Db, tokenHash: Buffer): Promise<boolean> {
  const rows = await db`
    update sessions set reauthenticated_at = null
    where token_hash = ${tokenHash} and reauthenticated_at > now() - ${REAUTH_WINDOW}::interval
    returning 1`
  return rows.length === 1
}

export async function deleteSession(db: Db, tokenHash: Buffer): Promise<void> {
  await db`delete from sessions where token_hash = ${tokenHash}`
}

export async function deleteUserSessions(db: Db, userId: number, keep?: Buffer): Promise<number> {
  const result = keep
    ? await db`delete from sessions where user_id = ${userId} and token_hash <> ${keep}`
    : await db`delete from sessions where user_id = ${userId}`
  return result.count
}

export interface SessionInfo {
  current: boolean
  createdAt: Date
  lastSeenAt: Date
  ip: string | null
  userAgent: string | null
}

export async function listSessions(db: Db, userId: number, current: Buffer): Promise<SessionInfo[]> {
  const rows = await db<
    { current: boolean; created_at: Date; last_seen_at: Date; ip: string | null; user_agent: string | null }[]
  >`
    select token_hash = ${current} as current, created_at, last_seen_at, host(ip) as ip, user_agent
    from sessions
    where user_id = ${userId} and expires_at > now() and last_seen_at > now() - ${SESSION_IDLE}::interval
    order by (token_hash = ${current}) desc, last_seen_at desc`
  return rows.map((session) => ({
    current: session.current,
    createdAt: session.created_at,
    lastSeenAt: session.last_seen_at,
    ip: session.ip,
    userAgent: session.user_agent,
  }))
}

export async function sweepSessions(db: Db): Promise<void> {
  await db`delete from sessions where expires_at <= now() or last_seen_at <= now() - ${SESSION_IDLE}::interval`
}
