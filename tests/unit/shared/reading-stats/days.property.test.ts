import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { addDays, dayIn, dayStartIn, daysBetween, isDay, isTimeZone, weekdayOf } from '~/shared/reading-stats/days'
import { assertProperty, dayArb, ianaZoneArb } from '../../../support/shared/arbitraries'

const MIN_TIMESTAMP_MS = Date.UTC(1970, 0, 1, 0, 0, 0, 0)
const MAX_TIMESTAMP_MS = Date.UTC(2038, 11, 31, 23, 59, 59, 999)

describe('reading-stats days properties', () => {
  it('addDays and daysBetween are exact inverses over arbitrary days and offsets in [-1000, 1000]', async () => {
    await assertProperty(
      fc.property(dayArb, fc.integer({ min: -1000, max: 1000 }), (day, offset) => {
        const shifted = addDays(day, offset)
        expect(isDay(shifted)).toBe(true)
        expect(addDays(shifted, -offset)).toBe(day)
        expect(daysBetween(day, shifted)).toBe(offset)
        expect(daysBetween(shifted, day)).toBe(offset === 0 ? 0 : -offset)
      }),
    )
  })

  it('dayStartIn and dayIn round-trip across representative IANA timezones and DST transitions', async () => {
    await assertProperty(
      fc.property(dayArb, ianaZoneArb, (day, zone) => {
        /** Kiribati moved across the International Date Line, skipping 1994-12-31 completely. */
        fc.pre(!(zone === 'Pacific/Kiritimati' && day === '1994-12-31'))
        expect(isDay(day)).toBe(true)
        expect(isTimeZone(zone)).toBe(true)

        const start = dayStartIn(day, zone)
        expect(dayIn(start, zone)).toBe(day)
        expect(dayIn(new Date(start.getTime() - 1), zone)).toBe(addDays(day, -1))

        const weekday = weekdayOf(day)
        expect(Number.isInteger(weekday)).toBe(true)
        expect(weekday).toBeGreaterThanOrEqual(0)
        expect(weekday).toBeLessThanOrEqual(6)
        expect(weekdayOf(addDays(day, 1))).toBe((weekday + 1) % 7)
      }),
      {
        examples: [
          ['2024-09-08', 'America/Santiago'],
          ['2024-03-10', 'America/Havana'],
        ],
      },
    )
  })

  it('dayIn always produces a valid Day whose local dayStartIn is at or before the timestamp across 1970..2038', async () => {
    await assertProperty(
      fc.property(fc.integer({ min: MIN_TIMESTAMP_MS, max: MAX_TIMESTAMP_MS }), ianaZoneArb, (timestampMs, zone) => {
        const date = new Date(timestampMs)
        const day = dayIn(date, zone)
        expect(isDay(day)).toBe(true)
        const start = dayStartIn(day, zone)
        expect(start.getTime()).toBeLessThanOrEqual(date.getTime())
      }),
    )
  })
})
