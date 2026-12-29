import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blockedUntil, charactersRetryAt, type Limit, lookback, nextAllowedAt, overLimit } from '~/server/rate-limit'
import { assertProperty } from '../../support/shared/arbitraries'

const BASE_TIME_MS = Date.UTC(2026, 5, 15, 12, 0, 0)
const MINUTE_MS = 60_000

/** Deliberately naive reference model for `blockedUntil`, enumerating every contiguous window slice. */
function refBlockedUntil(times: readonly Date[], limit: Limit, now: Date): Date | null {
  const sortedMs = [...times].map((stamp) => stamp.getTime()).sort((a, b) => a - b)
  const blockEnds: number[] = []
  for (let start = 0; start + limit.max <= sortedMs.length; start++) {
    const slice = sortedMs.slice(start, start + limit.max)
    const first = slice[0] as number
    const last = slice[slice.length - 1] as number
    if (last - first <= limit.windowMs) {
      blockEnds.push(last + limit.blockMs)
    }
  }
  if (blockEnds.length === 0) return null
  const maxEnd = Math.max(...blockEnds)
  return maxEnd > now.getTime() ? new Date(maxEnd) : null
}

/** Deliberately naive reference model for `nextAllowedAt` using the exclusive lower window bound. */
function refNextAllowedAt(times: readonly Date[], limit: Limit, now: Date): Date | null {
  const cutoffMs = now.getTime() - limit.windowMs
  const activeMs = times
    .map((stamp) => stamp.getTime())
    .filter((stampMs) => stampMs > cutoffMs)
    .sort((a, b) => a - b)
  if (activeMs.length < limit.max) return null
  const expiringMs = activeMs[activeMs.length - limit.max] as number
  return new Date(expiringMs + limit.windowMs)
}

/** Reference model for `overLimit`: blocked iff `nextAllowedAt` yields a wait timestamp. */
function refOverLimit(times: readonly Date[], limit: Limit, now: Date): boolean {
  return refNextAllowedAt(times, limit, now) !== null
}

/** Deliberately naive reference model for `charactersRetryAt` dropping oldest buckets one at a time. */
function refCharactersRetryAt(
  minutes: readonly { minute: Date; characters: number }[],
  adding: number,
  limit: Limit,
  now: Date,
): Date | null {
  const cutoffMs = now.getTime() - limit.windowMs
  const activeBuckets = minutes
    .filter((bucket) => bucket.minute.getTime() + MINUTE_MS > cutoffMs)
    .sort((a, b) => a.minute.getTime() - b.minute.getTime())

  const sumCharacters = (buckets: readonly { characters: number }[]) =>
    buckets.reduce((total, bucket) => total + bucket.characters, 0)

  if (sumCharacters(activeBuckets) + adding <= limit.max) return null
  if (adding > limit.max) return new Date(now.getTime() + limit.windowMs)

  for (let dropCount = 1; dropCount <= activeBuckets.length; dropCount++) {
    const remaining = activeBuckets.slice(dropCount)
    if (sumCharacters(remaining) + adding <= limit.max) {
      const dropped = activeBuckets[dropCount - 1] as { minute: Date; characters: number }
      return new Date(dropped.minute.getTime() + MINUTE_MS + limit.windowMs)
    }
  }
  return new Date(now.getTime() + limit.windowMs)
}

const limitArb: fc.Arbitrary<Limit> = fc.record({
  max: fc.integer({ min: 1, max: 12 }),
  windowMs: fc.integer({ min: 1_000, max: 60 * MINUTE_MS }),
  blockMs: fc.oneof(
    { weight: 1, arbitrary: fc.constant(0) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 60 * MINUTE_MS }) },
  ),
})

