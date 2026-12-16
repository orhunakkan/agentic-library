import '@tanstack/react-start/server-only'
import { MAX_ACCESS_TOKENS } from '../../shared/access-tokens/limits.ts'
import { recordEvent } from '../audit.ts'
import type { Db, Pool } from '../db.ts'
import { dropHandoffs } from '../handoffs.ts'
import { endUserApps } from '../oauth/store.ts'
import { endOpdsKeys } from '../opds/keys.ts'
import { deleteUserSessions, SESSION_IDLE, type SessionUser } from '../sessions.ts'
import type { Role } from '../users.ts'
import type { TokenScope } from './input.ts'

export { MAX_ACCESS_TOKENS }

const TOUCH_EVERY = '10 minutes'

export type RevokeVia =
  | 'self'
  | 'account page'
  | 'password change'
  | 'reset'
  | 'admin'
  | 'script'
  | 'sign out everywhere'

export interface AccessTokenRow {
  id: string
  name: string
  createdAt: Date
  lastUsedAt: Date | null
  expiresAt: Date
  scope: TokenScope
}

interface Raw {
  id: string
  name: string
  created_at: Date
  last_used_at: Date | null
  expires_at: Date
  scope: TokenScope
}

const toRow = (accessToken: Raw): AccessTokenRow => ({
  id: accessToken.id,
  name: accessToken.name,
  createdAt: accessToken.created_at,
  lastUsedAt: accessToken.last_used_at,
  expiresAt: accessToken.expires_at,
  scope: accessToken.scope,
})

export interface TokenUser extends SessionUser {
  tokenId: string
  scope: TokenScope
}

export async function createAccessToken(
  pool: Pool,
  {
    userId,
    tokenHash,
    name,
    days,
    scope,
    ip,
    userAgent,
  }: {
    userId: number
    tokenHash: Buffer
    name: string
    days: number
    scope: TokenScope
    ip: string | null
    userAgent: string
  },
): Promise<AccessTokenRow | 'quota'> {
  return pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    await tx`
      delete from access_tokens
      where user_id = ${userId}
        and (expires_at <= now() or coalesce(last_used_at, created_at) <= now() - ${SESSION_IDLE}::interval)`
    const [count] = await tx<{ n: string }[]>`select count(*) as n from access_tokens where user_id = ${userId}`
    if (Number(count?.n ?? 0) >= MAX_ACCESS_TOKENS) return 'quota' as const
    const [row] = await tx<Raw[]>`
      insert into access_tokens (user_id, token_hash, name, expires_at, scope, ip, user_agent)
      values (${userId}, ${tokenHash}, ${name}, now() + make_interval(days => ${days}), ${scope}, ${ip},
        ${userAgent.slice(0, 300)})
      returning id, name, created_at, last_used_at, expires_at, scope`
    if (!row) throw new Error('insert returned no row')
    return toRow(row)
  })
}

export async function findAccessToken(db: Db, tokenHash: Buffer): Promise<TokenUser | null> {
  const [row] = await db<
    {
      id: string
      user_id: string
      username: string
      role: Role
      locale: string | null
      expires_at: Date
      scope: TokenScope
      ended: boolean
      stale: boolean
    }[]
  >`
    select t.id, t.user_id, u.username, u.role, u.locale, t.expires_at, t.scope,
      (t.expires_at <= now() or coalesce(t.last_used_at, t.created_at) <= now() - ${SESSION_IDLE}::interval
        or u.disabled_at is not null) as ended,
      (t.last_used_at is null or t.last_used_at <= now() - ${TOUCH_EVERY}::interval) as stale
    from access_tokens t join users u on u.id = t.user_id
    where t.token_hash = ${tokenHash}`
  if (!row) return null
  if (row.ended) {
    await db`delete from access_tokens where id = ${row.id}`
    return null
  }
  if (row.stale) await db`update access_tokens set last_used_at = now() where id = ${row.id}`
  return {
    tokenId: row.id,
    userId: Number(row.user_id),
    username: row.username,
    role: row.role,
    locale: row.locale,
    expiresAt: row.expires_at,
    scope: row.scope,
  }
}

export async function listAccessTokens(db: Db, userId: number): Promise<AccessTokenRow[]> {
  const rows = await db<Raw[]>`
    select id, name, created_at, last_used_at, expires_at, scope from access_tokens
    where user_id = ${userId} and expires_at > now()
      and coalesce(last_used_at, created_at) > now() - ${SESSION_IDLE}::interval
    order by created_at desc, id`
  return rows.map(toRow)
}

export async function revokeAccessToken(db: Db, userId: number, id: string): Promise<boolean> {
  const result = await db`delete from access_tokens where user_id = ${userId} and id = ${id}`
  return result.count > 0
}

export interface AccessEnded {
  sessionsEnded: number
  tokensEnded: number
  opdsKeysEnded: number
  /** Connected apps. */
  appsEnded: number
}

export async function endUserAccess(
  db: Db,
  userId: number,
  { keep, via, ip = null }: { keep?: Buffer; via: RevokeVia; ip?: string | null },
): Promise<AccessEnded> {
  const sessionsEnded = await deleteUserSessions(db, userId, keep)
  const tokens = await db<{ id: string }[]>`delete from access_tokens where user_id = ${userId} returning id`
  for (const { id } of tokens) await recordEvent(db, 'token.revoked', { userId, ip, detail: { id, via } })
  /** And a sign-in with the old password, still waiting for its two-step code. */
  await dropHandoffs(db, userId, 'sign-in-code')
  const opdsKeysEnded = await endOpdsKeys(db, userId, { via, ip })
  const appsEnded = await endUserApps(db, userId, { via, ip })
  return { sessionsEnded, tokensEnded: tokens.length, opdsKeysEnded, appsEnded }
}

/** What ended, for an audit event's detail: the sessions always, the tokens, e-reader keys and connected apps when any did. */
export function endedDetail({ sessionsEnded, tokensEnded, opdsKeysEnded, appsEnded }: AccessEnded): {
  sessionsEnded: number
  tokensEnded?: number
  opdsKeysEnded?: number
  appsEnded?: number
} {
  return {
    sessionsEnded,
    ...(tokensEnded > 0 ? { tokensEnded } : {}),
    ...(opdsKeysEnded > 0 ? { opdsKeysEnded } : {}),
    ...(appsEnded > 0 ? { appsEnded } : {}),
  }
}

export async function sweepAccessTokens(db: Db): Promise<void> {
  await db`
    delete from access_tokens
    where expires_at <= now() or coalesce(last_used_at, created_at) <= now() - ${SESSION_IDLE}::interval`
}
