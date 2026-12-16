import '@tanstack/react-start/server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { isUuid } from '../../shared/uuid.ts'
import type { TokenScope } from '../access-tokens/input.ts'
import type { RevokeVia } from '../access-tokens/store.ts'
import { recordEvent } from '../audit.ts'
import type { Db, Pool } from '../db.ts'
import { takePace } from '../pace.ts'
import { hashToken, newOauthToken } from '../security.ts'
import type { SessionUser } from '../sessions.ts'
import type { Role } from '../users.ts'

/**
 * The connections readers allow apps, and their codes and tokens, kept as SHA-256 alone.
 *
 * Every exchange of a token first locks its connection's row, so two uses of a token at once, or a use as it is ended,
 * take turns. Before that it locks the reader's user row, as a password reset, disabling the account and deleting it do
 * before they end the connections: in one order, so no two wait for each other. Recording that a connection ended needs
 * that row too.
 */

/** How long an app has to redeem the code it is sent back with. */
const CODE_SECONDS = 2 * 60
export const ACCESS_SECONDS = 60 * 60
/** Counted from each refresh token's issue, so a connection not used for this long ends. */
const REFRESH_SECONDS = 30 * 24 * 60 * 60
/** How long a refresh token still works after its first use, for an answer that was lost or two refreshes that met. */
const REUSE_GRACE_SECONDS = 60
/** The most connections a reader keeps: one more ends the longest unused. */
export const MAX_CONNECTED_APPS = 20

const TOUCH_EVERY = '10 minutes'

/** How a connection ended: with the reader's other access, by the app, or for what was done with its tokens. */
type AppEndedVia = RevokeVia | 'app' | 'limit' | 'reused code' | 'reused refresh token'

interface EndedApp {
  id: string
  user_id: string
  client_id: string
  name: string
}

/** The host an app's client id is at, which is what says who it is: the name is whatever the app chose. */
export const clientHost = (clientId: string): string => new URL(clientId).host

/** Records `connected_app.removed` for each connection deleted. */
async function recordEnded(db: Db, apps: readonly EndedApp[], via: AppEndedVia, ip: string | null): Promise<void> {
  for (const { id, user_id, client_id, name } of apps)
    await recordEvent(db, 'connected_app.removed', {
      userId: Number(user_id),
      ip,
      detail: { id, name, client: clientHost(client_id), via },
    })
}

export interface NewConnection {
  userId: number
  clientId: string
  name: string
  scope: TokenScope
  redirectUri: string
  /** The PKCE challenge, S256 in base64url. */
  codeChallenge: string
  ip: string | null
  /** What the reader was let allow it by, which may have ended since: see `stillAllowed`. */
  by: { sessionTokenHash: Buffer; passwordChangedAt: Date }
}

/**
 * Whether the session and the password an Allow was checked with are still the reader's, with their user row locked. A
 * password change, or signing out everywhere, ends the connections there are, and would miss one made just after.
 */
async function stillAllowed(tx: Db, userId: number, by: NewConnection['by']): Promise<boolean> {
  const [user] = await tx<{ password_changed_at: Date }[]>`
    select password_changed_at from users where id = ${userId} for no key update`
  if (user?.password_changed_at.getTime() !== by.passwordChangedAt.getTime()) return false
  return (await tx`select 1 from sessions where user_id = ${userId} and token_hash = ${by.sessionTokenHash}`).count > 0
}

/**
 * Stores a connection the reader allowed, and answers the code its app redeems, or null when what they allowed it by
 * has ended meanwhile. It isn't listed until its app redeems the code.
 */
export function createConnection(
  pool: Pool,
  { userId, clientId, name, scope, redirectUri, codeChallenge, ip, by }: NewConnection,
): Promise<{ id: string; code: string } | null> {
  return pool.begin(async (tx) => {
    if (!(await stillAllowed(tx, userId, by))) return null
    const [app] = await tx<{ id: string }[]>`
      insert into connected_apps (user_id, client_id, name, scope) values (${userId}, ${clientId}, ${name}, ${scope})
      returning id`
    if (!app) throw new Error('insert returned no row')
    const code = newOauthToken('code')
    await tx`
      insert into oauth_tokens (token_hash, app_id, kind, code_challenge, redirect_uri, expires_at)
      values (${hashToken(code)}, ${app.id}, 'code', ${codeChallenge}, ${redirectUri},
        now() + make_interval(secs => ${CODE_SECONDS}))`
    await recordEvent(tx, 'connected_app.added', {
      userId,
      ip,
      detail: { id: app.id, name, client: clientHost(clientId), scope },
    })
    return { id: app.id, code }
  })
}

export interface TokenPair {
  accessToken: string
  refreshToken: string
  scope: TokenScope
}

type LockedApp = EndedApp & { scope: TokenScope; disabled: boolean }

