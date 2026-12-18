import '@tanstack/react-start/server-only'
import { MAX_SESSIONS_PER_DAY, type YearGoalCounts } from '~/shared/reading-stats/contract'
import type { Day } from '~/shared/reading-stats/days'
import type { GoalChange } from '~/shared/reading-stats/goals'
import { isReviewYear } from '~/shared/reading-stats/year-review'
import type { TimeWrite } from '~/shared/sync/sync'
import { ownedBook } from '../books/book.ts'
import { type BookRef, bookOf, refFor } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

const keepZone = (db: Db, userId: number, zone: string) =>
  db`update users set time_zone = ${zone} where id = ${userId} and time_zone is distinct from ${zone}`

export async function saveTime(
  pool: Pool,
  userId: number,
  items: readonly Omit<TimeWrite, 'at'>[],
  zone: string | null,
): Promise<number> {
  return pool.begin(async (tx) => {
    if (zone !== null) await keepZone(tx, userId, zone)
    let skipped = 0
    for (const item of items) {
      const ref = item.book === null ? null : refFor(item.book)
      /** A private book is stored only when it is the reader's own; any other is stored as no book. */
      const userBookId = ref?.userBookId
        ? tx`case when ${ownedBook(tx, userId, ref)} then ${ref.userBookId}::uuid end`
        : tx`null::uuid`
      const startedAt = item.startedAt === null ? null : new Date(item.startedAt)
      /** On a resend the seconds and the words only grow: the book and the start stay as first stored. */
      const saved = await tx`
        insert into reading_time (user_id, id, kind, day, seconds, book_slug, user_book_id, started_at, words,
          word_seconds)
        select ${userId}::bigint, ${item.id}::uuid, ${item.kind}::text, ${item.day}::date, ${item.seconds}::int,
          ${ref?.slug ?? null}::text, ${userBookId}, ${startedAt}::timestamptz, ${item.words}::int,
          ${item.wordSeconds}::int
        where (select count(*) from reading_time where user_id = ${userId} and day = ${item.day}::date)
            < ${MAX_SESSIONS_PER_DAY}
          or exists (select 1 from reading_time where user_id = ${userId} and id = ${item.id}::uuid)
        on conflict (user_id, id) do update
          set seconds = greatest(reading_time.seconds, excluded.seconds),
            words = greatest(reading_time.words, excluded.words),
            word_seconds = greatest(reading_time.word_seconds, excluded.word_seconds),
            updated_at = now()
          where reading_time.day = excluded.day and reading_time.kind = excluded.kind
        returning 1`
      if (saved.length === 0) skipped++
    }
    return skipped
  })
}

export interface DayTotal {
  day: Day
  kind: 'reading' | 'listening'
  seconds: number
}

export async function dayTotals(db: Db, userId: number): Promise<DayTotal[]> {
  const rows = await db<{ day: string; kind: DayTotal['kind']; seconds: string }[]>`
    select day::text as day, kind, sum(seconds) as seconds from reading_time
    where user_id = ${userId} group by day, kind`
  return rows.map((r) => ({ day: r.day, kind: r.kind, seconds: Number(r.seconds) }))
}

/** One kind of time on one book since `fromDay`: how long, in how many sessions, and the last day. */
export interface BookTotal {
  ref: BookRef
  kind: 'reading' | 'listening'
  seconds: number
  sessions: number
  lastDay: Day
}

export async function bookTotals(db: Db, userId: number, fromDay: Day): Promise<BookTotal[]> {
  const rows = await db<
    {
      book_slug: string | null
      user_book_id: string | null
      kind: BookTotal['kind']
      seconds: string
      sessions: string
      last_day: string
    }[]
  >`
    select book_slug, user_book_id, kind, sum(seconds) as seconds, count(*) as sessions, max(day)::text as last_day
    from reading_time
    where user_id = ${userId} and day >= ${fromDay}::date and (book_slug is not null or user_book_id is not null)
    group by book_slug, user_book_id, kind`
  return rows.map((row) => ({
    ref: bookOf(row),
    kind: row.kind,
    seconds: Number(row.seconds),
    sessions: Number(row.sessions),
    lastDay: row.last_day,
  }))
}

/** A session with a start; its book is null when it had none, or its private book was deleted. */
export interface StartedSession {
  id: string
  ref: BookRef | null
  kind: 'reading' | 'listening'
  startedAt: Date
  seconds: number
  words: number
  wordSeconds: number
}

/** The newest `limit` sessions with a start, newest first. */
export async function recentSessions(db: Db, userId: number, limit: number): Promise<StartedSession[]> {
  const rows = await db<
    {
      id: string
      book_slug: string | null
      user_book_id: string | null
      kind: StartedSession['kind']
      started_at: Date
      seconds: number
      words: number
      word_seconds: number
    }[]
  >`
    select id, book_slug, user_book_id, kind, started_at, seconds, words, word_seconds from reading_time
    where user_id = ${userId} and started_at is not null
    order by started_at desc, id limit ${limit}`
  return rows.map((row) => ({
    id: row.id,
    ref: row.book_slug === null && row.user_book_id === null ? null : bookOf(row),
    kind: row.kind,
    startedAt: row.started_at,
    seconds: row.seconds,
    words: row.words,
    wordSeconds: row.word_seconds,
  }))
}

