import '@tanstack/react-start/server-only'
import type { ReviewAction } from '~/shared/daily-review/contract'
import {
  type DailySize,
  DEFAULT_DAILY_SIZE,
  isDailySize,
  pickDaily,
  type ReviewCandidate,
} from '~/shared/daily-review/pick'
import { dayIn } from '~/shared/reading-stats/days'
import { isUuid } from '~/shared/uuid'
import { labelRows } from '../books/book.ts'
import { type BookRef, bookOf, slugOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { newState, parseState, review } from '../flashcards/fsrs.ts'
import { zoneOf } from '../reading-stats/read.ts'

/** A highlight that could come back today, with its book. */
export type StoredCandidate = ReviewCandidate & { ref: BookRef }

/**
 * The `from` and `where` that `reviewCandidates` and `anyCandidate` share, so the two agree on what could come back:
 * each highlight is `h`, and its review, when it has one, `r`.
 */
const candidatesAt = (db: Db, userId: number, now: Date) => db`
  from highlights h left join highlight_reviews r on r.highlight_id = h.id
  where h.user_id = ${userId}
    and (r.highlight_id is null or (r.retired_at is null and r.due_at <= ${now}))`

/**
 * The reader's highlights that could come back at `now`: those never shown, and those shown before that are due and
 * not retired.
 */
export async function reviewCandidates(db: Db, userId: number, now: Date): Promise<StoredCandidate[]> {
  const rows = await db<{ id: string; book_slug: string | null; user_book_id: string | null; due_at: Date | null }[]>`
    select h.id, h.book_slug, h.user_book_id, r.due_at ${candidatesAt(db, userId, now)}`
  return rows.map((row) => {
    const ref = bookOf(row)
    return { id: row.id, book: slugOf(ref), dueAt: row.due_at?.toISOString() ?? null, ref }
  })
}

/** The reader's day of review: the day in their zone, how many a day they chose, the picks and those done. */
export interface TodaysPicks {
  day: string
  size: DailySize
  ids: string[]
  done: string[]
}

const sizeOf = (value: number | null): DailySize => (isDailySize(value) ? value : DEFAULT_DAILY_SIZE)

type PicksRow = { day: string; highlight_ids: string[]; done_ids: string[] }

/** The stored picks, when they are for `day` and hold some highlights; null when the day still needs picking. */
async function storedPicks(db: Db, userId: number, day: string): Promise<PicksRow | null> {
  const [row] = await db<PicksRow[]>`
    select to_char(day, 'YYYY-MM-DD') as day, highlight_ids, done_ids from daily_review_picks
    where user_id = ${userId}`
  return row && row.day === day && row.highlight_ids.length ? row : null
}

/** Whether any of the reader's highlights could come back at `now`, without reading them. */
async function anyCandidate(db: Db, userId: number, now: Date): Promise<boolean> {
  const [row] = await db<{ found: boolean }[]>`
    select exists (select 1 ${candidatesAt(db, userId, now)}) as found`
  return row?.found === true
}

/**
 * The reader's picks for their day at `now`. Picked once a day and stored, so reloads and other devices see the same
 * set and a highlight made later that day doesn't push one out. Nothing is stored while the review is off or there is
 * nothing to pick, so such a day is read again on the next ask, at the cost of one `exists`, and picked once there is
 * something. Picking happens with the reader's row locked, so two tabs on a new day make one set.
 */
export async function todaysPicks(pool: Pool, userId: number, now: Date): Promise<TodaysPicks> {
  const day = dayIn(now, await zoneOf(pool, userId))
  const [user] = await pool<{ daily_review_size: number | null }[]>`
    select daily_review_size from users where id = ${userId}`
  const size = sizeOf(user?.daily_review_size ?? null)
  const none = (picked: DailySize): TodaysPicks => ({ day, size: picked, ids: [], done: [] })
  if (!size) return none(size)
  const stored = await storedPicks(pool, userId, day)
  if (stored) return { day, size, ids: stored.highlight_ids, done: stored.done_ids }
  if (!(await anyCandidate(pool, userId, now))) return none(size)
  return pool.begin(async (tx) => {
    const [locked] = await tx<{ daily_review_size: number | null }[]>`
      select daily_review_size from users where id = ${userId} for no key update`
    const lockedSize = sizeOf(locked?.daily_review_size ?? null)
    if (!lockedSize) return none(lockedSize)
    const again = await storedPicks(tx, userId, day)
    if (again) return { day, size: lockedSize, ids: again.highlight_ids, done: again.done_ids }
    const ids = await pickFor(tx, userId, now, { size: lockedSize, seed: `${userId}:${day}` })
    if (!ids.length) return none(lockedSize)
    await tx`
      insert into daily_review_picks (user_id, day, highlight_ids, done_ids)
      values (${userId}, ${day}, ${ids}::uuid[], '{}')
      on conflict (user_id) do update set day = excluded.day, highlight_ids = excluded.highlight_ids, done_ids = '{}'`
    return { day, size: lockedSize, ids, done: [] }
  })
}

/** The day's picks from the reader's candidates, leaving out books no longer in the library and private books gone. */
async function pickFor(db: Db, userId: number, now: Date, options: { size: number; seed: string }): Promise<string[]> {
  const candidates = await reviewCandidates(db, userId, now)
  const labelled = await labelRows(db, userId, candidates, (candidate) => candidate.ref)
  const open = labelled.filter(({ label }) => !label.removed).map(({ row: { ref: _, ...candidate } }) => candidate)
  return pickDaily(open, options)
}

/** The FSRS grade each action reviews with: Keep is Good, Less often is Easy. */
const GRADES = { keep: 'good', less: 'easy' } as const

/**
 * Records what the reader did with one of today's picks at `now`. Keep and Less often review its stored state (a new
 * one the first time) with Good and Easy, so it comes back later each time; Don't show again retires it and leaves
 * its state. `'not_found'` when it isn't the reader's or isn't in today's picks. A highlight already done today is
 * left as it is, so a form sent twice doesn't push it further.
 */
export function markReviewed(
  pool: Pool,
  userId: number,
  highlightId: string,
  action: ReviewAction,
  now: Date,
): Promise<'done' | 'not_found'> {
  if (!isUuid(highlightId)) return Promise.resolve('not_found')
  return pool.begin(async (tx) => {
    const day = dayIn(now, await zoneOf(tx, userId))
    const [picks] = await tx<{ done: boolean }[]>`
      select ${highlightId}::uuid = any(done_ids) as done from daily_review_picks
      where user_id = ${userId} and day = ${day}::date and ${highlightId}::uuid = any(highlight_ids)
      for update`
    if (!picks) return 'not_found'
    const [mine] = await tx<{ fsrs: unknown }[]>`
      select r.fsrs from highlights h
      left join highlight_reviews r on r.highlight_id = h.id
      where h.id = ${highlightId} and h.user_id = ${userId}
      for update of h`
    if (!mine) return 'not_found'
    if (picks.done) return 'done'
    const state = parseState(mine.fsrs) ?? (await newState(now, highlightId))
    if (action === 'retire') {
      await tx`
        insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at, retired_at)
        values (${highlightId}, ${userId}, ${tx.json(state as never)}, ${state.dueAt}, ${now}, ${now})
        on conflict (highlight_id) do update set reviewed_at = ${now}, retired_at = ${now}`
    } else {
      const next = await review(state, GRADES[action], now)
      await tx`
        insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at)
        values (${highlightId}, ${userId}, ${tx.json(next.state as never)}, ${next.dueAt}, ${now})
        on conflict (highlight_id) do update
          set fsrs = excluded.fsrs, due_at = excluded.due_at, reviewed_at = excluded.reviewed_at`
    }
    await tx`
      update daily_review_picks set done_ids = array_append(done_ids, ${highlightId}::uuid) where user_id = ${userId}`
    return 'done'
  })
}

/**
 * Sets how many highlights a day the reader wants, one of `DAILY_SIZES`; false for any other value. A day already
 * picked keeps its set, so the new size counts from tomorrow, unless today has no picks yet.
 */
export async function setDailySize(db: Db, userId: number, size: number): Promise<boolean> {
  if (!isDailySize(size)) return false
  await db`update users set daily_review_size = ${size} where id = ${userId}`
  return true
}

/** Which of `ids` are still the reader's highlights, in no set order: a highlight deleted since it was picked is gone. */
export async function stillThere(db: Db, userId: number, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return []
  const rows = await db<{ id: string }[]>`
    select id from highlights where id = any(${[...ids]}::uuid[]) and user_id = ${userId}`
  return rows.map((row) => row.id)
}
