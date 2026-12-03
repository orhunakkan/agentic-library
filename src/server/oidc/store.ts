import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import * as client from 'openid-client'
import { DEFAULT_AFTER_SIGN_IN } from '../../shared/lib/safe-next.ts'
import type { Db } from '../db.ts'
import type { Role } from '../users.ts'

/** What a trip to the provider is for: signing in, linking the signed-in account, or confirming a change. */
export type StateIntent = 'sign-in' | 'link' | 'confirm'

/** How long the provider has to send the reader back. */
const STATE_TTL_SECONDS = 600
const MAX_NEXT = 1000

const hashState = (state: string): Buffer => createHash('sha256').update(state).digest()

export interface MadeState {
  state: string
  nonce: string
  codeVerifier: string
}

/**
 * Starts a trip to the provider: a new state, nonce and PKCE verifier, from `openid-client`'s random helpers. Only the
 * state's SHA-256 is stored; the state itself goes in the reader's cookie and the authorization URL.
 */
export async function makeState(
  db: Db,
  { intent, userId, next, ip }: { intent: StateIntent; userId: number | null; next: string; ip: string | null },
): Promise<MadeState> {
  const made = {
    state: client.randomState(),
    nonce: client.randomNonce(),
    codeVerifier: client.randomPKCECodeVerifier(),
  }
  const kept = next.length > MAX_NEXT ? DEFAULT_AFTER_SIGN_IN : next
  await sweepStates(db)
  await db`
    insert into oidc_states (state_hash, intent, user_id, code_verifier, nonce, next, ip, expires_at)
    values (${hashState(made.state)}, ${intent}, ${userId}, ${made.codeVerifier}, ${made.nonce}, ${kept}, ${ip},
      now() + make_interval(secs => ${STATE_TTL_SECONDS}))`
  return made
}

export interface TakenState {
  intent: StateIntent
  userId: number | null
  codeVerifier: string
  nonce: string
  next: string
}

/**
 * Uses a state once, if it is unexpired and, for a link or confirmation, was made for `userId` (the signed-in
 * reader's id, or null). A sign-in's state is taken whoever is signed in. Null for any other state.
 */
export async function takeState(db: Db, state: string, userId: number | null): Promise<TakenState | null> {
  const [row] = await db<
    { intent: StateIntent; user_id: string | null; code_verifier: string; nonce: string; next: string }[]
  >`
    update oidc_states set used_at = now()
    where state_hash = ${hashState(state)} and used_at is null and expires_at > now()
      and (intent = 'sign-in' or user_id = ${userId})
    returning intent, user_id, code_verifier, nonce, next`
  if (!row) return null
  return {
    intent: row.intent,
    userId: row.user_id === null ? null : Number(row.user_id),
    codeVerifier: row.code_verifier,
    nonce: row.nonce,
    next: row.next,
  }
}

/** When `ip` started trips to the provider after `since`, for the rate limit. */
export async function stateTimes(db: Db, ip: string, since: Date): Promise<Date[]> {
  const rows = await db<{ created_at: Date }[]>`
    select created_at from oidc_states where ip = ${ip}::inet and created_at > ${since}`
  return rows.map((r) => r.created_at)
}

export async function sweepStates(db: Db): Promise<void> {
  await db`delete from oidc_states where created_at < now() - interval '1 hour'`
}

export interface Identity {
  id: string
  userId: number
  issuer: string
  subject: string
  email: string | null
  createdAt: Date
  lastUsedAt: Date | null
}

interface IdentityRow {
  id: string
  user_id: string
  issuer: string
  subject: string
  email: string | null
  created_at: Date
  last_used_at: Date | null
}

const toIdentity = (row: IdentityRow): Identity => ({
  id: row.id,
  userId: Number(row.user_id),
  issuer: row.issuer,
  subject: row.subject,
  email: row.email,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
})

export interface IdentityOwner extends Identity {
  username: string
  role: Role
  disabled: boolean
}

/** The account the provider's `subject` is linked to, with its standing, or null when it isn't linked. */
export async function findIdentity(db: Db, issuer: string, subject: string): Promise<IdentityOwner | null> {
  const [row] = await db<(IdentityRow & { username: string; role: Role; disabled: boolean })[]>`
    select i.id, i.user_id, i.issuer, i.subject, i.email, i.created_at, i.last_used_at,
      u.username, u.role, u.disabled_at is not null as disabled
    from user_identities i join users u on u.id = i.user_id
    where i.issuer = ${issuer} and i.subject = ${subject}`
  return row ? { ...toIdentity(row), username: row.username, role: row.role, disabled: row.disabled } : null
}

/**
 * Links an identity to an account. `taken` when another account holds it, and `already` when the account has another
 * identity from this provider. Linking the same identity to the same account again is `linked`.
 */
export async function linkIdentity(
  db: Db,
  { userId, issuer, subject, email }: { userId: number; issuer: string; subject: string; email: string | null },
): Promise<'linked' | 'taken' | 'already'> {
  const inserted = await db`
    insert into user_identities (user_id, issuer, subject, email)
    values (${userId}, ${issuer}, ${subject}, ${email})
    on conflict do nothing
    returning id`
  if (inserted.length > 0) return 'linked'
  const [holder] = await db<{ user_id: string }[]>`
    select user_id from user_identities where issuer = ${issuer} and subject = ${subject}`
  if (holder) return Number(holder.user_id) === userId ? 'linked' : 'taken'
  return 'already'
}

export async function unlinkIdentity(db: Db, userId: number, issuer: string): Promise<boolean> {
  const result = await db`delete from user_identities where user_id = ${userId} and issuer = ${issuer}`
  return result.count > 0
}

export async function identitiesOf(db: Db, userId: number): Promise<Identity[]> {
  const rows = await db<IdentityRow[]>`
    select id, user_id, issuer, subject, email, created_at, last_used_at
    from user_identities where user_id = ${userId} order by created_at, id`
  return rows.map(toIdentity)
}

export async function touchIdentity(db: Db, id: string): Promise<void> {
  await db`update user_identities set last_used_at = now() where id = ${id}`
}
