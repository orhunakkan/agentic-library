import '@tanstack/react-start/server-only'
import type { Db } from './db.ts'
import { blockedUntil, IP_LIMIT, type Limit, lookback, USERNAME_CEILING, USERNAME_LIMIT } from './rate-limit.ts'
import { networkOf } from './security.ts'

const sinceFor = (limit: Limit, now: Date) => new Date(now.getTime() - lookback(limit))
const normalize = (username: string) => username.toLowerCase().slice(0, 64)

export interface Attempt {
  id: string
  /**
   * For a two-step code's attempt, the id of the attempt its password was. That one stays a failure until the code is
   * right, so it isn't held against the code, and the two are marked succeeded together.
   */
  passwordId?: string
}

export async function beginAttempt(
  db: Db,
  { username, ip, passwordId }: { username: string; ip: string | null; passwordId?: string },
): Promise<Attempt> {
  const [row] = await db<{ id: string }[]>`
    insert into login_attempts (username, ip, succeeded) values (${normalize(username)}, ${ip}, false) returning id`
  if (!row) throw new Error('insert returned no row')
  return { id: row.id, passwordId }
}

export async function markSucceeded(db: Db, attempt: Attempt): Promise<void> {
  await db`
    update login_attempts set succeeded = true where id in ${db([attempt.id, attempt.passwordId ?? attempt.id])}`
}

/** Marks a failed attempt as a wrong two-step code, which an emailed password reset doesn't clear. */
export async function markWrongCode(db: Db, attempt: Attempt): Promise<void> {
  await db`update login_attempts set wrong_code = true where id = ${attempt.id}`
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

/** How long sign-in attempts are kept, and so how long a network a password sign-in came from stays known. */
export const ATTEMPT_DAYS = 30

/** The username's failures within the lock's lookback since its last success, each with its network. */
async function failuresOf(db: Db, username: string, before: Attempt | undefined, now: Date) {
  const name = normalize(username)
  const beforeId = before?.id ?? null
  const passwordId = before?.passwordId ?? null
  const since = new Date(Math.min(sinceFor(USERNAME_LIMIT, now).getTime(), sinceFor(USERNAME_CEILING, now).getTime()))
  const rows = await db<{ at: Date; ip: string | null }[]>`
    select at, host(ip) as ip from login_attempts
    where username = ${name} and not succeeded and at > ${since}::timestamptz
      and (${beforeId}::bigint is null or id < ${beforeId}::bigint)
      and id is distinct from ${passwordId}::bigint
      and at > coalesce(
        (select max(at) from login_attempts
          where username = ${name} and succeeded and (${beforeId}::bigint is null or id < ${beforeId}::bigint)),
        '-infinity'::timestamptz)`
  return rows.map((row) => ({ at: row.at, network: networkOf(row.ip) }))
}

/**
 * Whether `network` is one the account uses: a password sign-in or check from it in the last 30 days, or a session
 * from it, however that session signed in (password, passkey or single sign-on).
 */
async function isKnownNetwork(db: Db, username: string, network: string, now: Date): Promise<boolean> {
  if (!network) return false
  const name = normalize(username)
  const rows = await db<{ known: boolean }[]>`
    select exists (
      select 1 from login_attempts
      where username = ${name} and succeeded and ip <<= ${network}::inet
        and at > ${now}::timestamptz - make_interval(days => ${ATTEMPT_DAYS})
    ) or exists (
      select 1 from sessions s join users u on u.id = s.user_id
      where u.username = ${name} and s.ip <<= ${network}::inet and s.expires_at > ${now}::timestamptz
    ) as known`
  return rows.some((row) => row.known)
}

type Failure = Awaited<ReturnType<typeof failuresOf>>[number]

const networkLock = (failures: Failure[], network: string, now: Date) =>
  blockedUntil(
    failures.filter((failure) => failure.network === network).map((failure) => failure.at),
    USERNAME_LIMIT,
    now,
  )

const ceilingLock = (failures: Failure[], now: Date) =>
  blockedUntil(
    failures.map((failure) => failure.at),
    USERNAME_CEILING,
    now,
  )

/**
 * Until when a sign-in to `username` from `ip` is refused, whatever the password: 5 failures from its network lock it
 * there, and 50 from anywhere lock it everywhere but the networks the account uses (`isKnownNetwork`). So nobody can
 * lock a reader out of a network they use by failing on purpose, while guessing from many addresses is still stopped.
 * Counts only the attempts recorded before `before`, so a parallel burst checks at most the limit.
 */
export async function signInLockedUntil(
  db: Db,
  username: string,
  ip: string | null,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  const failures = await failuresOf(db, username, before, now)
  const network = networkOf(ip)
  const there = networkLock(failures, network, now)
  if (there) return there
  const everywhere = ceilingLock(failures, now)
  return everywhere && !(await isKnownNetwork(db, username, network, now)) ? everywhere : null
}

/**
 * Until when `username` is locked everywhere but its known networks, after 50 failures from anywhere, for the Users
 * page. A lock at one network isn't shown: the reader can still sign in from their own.
 */
export async function usernameLockedUntil(
  db: Db,
  username: string,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  return ceilingLock(await failuresOf(db, username, before, now), now)
}

/**
 * Until when sign-ins from `ip` are refused: 30 failures from its network (the address, or an IPv6 /64, so walking
 * through a /64's addresses doesn't get round it) in 15 minutes, whatever the usernames.
 */
export async function ipBlockedUntil(
  db: Db,
  ip: string | null,
  before?: Attempt,
  now = new Date(),
): Promise<Date | null> {
  const network = networkOf(ip)
  if (!network) return null
  const beforeId = before?.id ?? null
  const passwordId = before?.passwordId ?? null
  const rows = await db<{ at: Date }[]>`
    select at from login_attempts
    where ip <<= ${network}::inet and not succeeded and at > ${sinceFor(IP_LIMIT, now)}::timestamptz
      and (${beforeId}::bigint is null or id < ${beforeId}::bigint)
      and id is distinct from ${passwordId}::bigint`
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

/**
 * As `clearFailures`, but leaves wrong two-step codes counting: for a reset by email, which whoever reads the reader's
 * mail can repeat, and which must not buy more tries at a code.
 */
export async function clearPasswordFailures(db: Db, username: string): Promise<void> {
  await db`
    delete from login_attempts where username = ${normalize(username)} and not succeeded and not wrong_code`
}

export async function sweepAttempts(db: Db): Promise<void> {
  await db`delete from login_attempts where at < now() - make_interval(days => ${ATTEMPT_DAYS})`
}
