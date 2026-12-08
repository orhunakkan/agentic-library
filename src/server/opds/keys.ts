import '@tanstack/react-start/server-only'
import { MAX_OPDS_KEYS, OPDS_KEY_IDLE_DAYS } from '../../shared/opds/limits.ts'
import type { RevokeVia } from '../access-tokens/store.ts'
import { recordEvent } from '../audit.ts'
import type { Db, Pool } from '../db.ts'
import { syncKeyHash } from '../security.ts'
import type { Role } from '../users.ts'

export { MAX_OPDS_KEYS }

const TOUCH_EVERY = '10 minutes'

export interface OpdsKeyRow {
  id: string
  name: string
  createdAt: Date
  lastUsedAt: Date | null
  /** Whether KOReader's progress sync can sign in with it: false for a key made before sync, which has no hash. */
  sync: boolean
}

/** Who a key signs in to KOReader's progress sync: its owner, and the key's id. */
export interface SyncKeyOwner {
  userId: number
  username: string
  keyId: string
}

/** Who an e-reader key signs in: its owner, and the key's id. */
export interface OpdsKeyOwner {
  userId: number
  username: string
  role: Role
  keyId: string
}

interface Raw {
  id: string
  name: string
  created_at: Date
  last_used_at: Date | null
  sync: boolean
}

const toRow = (key: Raw): OpdsKeyRow => ({
  id: key.id,
  name: key.name,
  createdAt: key.created_at,
  lastUsedAt: key.last_used_at,
  sync: key.sync,
})

/** Whether a key, by the alias `k`, has gone unused for too long, counted from its last use or when it was made. */
const idle = (db: Db) =>
  db`coalesce(k.last_used_at, k.created_at) <= now() - make_interval(days => ${OPDS_KEY_IDLE_DAYS})`

/**
 * Stores a new key's hashes under the user-row lock, so two at once can't pass the limit; `quota` past 5 live keys.
 * `syncHash` (syncKeyHash of the key's MD5) lets KOReader's progress sync sign in with it.
 */
export function createOpdsKey(
  pool: Pool,
  {
    userId,
    keyHash,
    syncHash = null,
    name,
  }: { userId: number; keyHash: Buffer; syncHash?: Buffer | null; name: string },
): Promise<OpdsKeyRow | 'quota'> {
  return pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    await tx`delete from opds_keys k where k.user_id = ${userId} and ${idle(tx)}`
    const [count] = await tx<{ n: string }[]>`select count(*) as n from opds_keys where user_id = ${userId}`
    if (Number(count?.n ?? 0) >= MAX_OPDS_KEYS) return 'quota' as const
    const [row] = await tx<Raw[]>`
      insert into opds_keys (user_id, key_hash, sync_hash, name) values (${userId}, ${keyHash}, ${syncHash}, ${name})
      returning id, name, created_at, last_used_at, sync_hash is not null as sync`
    if (!row) throw new Error('insert returned no row')
    return toRow(row)
  })
}

/**
 * The owner of the key with this hash, or null when there is none, it has gone idle (deleting it) or its owner is
 * disabled. Marks it used, at most every 10 minutes.
 */
export async function findOpdsKey(db: Db, keyHash: Buffer): Promise<OpdsKeyOwner | null> {
  const [row] = await db<
    { id: string; user_id: string; username: string; role: Role; idle: boolean; disabled: boolean; stale: boolean }[]
  >`
    select k.id, k.user_id, u.username, u.role, ${idle(db)} as idle, u.disabled_at is not null as disabled,
      (k.last_used_at is null or k.last_used_at <= now() - ${TOUCH_EVERY}::interval) as stale
    from opds_keys k join users u on u.id = k.user_id
    where k.key_hash = ${keyHash}`
  if (!row) return null
  if (row.idle) {
    await db`delete from opds_keys where id = ${row.id}`
    return null
  }
  if (row.disabled) return null
  if (row.stale) await db`update opds_keys set last_used_at = now() where id = ${row.id}`
  return { userId: Number(row.user_id), username: row.username, role: row.role, keyId: row.id }
}

const MD5_HEX = /^[0-9a-f]{32}$/i

/**
 * The owner of a key as KOReader's sync plugin names it: the reader's username (`x-auth-user`, in any case) and the
 * MD5 hex of the key (`x-auth-key`). Null when no key of theirs has that sync hash, as for a key made before sync, or
 * when it has gone idle (deleting it) or its owner is disabled. Marks it used, as findOpdsKey does, so a key only
 * KOReader uses isn't swept.
 */
export async function findSyncKey(db: Db, username: string, keyMd5: string): Promise<SyncKeyOwner | null> {
  if (!MD5_HEX.test(keyMd5)) return null
  const [row] = await db<
    { id: string; user_id: string; username: string; idle: boolean; disabled: boolean; stale: boolean }[]
  >`
    select k.id, k.user_id, u.username, ${idle(db)} as idle, u.disabled_at is not null as disabled,
      (k.last_used_at is null or k.last_used_at <= now() - ${TOUCH_EVERY}::interval) as stale
    from opds_keys k join users u on u.id = k.user_id
    where k.sync_hash = ${syncKeyHash(keyMd5)} and u.username = ${username.trim().toLowerCase()}`
  if (!row) return null
  if (row.idle) {
    await db`delete from opds_keys where id = ${row.id}`
    return null
  }
  if (row.disabled) return null
  if (row.stale) await db`update opds_keys set last_used_at = now() where id = ${row.id}`
  return { userId: Number(row.user_id), username: row.username, keyId: row.id }
}

/** Whether the reader has a live key KOReader's progress sync can sign in with. */
export async function hasSyncKey(db: Db, userId: number): Promise<boolean> {
  const [row] = await db`
    select 1 from opds_keys k where k.user_id = ${userId} and k.sync_hash is not null and not ${idle(db)} limit 1`
  return Boolean(row)
}

/** The reader's live keys, newest first. */
export async function listOpdsKeys(db: Db, userId: number): Promise<OpdsKeyRow[]> {
  const rows = await db<Raw[]>`
    select k.id, k.name, k.created_at, k.last_used_at, k.sync_hash is not null as sync from opds_keys k
    where k.user_id = ${userId} and not ${idle(db)}
    order by k.created_at desc, k.id`
  return rows.map(toRow)
}

/** Deletes one of the reader's keys, answering its name, or null when they have no key of that id. */
export async function revokeOpdsKey(db: Db, userId: number, id: string): Promise<string | null> {
  const [row] = await db<{ name: string }[]>`
    delete from opds_keys where user_id = ${userId} and id = ${id} returning name`
  return row?.name ?? null
}

/** Deletes every key of the reader, recording `opds_key.revoked` for each, and answers how many there were. */
export async function endOpdsKeys(
  db: Db,
  userId: number,
  { via, ip }: { via: RevokeVia; ip: string | null },
): Promise<number> {
  const keys = await db<{ id: string; name: string }[]>`
    delete from opds_keys where user_id = ${userId} returning id, name`
  for (const { id, name } of keys) await recordEvent(db, 'opds_key.revoked', { userId, ip, detail: { id, name, via } })
  return keys.length
}

/** Deletes every key gone 180 days without use. */
export async function sweepOpdsKeys(db: Db): Promise<void> {
  await db`delete from opds_keys k where ${idle(db)}`
}