const blockingLimitArb: fc.Arbitrary<Limit> = fc.record({
  max: fc.integer({ min: 1, max: 12 }),
  windowMs: fc.integer({ min: 1_000, max: 60 * MINUTE_MS }),
  blockMs: fc.integer({ min: 1, max: 60 * MINUTE_MS }),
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
  it('matches the independent reference model for nextAllowedAt, overLimit, and blockedUntil', async () => {
    await assertProperty(
      fc.property(limitArb, eventOffsetsArb, nowArb, (limit, offsets, now) => {
        const times = offsets.map((offset) => new Date(BASE_TIME_MS + offset))
        expect(nextAllowedAt(times, limit, now)).toEqual(refNextAllowedAt(times, limit, now))
        expect(overLimit(times, limit, now)).toBe(refOverLimit(times, limit, now))
        expect(blockedUntil(times, limit, now)).toEqual(refBlockedUntil(times, limit, now))
      }),
    )
  })

  it('matches the independent reference model for charactersRetryAt and recovers at retryAt', async () => {
    await assertProperty(
      fc.property(
        characterLimitArb,
        characterMinutesArb,
        fc.integer({ min: 0, max: 60_000 }),
        nowArb,
        (limit, minutes, adding, now) => {
          const actual = charactersRetryAt(minutes, adding, limit, now)
          const expected = refCharactersRetryAt(minutes, adding, limit, now)
          expect(actual).toEqual(expected)

          if (actual !== null) {
            expect(actual.getTime()).toBeGreaterThan(now.getTime())
            if (adding <= limit.max) {
              expect(charactersRetryAt(minutes, adding, limit, actual)).toBeNull()
            } else {
              expect(actual.getTime()).toBe(now.getTime() + limit.windowMs)
            }
          }
        },
      ),
    )
  })

  it('admits limit.max - 1 events in (now - windowMs, now] and blocks at limit.max events', async () => {
    const boundaryCaseArb = slidingLimitArb.chain((limit) =>
      fc.record({
        limit: fc.constant(limit),
        now: nowArb,
        ages: fc.array(fc.integer({ min: 0, max: limit.windowMs - 1 }), {
          minLength: limit.max,
          maxLength: limit.max,
        }),
      }),
    )

    await assertProperty(
      fc.property(boundaryCaseArb, ({ limit, now, ages }) => {
        const times = ages.map((ageMs) => new Date(now.getTime() - ageMs))
        const belowMax = times.slice(0, limit.max - 1)

        expect(nextAllowedAt(belowMax, limit, now)).toBeNull()
        expect(overLimit(belowMax, limit, now)).toBe(false)

        expect(nextAllowedAt(times, limit, now)).not.toBeNull()
        expect(overLimit(times, limit, now)).toBe(true)
      }),
    )
  })

  it('triggers a block ending at now + blockMs for any burst spanning <= windowMs, expiring at that instant', async () => {
    const burstCaseArb = blockingLimitArb.chain((limit) =>
      fc.record({
        limit: fc.constant(limit),
        now: nowArb,
        spanMs:
          limit.max === 1
            ? fc.constant(0)
            : fc.oneof(
                { weight: 1, arbitrary: fc.constant(limit.windowMs) },
                { weight: 3, arbitrary: fc.integer({ min: 0, max: limit.windowMs }) },
              ),
        interiorFractions: fc.array(fc.integer({ min: 0, max: 1_000 }), {
          minLength: Math.max(0, limit.max - 2),
          maxLength: Math.max(0, limit.max - 2),
        }),
      }),
    )

    await assertProperty(
      fc.property(burstCaseArb, ({ limit, now, spanMs, interiorFractions }) => {
        const nowMs = now.getTime()
        const times: Date[] =
          limit.max === 1
            ? [new Date(nowMs)]
            : [
                new Date(nowMs - spanMs),
                ...interiorFractions.map((fraction) => new Date(nowMs - Math.floor((spanMs * fraction) / 1_000))),
                new Date(nowMs),
              ]

        const until = blockedUntil(times, limit, now)
        expect(until?.getTime()).toBe(nowMs + limit.blockMs)
        expect(blockedUntil(times, limit, new Date(nowMs + limit.blockMs))).toBeNull()
      }),
    )
  })

  it('computes identical blockedUntil, overLimit and nextAllowedAt for any permutation of timestamps', async () => {
    await assertProperty(
      fc.property(limitArb, timesAndPermutationArb, nowArb, (limit, { times, shuffled }, now) => {
        expect(blockedUntil(shuffled, limit, now)).toEqual(blockedUntil(times, limit, now))
        expect(overLimit(shuffled, limit, now)).toBe(overLimit(times, limit, now))
        expect(nextAllowedAt(shuffled, limit, now)).toEqual(nextAllowedAt(times, limit, now))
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
})
