import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blockedUntil, charactersRetryAt, type Limit, lookback, nextAllowedAt, overLimit } from '~/server/rate-limit'
import { assertProperty } from '../../support/shared/arbitraries'

const BASE_TIME_MS = Date.UTC(2026, 5, 15, 12, 0, 0)
const MINUTE_MS = 60_000

const limitArb: fc.Arbitrary<Limit> = fc.record({
  max: fc.integer({ min: 1, max: 12 }),
  windowMs: fc.integer({ min: 1_000, max: 60 * MINUTE_MS }),
  blockMs: fc.oneof(
    { weight: 1, arbitrary: fc.constant(0) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 60 * MINUTE_MS }) },
  ),
})

const slidingLimitArb: fc.Arbitrary<Limit> = fc.record({
  max: fc.integer({ min: 1, max: 12 }),
  windowMs: fc.integer({ min: 1_000, max: 60 * MINUTE_MS }),
  blockMs: fc.constant(0),
})

const nowArb: fc.Arbitrary<Date> = fc
  .integer({ min: -30 * MINUTE_MS, max: 30 * MINUTE_MS })
  .map((offset) => new Date(BASE_TIME_MS + offset))

const eventOffsetsArb: fc.Arbitrary<number[]> = fc.array(fc.integer({ min: -180 * MINUTE_MS, max: 30 * MINUTE_MS }), {
  minLength: 0,
  maxLength: 30,
})

function shuffleWithOrder<T>(items: readonly T[], order: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, key: order[index] ?? 0 }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.item)
}

const timesAndPermutationArb: fc.Arbitrary<{ times: Date[]; shuffled: Date[] }> = eventOffsetsArb.chain((offsets) =>
  fc.array(fc.integer(), { minLength: offsets.length, maxLength: offsets.length }).map((order) => {
    const times = offsets.map((offset) => new Date(BASE_TIME_MS + offset))
    return { times, shuffled: shuffleWithOrder(times, order) }
  }),
)

const characterLimitArb: fc.Arbitrary<Limit> = fc.record({
  max: fc.integer({ min: 1, max: 50_000 }),
  windowMs: fc.integer({ min: MINUTE_MS, max: 120 * MINUTE_MS }),
  blockMs: fc.constant(0),
})

const characterMinutesArb: fc.Arbitrary<{ minute: Date; characters: number }[]> = fc
  .array(
    fc.record({
      minuteOffset: fc.integer({ min: -180, max: 30 }),
      characters: fc.integer({ min: 0, max: 20_000 }),
    }),
    { minLength: 0, maxLength: 30 },
  )
  .map((entries) =>
    entries.map(({ minuteOffset, characters }) => ({
      minute: new Date(BASE_TIME_MS + minuteOffset * MINUTE_MS),
      characters,
    })),
  )

describe('rate-limit window properties', () => {
  it('computes identical blockedUntil, overLimit and nextAllowedAt for any permutation of timestamps', async () => {
    await assertProperty(
      fc.property(limitArb, timesAndPermutationArb, nowArb, (limit, { times, shuffled }, now) => {
        expect(blockedUntil(shuffled, limit, now)).toEqual(blockedUntil(times, limit, now))
        expect(overLimit(shuffled, limit, now)).toBe(overLimit(times, limit, now))
        expect(nextAllowedAt(shuffled, limit, now)).toEqual(nextAllowedAt(times, limit, now))
      }),
    )
  })

  it('matches overLimit with nextAllowedAt !== null when blockMs is zero', async () => {
    await assertProperty(
      fc.property(slidingLimitArb, eventOffsetsArb, nowArb, (limit, offsets, now) => {
        const times = offsets.map((offset) => new Date(BASE_TIME_MS + offset))
        expect(overLimit(times, limit, now)).toBe(nextAllowedAt(times, limit, now) !== null)
      }),
    )
  })

  it('ignores events strictly older than now - lookback(limit)', async () => {
    await assertProperty(
      fc.property(
        limitArb,
        eventOffsetsArb,
        nowArb,
        fc.integer({ min: 1, max: 120 * MINUTE_MS }),
        (limit, offsets, now, extraAgeMs) => {
          const times = offsets.map((offset) => new Date(BASE_TIME_MS + offset))
          const expiredEvent = new Date(now.getTime() - lookback(limit) - extraAgeMs)
          const withExpired = [...times, expiredEvent]

          expect(overLimit(withExpired, limit, now)).toBe(overLimit(times, limit, now))
          expect(nextAllowedAt(withExpired, limit, now)).toEqual(nextAllowedAt(times, limit, now))
          expect(blockedUntil(withExpired, limit, now)).toEqual(blockedUntil(times, limit, now))
        },
      ),
    )
  })

  it('returns a future retryAt where evaluating at retryAt is no longer over limit', async () => {
    await assertProperty(
      fc.property(slidingLimitArb, eventOffsetsArb, nowArb, (limit, offsets, now) => {
        const times = offsets.map((offset) => new Date(BASE_TIME_MS + offset))
        const retryAt = nextAllowedAt(times, limit, now)
        if (retryAt === null) {
          expect(overLimit(times, limit, now)).toBe(false)
          return
        }
        expect(retryAt.getTime()).toBeGreaterThan(now.getTime())
        expect(overLimit(times, limit, retryAt)).toBe(false)
        expect(nextAllowedAt(times, limit, retryAt)).toBeNull()
      }),
    )
  })

  it('admits character usage iff within limit and otherwise returns a future timestamp where it fits', async () => {
    await assertProperty(
      fc.property(
        characterLimitArb,
        characterMinutesArb,
        fc.integer({ min: 0, max: 60_000 }),
        nowArb,
        (limit, minutes, adding, now) => {
          const activeCharacters = minutes
            .filter((entry) => entry.minute.getTime() + MINUTE_MS > now.getTime() - limit.windowMs)
            .reduce((sum, entry) => sum + entry.characters, 0)

          const retryAt = charactersRetryAt(minutes, adding, limit, now)

          if (activeCharacters + adding <= limit.max) {
            expect(retryAt).toBeNull()
            return
          }

          expect(retryAt).not.toBeNull()
          const resolvedRetryAt = retryAt as Date
          expect(resolvedRetryAt.getTime()).toBeGreaterThan(now.getTime())

          if (adding <= limit.max) {
            expect(charactersRetryAt(minutes, adding, limit, resolvedRetryAt)).toBeNull()
          } else {
            expect(resolvedRetryAt.getTime()).toBe(now.getTime() + limit.windowMs)
          }
        },
      ),
    )
  })
})