/** The id of the reader whose connection a token belongs to, to lock their row by. */
const ownerOf = (db: Db, tokenHash: Buffer) => db`(
  select a.user_id from oauth_tokens t join connected_apps a on a.id = t.app_id where t.token_hash = ${tokenHash})`

/** The connection a token of `kind` belongs to, locked until the transaction ends, or null when there is none. */
async function lockAppOf(tx: Db, tokenHash: Buffer, kind: 'code' | 'refresh'): Promise<LockedApp | null> {
  const [app] = await tx<LockedApp[]>`
    select a.id, a.user_id, a.client_id, a.name, a.scope, u.disabled_at is not null as disabled
    from connected_apps a join users u on u.id = a.user_id
    where a.id = (select app_id from oauth_tokens where token_hash = ${tokenHash} and kind = ${kind})
    for update of a`
  return app ?? null
}

/** Ends a connection whose code or refresh token was used by someone who shouldn't have it. */
async function endStolen(tx: Db, app: LockedApp, via: AppEndedVia, ip: string | null): Promise<null> {
  await tx`delete from connected_apps where id = ${app.id}`
  await recordEnded(tx, [app], via, ip)
  return null
}

async function issue(tx: Db, app: LockedApp): Promise<TokenPair> {
  const accessToken = newOauthToken('access')
  const refreshToken = newOauthToken('refresh')
  await tx`
    insert into oauth_tokens (token_hash, app_id, kind, expires_at)
    values (${hashToken(accessToken)}, ${app.id}, 'access', now() + make_interval(secs => ${ACCESS_SECONDS})),
      (${hashToken(refreshToken)}, ${app.id}, 'refresh', now() + make_interval(secs => ${REFRESH_SECONDS}))`
  return { accessToken, refreshToken, scope: app.scope }
}

