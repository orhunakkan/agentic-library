import { describe, expect, it } from 'vitest'
import { newState, parseState, review, SEED_INTERVAL_DAYS, seedFromBox } from '~/server/flashcards/fsrs'
import type { ReviewResult } from '~/shared/flashcards/schedule'

const DAY = 86_400_000
const NOW = new Date('2026-12-01T09:00:00Z')
const ID = '6f1c0000-0000-4000-8000-000000000001'
const daysAfter = (date: Date, from = NOW) => (date.getTime() - from.getTime()) / DAY

describe('review', () => {
  it.each([
    ['again', 1, 1],
    ['hard', 2, 2],
    ['good', 3, 3],
    ['easy', 4, 8],
  ] as const)('schedules a new card graded %s, and logs the grade', async (grade, rating, days) => {
    const card = await seedFromBox(0, null, NOW, ID)
    const next = await review(card, grade, NOW)
    expect(daysAfter(next.dueAt)).toBe(days)
    expect(next.state.dueAt).toEqual(next.dueAt)
    expect(next.state.lastReviewAt).toEqual(NOW)
    expect(next.state.reps).toBe(1)
    expect(next.revlog).toMatchObject({ rating, reviewTime: NOW, cardId: ID })
  })

  it('puts Easy later than Good, Good later than Hard, and Again soonest, from any state', async () => {
    for (const card of [
      await seedFromBox(0, null, NOW, ID),
      await seedFromBox(3, new Date(NOW.getTime() - 7 * DAY), NOW, ID),
    ]) {
      const due = async (grade: ReviewResult) => (await review(card, grade, NOW)).dueAt.getTime()
      const [again, hard, good, easy] = await Promise.all([due('again'), due('hard'), due('good'), due('easy')])
      expect(again).toBeLessThan(hard)
      expect(hard).toBeLessThan(good)
      expect(good).toBeLessThan(easy)
    }
  })

  it('never schedules past ten years', async () => {
    let card = await seedFromBox(5, new Date(NOW.getTime() - 35 * DAY), NOW, ID)
    let at = NOW
    for (let i = 0; i < 12; i++) {
      const next = await review(card, 'easy', at)
      card = next.state
      at = next.dueAt
    }
    expect(card.scheduledDays).toBeLessThanOrEqual(3650)
  })

  it('doesn’t change the card it was given', async () => {
    const card = await seedFromBox(0, null, NOW, ID)
    const before = structuredClone(card)
    await review(card, 'good', NOW)
    expect(card).toEqual(before)
  })
})

describe('seedFromBox', () => {
  it('starts a card in box 0 as new, due when it was due', async () => {
    const dueAt = new Date('2026-11-20T10:00:00Z')
    const card = await seedFromBox(0, new Date('2026-11-19T10:00:00Z'), dueAt, ID)
    expect(card).toMatchObject({ state: 0, scheduleStatus: 'new', reps: 0, dueAt, lastReviewAt: null, cardId: ID })
  })

  it.each([1, 2, 3, 4, 5])(
    'starts a card in box %i in review, with the box’s interval as its stability',
    async (box) => {
      const days = SEED_INTERVAL_DAYS[box - 1] as number
      const reviewedAt = new Date(NOW.getTime() - days * DAY)
      const firstGood = await review(await seedFromBox(0, null, NOW, ID), 'good', NOW)
      const card = await seedFromBox(box, reviewedAt, NOW, ID)
      expect(card).toMatchObject({
        state: 2,
        scheduleStatus: 'review',
        stability: days,
        difficulty: firstGood.state.difficulty,
        lastReviewAt: reviewedAt,
        dueAt: NOW,
        scheduledDays: days,
        cardId: ID,
      })
      expect(await parseState(JSON.parse(JSON.stringify(card)))).toEqual(card)
    },
  )

  it('counts back from when it is due when a boxed card has no review time', async () => {
    const card = await seedFromBox(2, null, NOW, ID)
    expect(card.lastReviewAt).toEqual(new Date(NOW.getTime() - 3 * DAY))
  })

  it('keeps the box’s intervals as Folio’s Leitner schedule had them', () => {
    expect(SEED_INTERVAL_DAYS).toEqual([1, 3, 7, 16, 35])
  })
})

describe('parseState', () => {
  it('reads back a state stored as JSON, with its dates', async () => {
    const { state } = await review(await seedFromBox(0, null, NOW, ID), 'good', NOW)
    expect(await parseState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it('only answers states the scheduler can review', async () => {
    const { state } = await review(await seedFromBox(0, null, NOW, ID), 'good', NOW)
    for (const stability of [0, 0.0001, 0.001, 2]) {
      for (const difficulty of [0, 0.5, 1, 11]) {
        const parsed = parseState(JSON.parse(JSON.stringify({ ...state, stability, difficulty })))
        if (parsed) await expect(review(parsed, 'good', NOW), `${stability} ${difficulty}`).resolves.toBeTruthy()
      }
    }
  })

  it('reads a new card, with no review time', async () => {
    const card = await seedFromBox(0, null, NOW, ID)
    expect(await parseState(JSON.parse(JSON.stringify(card)))).toEqual(card)
  })

  it('answers null for anything else', async () => {
    const { state } = await review(await seedFromBox(0, null, NOW, ID), 'good', NOW)
    const stored: Record<string, unknown> = JSON.parse(JSON.stringify(state))
    const { stability: _, ...noStability } = stored
    for (const junk of [
      null,
      undefined,
      'state',
      7,
      [],
      {},
      noStability,
      { ...stored, stability: 'high' },
      { ...stored, state: 9 },
      { ...stored, dueAt: 'not a date' },
      { ...stored, dueAt: 12 },
      { ...stored, lastReviewAt: 'yesterday' },
      { ...stored, cardId: null },
      { ...stored, stability: 0 },
      { ...stored, stability: -3 },
      { ...stored, difficulty: 0.5 },
    ]) {
      expect(await parseState(junk), JSON.stringify(junk)).toBeNull()
    }
  })
})

describe('newState', () => {
  it("is the scheduler's new card, due now, that a first Good review schedules", async () => {
    const state = await newState(NOW, ID)
    expect(state).toMatchObject({ reps: 0, lapses: 0, lastReviewAt: null, cardId: ID, scheduleStatus: 'new' })
    expect(state.dueAt).toEqual(NOW)
    expect(parseState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(daysAfter((await review(state, 'good', NOW)).dueAt)).toBe(3)
  })
})
