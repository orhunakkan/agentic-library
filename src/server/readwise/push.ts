import '@tanstack/react-start/server-only'
import { hasKey, withApiKey } from '../api-keys.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { type SettledChange, settledChanges } from '../highlights/feed.ts'
import { logError } from '../redact.ts'
import { articleUrls } from '../user-books.ts'
import { type ReadwiseOptions, readwiseAuth, readwiseBase, retryAfterSeconds } from './client.ts'
import { type ReadwiseHighlight, toReadwiseHighlight } from './payload.ts'

/** Readwise takes up to 240 requests a minute; 100 batches of 100, one after another, send a reader's 10,000. */
export const BATCH_SIZE = 100
export const MAX_BATCHES = 100
/** How long a change settles before it's sent; see `settledChanges`. */
export const SETTLE_SECONDS = 10
const SEND_TIMEOUT_MS = 30_000
const UNAVAILABLE_WAIT_SECONDS = 15 * 60

/**
 * What a push did. `no_key`, `paused`, `waiting` and `running` sent nothing: the reader has no token, Readwise refused
 * it, Folio is waiting after a 429 or an outage, or another push holds the lease. `sent` sent everything pending;
 * `busy`, `unavailable` and `key_rejected` stopped early, after `sent` highlights.
 */
export type PushOutcome = 'no_key' | 'paused' | 'waiting' | 'running' | 'sent' | 'busy' | 'unavailable' | 'key_rejected'

export interface PushResult {
  outcome: PushOutcome
  sent: number
}

export interface PushOptions extends ReadwiseOptions {
  /** The time to push as of; the database's clock when absent. Tests move it on. */
  now?: () => Date
}

interface Lease {
  through_at: string | null
  through_id: string | null
}

/**
 * Sends the reader's highlights changed since the last push to Readwise, in batches of `BATCH_SIZE`, oldest first,
 * moving the watermark past each batch Readwise accepts. Only one push runs per reader at a time: the first takes a
 * lease, and another that starts meanwhile returns `running`. A refused token pauses pushing until a new one is saved;
 * a 429 waits as long as Readwise asks, and an outage 15 minutes.
 */
export async function pushPending(db: Db, userId: number, options: PushOptions = {}): Promise<PushResult> {
  const now = options.now?.() ?? null
  const clock = db`coalesce(${now}::timestamptz, now())`
  if (!(await hasKey(db, userId, 'readwise'))) return { outcome: 'no_key', sent: 0 }
  await db`insert into readwise_sync (user_id) values (${userId}) on conflict do nothing`
  const [state] = await db<{ paused: string | null; waiting: boolean }[]>`
    select paused, coalesce(next_attempt_at > ${clock}, false) as waiting from readwise_sync where user_id = ${userId}`
  if (state?.paused) return { outcome: 'paused', sent: 0 }
  if (state?.waiting) return { outcome: 'waiting', sent: 0 }
  const [lease] = await db<Lease[]>`
    update readwise_sync set running_since = ${clock}
    where user_id = ${userId} and (running_since is null or running_since <= ${clock} - interval '5 minutes')
    returning to_char(sent_through_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as through_at,
      sent_through_id as through_id`
  if (!lease) return { outcome: 'running', sent: 0 }
  try {
    return await pushBatches(db, userId, lease, now, options)
  } finally {
    await db`update readwise_sync set running_since = null where user_id = ${userId}`
  }
}

async function pushBatches(
  db: Db,
  userId: number,
  lease: Lease,
  now: Date | null,
  options: PushOptions,
): Promise<PushResult> {
  const clock = db`coalesce(${now}::timestamptz, now())`
  let cursor = lease.through_at && lease.through_id ? { at: lease.through_at, id: lease.through_id } : null
  let sent = 0
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const changes = await settledChanges(db, userId, { cursor, now, settleSeconds: SETTLE_SECONDS, limit: BATCH_SIZE })
    const last = changes.at(-1)
    if (!last) break
    const highlights = await toReadwise(db, userId, changes)
    const answer = await withApiKey(userId, 'readwise', (key) => send(key, highlights, options), db)
    if (answer.ok) {
      cursor = { at: last.at, id: last.view.id }
      sent += changes.length
      await db`
        update readwise_sync set sent_through_at = ${last.at}::timestamptz, sent_through_id = ${last.view.id},
          sent = sent + ${changes.length}, last_sent_at = ${clock}, last_error = null, next_attempt_at = null,
          running_since = ${clock}
        where user_id = ${userId}`
      continue
    }
    if (answer.status === 401 || answer.status === 403) {
      await db`update readwise_sync set paused = 'key_rejected' where user_id = ${userId}`
      return { outcome: 'key_rejected', sent }
    }
    const busy = answer.status === 429
    const wait = busy ? retryAfterSeconds(answer.retryAfter, (now ?? new Date()).getTime()) : UNAVAILABLE_WAIT_SECONDS
    if (!busy) logError('readwise push', `Readwise answered ${answer.status ?? 'nothing'}`)
    await db`
      update readwise_sync set next_attempt_at = ${clock} + make_interval(secs => ${wait}),
        last_error = ${busy ? 'busy' : 'unavailable'}
      where user_id = ${userId}`
    return { outcome: busy ? 'busy' : 'unavailable', sent }
  }
  return { outcome: 'sent', sent }
}

type SendAnswer = { ok: true } | { ok: false; status: number | null; retryAfter: string | null }

/** Posts one batch to Readwise's highlight create call. Its answer's body isn't needed, so it is never read. */
async function send(key: string, highlights: ReadwiseHighlight[], options: ReadwiseOptions): Promise<SendAnswer> {
  try {
    const response = await (options.fetch ?? fetch)(`${readwiseBase(options)}/api/v2/highlights/`, {
      method: 'POST',
      headers: { ...readwiseAuth(key), 'content-type': 'application/json' },
      body: JSON.stringify({ highlights }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      redirect: 'error',
    })
    await response.body?.cancel().catch(() => {})
    if (response.ok) return { ok: true }
    return { ok: false, status: response.status, retryAfter: response.headers.get('retry-after') }
  } catch {
    return { ok: false, status: null, retryAfter: null }
  }
}

/** The batch as Readwise takes it, a saved article filed under articles with its address. */
async function toReadwise(db: Db, userId: number, changes: readonly SettledChange[]): Promise<ReadwiseHighlight[]> {
  const origin = getConfig().appOrigin
  const ids = changes.flatMap((change) => (change.book.userBookId === null ? [] : [change.book.userBookId]))
  const articles = await articleUrls(db, userId, [...new Set(ids)])
  return changes.map((change) =>
    toReadwiseHighlight(
      change.view,
      {
        title: change.bookTitle,
        author: change.bookAuthor,
        articleUrl: change.book.userBookId === null ? null : (articles.get(change.book.userBookId) ?? null),
      },
      origin,
    ),
  )
}