/** Whether `verifier` is the one `challenge` was made from, by S256. */
function verifies(verifier: string, challenge: string): boolean {
  const expected = Buffer.from(challenge, 'base64url')
  const given = createHash('sha256').update(verifier).digest()
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** Ends the reader's longest unused connections past the most they may have, sparing the one just made. */
async function endPastLimit(tx: Db, app: LockedApp, ip: string | null): Promise<void> {
  const dropped = await tx<EndedApp[]>`
    delete from connected_apps where id in (
      select id from connected_apps
      where user_id = ${app.user_id} and connected_at is not null and id <> ${app.id}
      order by coalesce(last_used_at, connected_at) desc, id
      offset ${MAX_CONNECTED_APPS - 1})
    returning id, user_id, client_id, name`
  await recordEnded(tx, dropped, 'limit', ip)
}

export interface CodeRedemption {
  code: string
  clientId: string
  /** Null when the app sent none, as OAuth 2.1 lets it: the verifier ties the code to it all the same. */
  redirectUri: string | null
  verifier: string
  ip: string | null
}

/**
 * Exchanges a code for a connection's first tokens, once, or answers null when it can't be. A code used before has been
 * seen by someone it wasn't meant for, so it ends the connection, whoever sends it. One sent with the wrong client,
 * address or verifier is refused and left for the app it was made for.
 */
export function redeemCode(
  pool: Pool,
  { code, clientId, redirectUri, verifier, ip }: CodeRedemption,
): Promise<TokenPair | null> {
  const tokenHash = hashToken(code)
  return pool.begin(async (tx): Promise<TokenPair | null> => {
    /** For an update, as `endPastLimit` counts the reader's connections: two codes at once take turns. */
    await tx`select id from users where id = ${ownerOf(tx, tokenHash)} for no key update`
    const app = await lockAppOf(tx, tokenHash, 'code')
    if (!app) return null
    const [stored] = await tx<{ challenge: string; redirect_uri: string; used: boolean; expired: boolean }[]>`
      select code_challenge as challenge, redirect_uri, used_at is not null as used, expires_at <= now() as expired
      from oauth_tokens where token_hash = ${tokenHash}`
    if (!stored) return null
    if (stored.used) return endStolen(tx, app, 'reused code', ip)
    if (stored.expired || app.disabled || app.client_id !== clientId) return null
    if (redirectUri !== null && redirectUri !== stored.redirect_uri) return null
    if (!verifies(verifier, stored.challenge)) return null
    await tx`update oauth_tokens set used_at = now() where token_hash = ${tokenHash}`
    await tx`update connected_apps set connected_at = now() where id = ${app.id}`
    await endPastLimit(tx, app, ip)
    return issue(tx, app)
  })
}

/**
 * Exchanges a refresh token for a new pair, or answers null when it can't be, or when to try again for a connection that
 * has refreshed too often: each refresh leaves a row for 30 days. The used one works again for a minute from its first
 * use; after that it is taken as stolen, and the connection is ended.
 */
export async function refreshTokens(
  pool: Pool,
  { token, clientId, ip }: { token: string; clientId: string; ip: string | null },
): Promise<TokenPair | { retryAt: Date } | null> {
  const tokenHash = hashToken(token)
  const [known] = await pool<{ app_id: string }[]>`
    select app_id from oauth_tokens where token_hash = ${tokenHash} and kind = 'refresh'`
  if (!known) return null
  const retryAt = await takePace(pool, 'oauth-refresh', known.app_id)
  if (retryAt) return { retryAt }
  return pool.begin(async (tx): Promise<TokenPair | null> => {
    await tx`select id from users where id = ${ownerOf(tx, tokenHash)} for key share`
    const app = await lockAppOf(tx, tokenHash, 'refresh')
    if (!app) return null
    const [stored] = await tx<{ stolen: boolean | null; expired: boolean }[]>`
      select used_at <= now() - make_interval(secs => ${REUSE_GRACE_SECONDS}) as stolen, expires_at <= now() as expired
      from oauth_tokens where token_hash = ${tokenHash}`
    if (!stored) return null
    if (stored.stolen) return endStolen(tx, app, 'reused refresh token', ip)
    if (stored.expired || app.disabled || app.client_id !== clientId) return null
    await tx`update oauth_tokens set used_at = coalesce(used_at, now()) where token_hash = ${tokenHash}`
    return issue(tx, app)
  })
}

/** Who an app's access token acts for, and which connection it is. */
export interface AppUser extends SessionUser {
  appId: string
  scope: TokenScope
}

/**
 * The reader whose app this access token is, or null when there is no such token, it has expired or they are disabled.
 * Notes the connection's use, at most every 10 minutes.
 */
export async function findAppToken(db: Db, tokenHash: Buffer): Promise<AppUser | null> {
  const [row] = await db<
    {
      id: string
      user_id: string
      username: string
      role: Role
      locale: string | null
      expires_at: Date
      scope: TokenScope
      stale: boolean
    }[]
  >`
    select a.id, a.user_id, u.username, u.role, u.locale, t.expires_at, a.scope,
      (a.last_used_at is null or a.last_used_at <= now() - ${TOUCH_EVERY}::interval) as stale
    from oauth_tokens t join connected_apps a on a.id = t.app_id join users u on u.id = a.user_id
    where t.token_hash = ${tokenHash} and t.kind = 'access' and t.expires_at > now() and u.disabled_at is null`
  if (!row) return null
  if (row.stale) await db`update connected_apps set last_used_at = now() where id = ${row.id}`
  return {
    appId: row.id,
    userId: Number(row.user_id),
    username: row.username,
    role: row.role,
    locale: row.locale,
    expiresAt: row.expires_at,
    scope: row.scope,
  }
}

export interface ConnectedAppRow {
  id: string
  clientId: string
  name: string
  scope: TokenScope
  connectedAt: Date
  lastUsedAt: Date | null
}

/** The reader's connected apps, newest first: not those whose app hasn't come for its code, nor those run out. */
export async function listApps(db: Db, userId: number): Promise<ConnectedAppRow[]> {
  return db<ConnectedAppRow[]>`
    select a.id, a.client_id as "clientId", a.name, a.scope, a.connected_at as "connectedAt",
      a.last_used_at as "lastUsedAt"
    from connected_apps a
    where a.user_id = ${userId} and a.connected_at is not null
      and exists (select 1 from oauth_tokens t where t.app_id = a.id and t.kind = 'refresh' and t.expires_at > now())
    order by a.connected_at desc, a.id`
}

/** Ends one of the reader's connections from the account page, answering its name, or null when they have no such one. */
export async function endApp(db: Db, userId: number, id: string, ip: string | null): Promise<string | null> {
  if (!isUuid(id)) return null
  const ended = await db<EndedApp[]>`
    delete from connected_apps where user_id = ${userId} and id = ${id} returning id, user_id, client_id, name`
  await recordEnded(db, ended, 'account page', ip)
  return ended[0]?.name ?? null
}

/** Ends the connection an access or refresh token belongs to, as its app asks when it is done with it. */
export async function endAppOfToken(db: Db, token: string, ip: string | null): Promise<void> {
  const ended = await db<EndedApp[]>`
    delete from connected_apps where id = (
      select app_id from oauth_tokens where token_hash = ${hashToken(token)} and kind in ('access', 'refresh'))
    returning id, user_id, client_id, name`
  await recordEnded(db, ended, 'app', ip)
}

/** Ends every connection of the reader, and answers how many there were. */
export async function endUserApps(
  db: Db,
  userId: number,
  { via, ip }: { via: RevokeVia; ip: string | null },
): Promise<number> {
  const ended = await db<EndedApp[]>`
    delete from connected_apps where user_id = ${userId} returning id, user_id, client_id, name`
  await recordEnded(db, ended, via, ip)
  return ended.length
}

/** Deletes expired tokens, and then the connections left with none: unused for 30 days, or never redeemed. */
export async function sweepApps(db: Db): Promise<void> {
  await db`delete from oauth_tokens where expires_at <= now()`
  await db`
    delete from connected_apps a where not exists (select 1 from oauth_tokens t where t.app_id = a.id)`
}
