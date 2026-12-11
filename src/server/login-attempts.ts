import '@tanstack/react-start/server-only'
import type { Db } from './db.ts'
import { blockedUntil, IP_LIMIT, type Limit, lookback, USERNAME_CEILING, USERNAME_LIMIT } from './rate-limit.ts'
import { networkOf } from './security.ts'

const sinceFor = (limit: Limit, now: Date) => new Date(now.getTime() - lookback(limit))
const normalize = (username: string) => username.toLowerCase().slice(0, 64)

export interface Attempt {
  id: string
}

export async function beginAttempt(
  db: Db,
  { username, ip }: { username: string; ip: string | null },
): Promise<Attempt> {
  const [row] = await db<{ id: string }[]>`
    insert into login_attempts (username, ip, succeeded) values (${normalize(username)}, ${ip}, false) returning id`
  if (!row) throw new Error('insert returned no row')
  return { id: row.id }
}

export async function markSucceeded(db: Db, attempt: Attempt): Promise<void> {
  await db`update login_attempts set succeeded = true where id = ${attempt.id}`
}

export async function discardAttempt(db: Db, attempt: Attempt): Promise<void> {
  await db`delete from login_attempts where id = ${attempt.id}`
}

export async function recordAttempt(
  db: Db,
  { username, ip, succeeded }: { username: string; ip: string | null; succeeded: boolean },
): Promise<void> {
  await db`insert into login_attempts (username, ip, succeeded) values (${normalize(username)}, ${ip}, ${succeeded})`
}

/** How long the networks that signed in to an account stay known to it, past the ceiling: as long as the attempts are kept. */
const KNOWN_NETWORK_DAYS = 30

interface Failures {
  /** Each failure since the username's last success, newest within the longest lookback, with its network. */
  failures: { at: Date; network: string }[]
  /** The networks that signed in to the username in the last 30 days. */
  known: Set<string>
}

async function failuresOf(db: Db, username: string, before: Attempt | undefined, now: Date): Promise<Failures> {
  const name = normalize(username)
  const beforeId = before?.id ?? null
  const since = new Date(Math.min(sinceFor(USERNAME_LIMIT, now).getTime(), sinceFor(USERNAME_CEILING, now).getTime()))
  const rows = await db<{ at: Date; ip: string | null; succeeded: boolean }[]>`
    select at, host(ip) as ip, succeeded from login_attempts
    where username = ${name} and (${beforeId}::bigint is null or id < ${beforeId}::bigint)
      and (at > ${since}::timestamptz
        or succeeded and at > ${now}::timestamptz - make_interval(days => ${KNOWN_NETWORK_DAYS}))`
  const lastSuccess = Math.max(-Infinity, ...rows.filter((row) => row.succeeded).map((row) => row.at.getTime()))
  return {
    failures: rows
      .filter((row) => !row.succeeded && row.at.getTime() > lastSuccess && row.at > since)
      .map((row) => ({ at: row.at, network: networkOf(row.ip) })),
    known: new Set(rows.filter((row) => row.succeeded && row.ip).map((row) => networkOf(row.ip))),
  }
}

const later = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : (a ?? b))

const lockAt = (failures: Failures['failures'], network: string, now: Date) =>
  blockedUntil(
    failures.filter((failure) => failure.network === network).map((failure) => failure.at),
    USERNAME_LIMIT,
    now,
  )

const ceilingLock = (failures: Failures['failures'], now: Date) =>
  blockedUntil(
    failures.map((failure) => failure.at),
    USERNAME_CEILING,
    now,
  )

/**
 * Until when a sign-in to `username` from `ip` is refused, whatever the password: 5 failures from its network lock it
 * there, and 50 from anywhere lock it everywhere but the networks that signed in to it in the last 30 days. So nobody
 * can lock a reader out of a network they use by failing on purpose, while guessing from many addresses is still
 * stopped. Counts only the attempts recorded before `before`, so a parallel burst checks at most the limit.
 */
export async function signInLockedUntil(
  db: Db,
  username: string,
  ip: string | null,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  const found = await failuresOf(db, username, before, now)
  const network = networkOf(ip)
  const ceiling = network && found.known.has(network) ? null : ceilingLock(found.failures, now)
  return later(lockAt(found.failures, network, now), ceiling)
}

/** The latest lock on `username` from anywhere, for the Users page: the ceiling's, or one network's. */
export async function usernameLockedUntil(
  db: Db,
  username: string,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  const found = await failuresOf(db, username, before, now)
  const networks = new Set(found.failures.map((failure) => failure.network))
  return [...networks].reduce(
    (latest, network) => later(latest, lockAt(found.failures, network, now)),
    ceilingLock(found.failures, now),
  )
}

export async function ipBlockedUntil(
  db: Db,
  ip: string | null,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  if (!ip) return null
  const beforeId = before?.id ?? null
  const rows = await db<{ at: Date }[]>`
    select at from login_attempts
    where ip = ${ip}::inet and not succeeded and at > ${sinceFor(IP_LIMIT, now)}::timestamptz
      and (${beforeId}::bigint is null or id < ${beforeId}::bigint)`
  return blockedUntil(
    rows.map((r) => r.at),
    IP_LIMIT,
    now,
  )
}

export async function clearFailures(db: Db, username: string): Promise<number> {
  const result = await db`delete from login_attempts where username = ${normalize(username)} and not succeeded`
  return result.count
}

export async function sweepAttempts(db: Db): Promise<void> {
  await db`delete from login_attempts where at < now() - interval '30 days'`
}
