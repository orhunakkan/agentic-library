import { afterAll, describe, expect } from 'vitest'
import { markReviewed, reviewCandidates, setDailySize, todaysPicks } from '~/server/daily-review/store'
import { closeDb, getDb } from '~/server/db'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `review-${++users}`, null)

const DAY = 86_400_000
/** 22:00 on 8 December in New York, already 9 December in UTC. */
const EVENING = new Date('2026-12-09T03:00:00Z')
const daysFrom = (date: Date, days: number) => new Date(date.getTime() + days * DAY)

async function highlight(userId: number, book: { slug?: string; id?: string }): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into highlights
      (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
    values (${userId}, ${book.slug ?? null}, ${book.id ?? null}, 'one', 1, 0, 4, 'Once', '', '', 'yellow')
    returning id`
  if (!row) throw new Error('no highlight')
  return row.id
}

async function highlights(userId: number, slug: string, count: number): Promise<string[]> {
  const ids: string[] = []
  for (let i = 0; i < count; i++) ids.push(await highlight(userId, { slug }))
  return ids
}

const reviewOf = async (id: string) =>
  (
    await raw<{ due_at: Date; reviewed_at: Date; retired_at: Date | null }[]>`
    select due_at, reviewed_at, retired_at from highlight_reviews where highlight_id = ${id}`
  )[0]

describe('reviewCandidates', () => {
  it('answers highlights never shown and those due, never retired or not yet due ones', async () => {
    const user = await newUser()
    const [fresh, kept, retired] = await highlights(user.id, 'pride-and-prejudice', 3)
    const later = await highlight(user.id, { slug: 'the-prophet' })
    await raw`
      insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at, retired_at) values
        (${kept ?? ''}, ${user.id}, '{}', ${daysFrom(EVENING, -1)}, ${daysFrom(EVENING, -4)}, null),
        (${retired ?? ''}, ${user.id}, '{}', ${daysFrom(EVENING, -1)}, ${daysFrom(EVENING, -4)}, ${daysFrom(EVENING, -4)}),
        (${later}, ${user.id}, '{}', ${daysFrom(EVENING, 1)}, ${EVENING}, null)`
    const other = await newUser()
    await highlight(other.id, { slug: 'pride-and-prejudice' })
    const candidates = await reviewCandidates(db(), user.id, EVENING)
    expect(candidates.map(({ ref: _, ...candidate }) => candidate).sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual(
      [
        { id: fresh, book: 'pride-and-prejudice', dueAt: null },
        { id: kept, book: 'pride-and-prejudice', dueAt: daysFrom(EVENING, -1).toISOString() },
      ].sort((a, b) => ((a.id ?? '') < (b.id ?? '') ? -1 : 1)),
    )
  })
})

describe('todaysPicks', () => {
  it('picks five by default, keeps the set across calls, and picks again the next day in the reader’s zone', async () => {
    const user = await newUser()
    await raw`update users set time_zone = 'America/New_York' where id = ${user.id}`
    const ids = await highlights(user.id, 'pride-and-prejudice', 10)
    const first = await todaysPicks(db(), user.id, EVENING)
    expect(first).toEqual({ day: '2026-12-08', size: 5, ids: expect.any(Array), done: [] })
    expect(first.ids).toHaveLength(5)
    expect(ids).toEqual(expect.arrayContaining(first.ids))
    await highlights(user.id, 'the-prophet', 3)
    expect(await todaysPicks(db(), user.id, daysFrom(EVENING, 0.04))).toEqual(first)
    for (const id of first.ids) expect(await markReviewed(db(), user.id, id, 'keep', EVENING)).toBe('done')
    const next = await todaysPicks(db(), user.id, daysFrom(EVENING, 0.25))
    expect(next.day).toBe('2026-12-09')
    expect(next.done).toEqual([])
    expect(next.ids.filter((id) => first.ids.includes(id))).toEqual([])
  })

  it('makes one set when two tabs ask at once on a new day', async () => {
    const user = await newUser()
    await highlights(user.id, 'pride-and-prejudice', 8)
    await highlights(user.id, 'the-prophet', 8)
    const [a, b] = await Promise.all([todaysPicks(db(), user.id, EVENING), todaysPicks(db(), user.id, EVENING)])
    expect(a).toEqual(b)
    expect(await raw`select 1 from daily_review_picks where user_id = ${user.id}`).toHaveLength(1)
  })

  it('leaves out highlights in a book no longer in the library or a private book that is gone', async () => {
    const user = await newUser()
    const book = await readyEbook(raw, user.id)
    const kept = await highlight(user.id, { id: book })
    await highlight(user.id, { slug: 'a-book-no-longer-here' })
    const gone = await readyEbook(raw, user.id)
    await highlight(user.id, { id: gone })
    await raw`update user_books set status = 'uploading' where id = ${gone}`
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toEqual([kept])
  })

  it('answers nothing when the review is off, or there are no highlights', async () => {
    const user = await newUser()
    expect(await todaysPicks(db(), user.id, EVENING)).toMatchObject({ size: 5, ids: [] })
    await highlights(user.id, 'pride-and-prejudice', 2)
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toHaveLength(2)
    const other = await newUser()
    await highlights(other.id, 'pride-and-prejudice', 2)
    expect(await setDailySize(db(), other.id, 0)).toBe(true)
    expect(await todaysPicks(db(), other.id, EVENING)).toMatchObject({ size: 0, ids: [] })
  })
})

describe('a day with nothing to pick', () => {
  it('stores no picks while the review is off or there is nothing to pick, so each ask stays a read', async () => {
    const user = await newUser()
    expect(await todaysPicks(db(), user.id, EVENING)).toEqual({ day: '2026-12-09', size: 5, ids: [], done: [] })
    const off = await newUser()
    await highlights(off.id, 'pride-and-prejudice', 2)
    await setDailySize(db(), off.id, 0)
    expect(await todaysPicks(db(), off.id, EVENING)).toEqual({ day: '2026-12-09', size: 0, ids: [], done: [] })
    const shown = await newUser()
    const [only] = await highlights(shown.id, 'pride-and-prejudice', 1)
    await todaysPicks(db(), shown.id, EVENING)
    await markReviewed(db(), shown.id, only ?? '', 'keep', EVENING)
    expect(await todaysPicks(db(), shown.id, daysFrom(EVENING, 1))).toMatchObject({ day: '2026-12-10', ids: [] })
    const removed = await newUser()
    await highlight(removed.id, { slug: 'a-book-no-longer-here' })
    expect(await todaysPicks(db(), removed.id, EVENING)).toMatchObject({ ids: [] })
    expect(await raw`select user_id, day::text from daily_review_picks order by user_id`).toEqual([
      { user_id: String(shown.id), day: '2026-12-09' },
    ])
  })
})

describe('setDailySize', () => {
  it('takes a size from the list only, and a new size counts from tomorrow once today is picked', async () => {
    const user = await newUser()
    await highlights(user.id, 'pride-and-prejudice', 20)
    expect(await setDailySize(db(), user.id, 7)).toBe(false)
    expect(await setDailySize(db(), user.id, 3)).toBe(true)
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toHaveLength(3)
    expect(await setDailySize(db(), user.id, 15)).toBe(true)
    expect(await todaysPicks(db(), user.id, EVENING)).toMatchObject({ size: 15, ids: expect.any(Array) })
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toHaveLength(3)
    expect((await todaysPicks(db(), user.id, daysFrom(EVENING, 1))).ids).toHaveLength(15)
  })

  it('picks at once when it is turned on after a day picked while off', async () => {
    const user = await newUser()
    await highlights(user.id, 'pride-and-prejudice', 4)
    await setDailySize(db(), user.id, 0)
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toEqual([])
    await setDailySize(db(), user.id, 3)
    expect((await todaysPicks(db(), user.id, EVENING)).ids).toHaveLength(3)
  })
})

describe('markReviewed', () => {
  it('moves a kept highlight days on and a less-often one further, and marks each done once', async () => {
    const user = await newUser()
    const [one, two] = await highlights(user.id, 'pride-and-prejudice', 2)
    await todaysPicks(db(), user.id, EVENING)
    expect(await markReviewed(db(), user.id, one ?? '', 'keep', EVENING)).toBe('done')
    expect(await markReviewed(db(), user.id, two ?? '', 'less', EVENING)).toBe('done')
    expect(await markReviewed(db(), user.id, one ?? '', 'keep', EVENING)).toBe('done')
    const kept = await reviewOf(one ?? '')
    const less = await reviewOf(two ?? '')
    expect(kept).toEqual({ due_at: daysFrom(EVENING, 3), reviewed_at: EVENING, retired_at: null })
    expect(less?.due_at.getTime()).toBeGreaterThan(kept?.due_at.getTime() ?? Infinity)
    expect((await todaysPicks(db(), user.id, EVENING)).done.sort()).toEqual([one, two].sort())
  })

  it('reviews a kept highlight again from its stored state when it comes back', async () => {
    const user = await newUser()
    const [one] = await highlights(user.id, 'pride-and-prejudice', 1)
    await todaysPicks(db(), user.id, EVENING)
    await markReviewed(db(), user.id, one ?? '', 'keep', EVENING)
    const back = daysFrom(EVENING, 3)
    expect((await todaysPicks(db(), user.id, back)).ids).toEqual([one])
    await markReviewed(db(), user.id, one ?? '', 'keep', back)
    const due = (await reviewOf(one ?? ''))?.due_at.getTime() ?? 0
    expect(due - back.getTime()).toBeGreaterThan(3 * DAY)
  })

  it('keeps a highlight out for good once it is not to be shown again', async () => {
    const user = await newUser()
    const [one] = await highlights(user.id, 'pride-and-prejudice', 1)
    await todaysPicks(db(), user.id, EVENING)
    expect(await markReviewed(db(), user.id, one ?? '', 'retire', EVENING)).toBe('done')
    expect(await reviewOf(one ?? '')).toEqual({ due_at: EVENING, reviewed_at: EVENING, retired_at: EVENING })
    expect((await todaysPicks(db(), user.id, daysFrom(EVENING, 400))).ids).toEqual([])
  })

  it('answers not_found for a highlight not in today’s picks, another reader’s, or not an id', async () => {
    const user = await newUser()
    const [picked, extra] = await highlights(user.id, 'pride-and-prejudice', 2)
    await setDailySize(db(), user.id, 3)
    const other = await newUser()
    const theirs = await highlight(other.id, { slug: 'pride-and-prejudice' })
    expect(await markReviewed(db(), user.id, picked ?? '', 'keep', EVENING)).toBe('not_found')
    await todaysPicks(db(), user.id, EVENING)
    await todaysPicks(db(), other.id, EVENING)
    const late = await highlight(user.id, { slug: 'the-prophet' })
    expect(await markReviewed(db(), user.id, late, 'keep', EVENING)).toBe('not_found')
    expect(await markReviewed(db(), user.id, theirs, 'keep', EVENING)).toBe('not_found')
    expect(await markReviewed(db(), other.id, extra ?? '', 'keep', EVENING)).toBe('not_found')
    expect(await markReviewed(db(), user.id, 'not-an-id', 'keep', EVENING)).toBe('not_found')
    expect(await markReviewed(db(), user.id, picked ?? '', 'keep', daysFrom(EVENING, 1))).toBe('not_found')
    expect(await raw`select 1 from highlight_reviews`).toHaveLength(0)
  })

  it('goes with its highlight when the highlight is deleted', async () => {
    const user = await newUser()
    const [one] = await highlights(user.id, 'pride-and-prejudice', 1)
    await todaysPicks(db(), user.id, EVENING)
    await markReviewed(db(), user.id, one ?? '', 'keep', EVENING)
    await raw`delete from highlights where id = ${one ?? ''}`
    expect(await raw`select 1 from highlight_reviews`).toHaveLength(0)
  })
})