/**
 * Whether time since `fromDay` holds sessions from before they had a start, which are never split by book, and when
 * the reader's first session with a start began.
 */
export async function bookSplit(
  db: Db,
  userId: number,
  fromDay: Day,
): Promise<{ unsplitThisYear: boolean; firstStartedAt: Date | null }> {
  const [row] = await db<{ unsplit: boolean | null; first: Date | null }[]>`
    select bool_or(started_at is null and day >= ${fromDay}::date) as unsplit, min(started_at) as first
    from reading_time where user_id = ${userId}`
  return { unsplitThisYear: row?.unsplit === true, firstStartedAt: row?.first ?? null }
}

/** The words of the pages read through in reading sessions since `fromDay`, and the seconds they took. */
export async function speedSince(
  db: Db,
  userId: number,
  fromDay: Day,
): Promise<{ words: number; wordSeconds: number }> {
  const [row] = await db<{ words: string | null; word_seconds: string | null }[]>`
    select sum(words) as words, sum(word_seconds) as word_seconds from reading_time
    where user_id = ${userId} and kind = 'reading' and day >= ${fromDay}::date`
  return { words: Number(row?.words ?? 0), wordSeconds: Number(row?.word_seconds ?? 0) }
}

export async function goalHistory(db: Db, userId: number): Promise<GoalChange[]> {
  const rows = await db<{ from_day: string; minutes: number }[]>`
    select from_day::text as from_day, minutes from reading_goals where user_id = ${userId} order by from_day`
  return rows.map((r) => ({ fromDay: r.from_day, minutes: r.minutes }))
}

export async function setGoal(pool: Pool, userId: number, fromDay: Day, minutes: number, zone: string): Promise<void> {
  await pool.begin(async (tx) => {
    await keepZone(tx, userId, zone)
    await tx`
      insert into reading_goals (user_id, from_day, minutes) values (${userId}, ${fromDay}::date, ${minutes})
      on conflict (user_id, from_day) do update set minutes = excluded.minutes, set_at = now()`
  })
}

/** The reader's goal for a calendar year, or null when they set none for it. */
export async function yearGoalOf(db: Db, userId: number, year: number): Promise<YearGoalCounts | null> {
  const [row] = await db<YearGoalCounts[]>`
    select books, hours from reading_year_goals where user_id = ${userId} and year = ${year}`
  return row ? { books: row.books, hours: row.hours } : null
}

/** Sets the reader's goal for a year, or with both counts null deletes it, and keeps their zone as `setGoal` does. */
export async function setYearGoal(
  pool: Pool,
  userId: number,
  year: number,
  goal: YearGoalCounts,
  zone: string,
): Promise<void> {
  await pool.begin(async (tx) => {
    await keepZone(tx, userId, zone)
    if (goal.books === null && goal.hours === null) {
      await tx`delete from reading_year_goals where user_id = ${userId} and year = ${year}`
      return
    }
    await tx`
      insert into reading_year_goals (user_id, year, books, hours) values (${userId}, ${year}, ${goal.books}, ${goal.hours})
      on conflict (user_id, year) do update set books = excluded.books, hours = excluded.hours, set_at = now()`
  })
}

export async function timeZoneOf(db: Db, userId: number): Promise<string | null> {
  const [row] = await db<{ time_zone: string | null }[]>`select time_zone from users where id = ${userId}`
  return row?.time_zone ?? null
}

/** The reader's highlights made from `from` up to `to`, counted per book: a year's, when those are its first instants. */
export async function yearHighlights(
  db: Db,
  userId: number,
  from: Date,
  to: Date,
): Promise<{ ref: BookRef; count: number }[]> {
  const rows = await db<{ book_slug: string | null; user_book_id: string | null; n: string }[]>`
    select book_slug, user_book_id, count(*) as n from highlights
    where user_id = ${userId} and created_at >= ${from} and created_at < ${to}
    group by book_slug, user_book_id`
  return rows.map((r) => ({ ref: bookOf(r), count: Number(r.n) }))
}

/** Every year, in the reader's zone, with reading time, a finished read or a highlight, newest first. */
export async function activeYears(db: Db, userId: number, zone: string): Promise<number[]> {
  const rows = await db<{ year: number }[]>`
    select extract(year from day)::int as year from reading_time where user_id = ${userId}
    union
    select extract(year from finished_at at time zone ${zone})::int from book_reads where user_id = ${userId}
    union
    select extract(year from created_at at time zone ${zone})::int from highlights where user_id = ${userId}
    order by year desc`
  return rows.map((r) => r.year)
}

/**
 * The years a reader can review, newest first: every year with their data, and always the current one. A year after
 * today's is left out, as a session may be dated a day ahead.
 */
export async function reviewYears(db: Db, userId: number, zone: string, today: Day): Promise<number[]> {
  const current = Number(today.slice(0, 4))
  const years = new Set((await activeYears(db, userId, zone)).filter((y) => isReviewYear(y) && y <= current))
  years.add(current)
  return [...years].sort((a, b) => b - a)
}
