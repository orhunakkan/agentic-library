import '@tanstack/react-start/server-only'
import { isUuid } from '../shared/uuid.ts'
import type { Db } from './db.ts'

/**
 * What one request hands to a later request of the same reader, kept in `handoffs` so the later request finds it
 * whichever app process it reaches (#154). Each kind lasts `maxAgeMs`, and a reader keeps only their newest `keep`.
 */
export const HANDOFFS = {
  /** An article fetched for its preview, waiting to be saved (`articles/pending.ts`). */
  'article-fetch': { maxAgeMs: 30 * 60_000, keep: 10 },
  /** An Open Library search's ISBN, years, series and publishers, waiting for Apply (`book-details/actions.ts`). */
  'book-search': { maxAgeMs: 60 * 60_000, keep: 1 },
  /** A sign-in whose password was right, waiting for its two-step code (`totp/sign-in-code.ts`). */
  'sign-in-code': { maxAgeMs: 5 * 60_000, keep: 1 },
} satisfies Record<string, { maxAgeMs: number; keep: number }>

export type HandoffKind = keyof typeof HANDOFFS

const since = (kind: HandoffKind, now: Date) => new Date(now.getTime() - HANDOFFS[kind].maxAgeMs)

/** Keeps `value` for a later request of the reader's, and answers the token that request names it by. */
export async function handOff(db: Db, userId: number, kind: HandoffKind, value: object, now = new Date()) {
  /** An insert with returning yields exactly its one row. */
  const [{ token }] = await db<[{ token: string }]>`
    insert into handoffs (user_id, kind, value, at) values (${userId}, ${kind}, ${db.json(value as never)}, ${now})
    returning token`
  await db`
    delete from handoffs
    where user_id = ${userId} and kind = ${kind} and id not in (
      select id from handoffs where user_id = ${userId} and kind = ${kind} order by id desc limit ${HANDOFFS[kind].keep})`
  return token
}

/**
 * The value handed off under `token`, or the reader's newest of the kind when `token` is null, while it lasts; null
 * when there is none, it has run out, or it is another reader's.
 */
export async function pickUp(
  db: Db,
  userId: number,
  kind: HandoffKind,
  token: string | null,
  now = new Date(),
): Promise<unknown> {
  if (token !== null && !isUuid(token)) return null
  const rows = await db<{ value: unknown }[]>`
    select value from handoffs
    where user_id = ${userId} and kind = ${kind} and at > ${since(kind, now)}
      ${token === null ? db`` : db`and token = ${token}`}
    order by id desc limit 1`
  return rows[0]?.value ?? null
}

/** As `pickUp` with a token, and deletes it, so it is handed over once. */
export async function takeUp(db: Db, userId: number, kind: HandoffKind, token: string, now = new Date()) {
  if (!isUuid(token)) return null
  const rows = await db<{ value: unknown; at: Date }[]>`
    delete from handoffs where user_id = ${userId} and kind = ${kind} and token = ${token}
    returning value, at`
  const row = rows[0]
  return row && row.at > since(kind, now) ? row.value : null
}

/**
 * As `takeUp`, for a request no session names the reader of: the token alone finds it, so it must reach only the
 * reader's own browser. Answers whose it was too.
 */
export async function takeUpByToken(
  db: Db,
  kind: HandoffKind,
  token: string,
  now = new Date(),
): Promise<{ userId: number; value: unknown } | null> {
  if (!isUuid(token)) return null
  const [row] = await db<{ user_id: string; value: unknown; at: Date }[]>`
    delete from handoffs where kind = ${kind} and token = ${token}
    returning user_id, value, at`
  return row && row.at > since(kind, now) ? { userId: Number(row.user_id), value: row.value } : null
}

/** Deletes everything of one kind a reader has waiting. */
export async function dropHandoffs(db: Db, userId: number, kind: HandoffKind): Promise<void> {
  await db`delete from handoffs where user_id = ${userId} and kind = ${kind}`
}

/** Deletes what has outlived every kind. */
export async function sweepHandoffs(db: Db, now = new Date()): Promise<void> {
  const longest = Math.max(...Object.values(HANDOFFS).map((kind) => kind.maxAgeMs))
  await db`delete from handoffs where at < ${new Date(now.getTime() - longest)}`
}
