import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseRange } from '~/server/byte-range'
import { assertProperty } from '../../support/shared/arbitraries'

const MAX_SIZE = 10_000_000

const rangeHeaderArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.string({ maxLength: 40 }) },
  {
    weight: 3,
    arbitrary: fc
      .record({
        start: fc.oneof(fc.constant(''), fc.integer({ min: -10, max: MAX_SIZE + 1000 }).map(String)),
        end: fc.oneof(fc.constant(''), fc.integer({ min: -10, max: MAX_SIZE + 1000 }).map(String)),
        prefix: fc.constantFrom('bytes=', ' bytes=', 'items=', 'BYTES=', ''),
        suffix: fc.constantFrom('', ' ', ', 0-1'),
      })
      .map(({ prefix, start, end, suffix }) => `${prefix}${start}-${end}${suffix}`),
  },
)

describe('parseRange properties', () => {
  it('always satisfies 0 <= start <= end < size whenever it returns a range', async () => {
    await assertProperty(
      fc.property(rangeHeaderArb, fc.integer({ min: 0, max: MAX_SIZE }), (header, size) => {
        const parsed = parseRange(header, size)
        if (size === 0) {
          expect(parsed).toBeNull()
          return
        }
        if (parsed !== null) {
          expect(Number.isInteger(parsed.start)).toBe(true)
          expect(Number.isInteger(parsed.end)).toBe(true)
          expect(parsed.start).toBeGreaterThanOrEqual(0)
          expect(parsed.start).toBeLessThanOrEqual(parsed.end)
          expect(parsed.end).toBeLessThan(size)
        }
      }),
    )
  })

  it('parses every valid inclusive byte range bytes=a-b for size > 0 and 0 <= a <= b < size', async () => {
    const validRangeArb = fc.integer({ min: 1, max: MAX_SIZE }).chain((size) =>
      fc.tuple(fc.integer({ min: 0, max: size - 1 }), fc.integer({ min: 0, max: size - 1 })).map(([first, second]) => ({
        size,
        a: Math.min(first, second),
        b: Math.max(first, second),
      })),
    )

    await assertProperty(
      fc.property(validRangeArb, ({ size, a, b }) => {
        expect(parseRange(`bytes=${a}-${b}`, size)).toEqual({ start: a, end: b })
        expect(parseRange(`bytes=${a}-`, size)).toEqual({ start: a, end: size - 1 })
      }),
    )
  })

  it('clamps end to size - 1 when end >= size and rejects inverted or out-of-bounds starts', async () => {
    const boundedArb = fc.integer({ min: 1, max: MAX_SIZE }).chain((size) =>
      fc.record({
        size: fc.constant(size),
        start: fc.integer({ min: 0, max: size - 1 }),
        overflowEnd: fc.integer({ min: size, max: size + 1_000_000 }),
        pastStart: fc.integer({ min: size, max: size + 1_000_000 }),
      }),
    )

    await assertProperty(
      fc.property(boundedArb, ({ size, start, overflowEnd, pastStart }) => {
        expect(parseRange(`bytes=${start}-${overflowEnd}`, size)).toEqual({ start, end: size - 1 })
        expect(parseRange(`bytes=${pastStart}-${pastStart + 10}`, size)).toBeNull()
        if (start > 0) {
          expect(parseRange(`bytes=${start}-${start - 1}`, size)).toBeNull()
        }
      }),
    )
  })

  it('resolves suffix ranges bytes=-k with k > 0 and size > 0 to { start: Math.max(0, size - k), end: size - 1 }', async () => {
    await assertProperty(
      fc.property(
        fc.integer({ min: 1, max: MAX_SIZE }),
        fc.integer({ min: 1, max: MAX_SIZE * 2 }),
        (size, suffixLength) => {
          expect(parseRange(`bytes=-${suffixLength}`, size)).toEqual({
            start: Math.max(0, size - suffixLength),
            end: size - 1,
          })
          expect(parseRange('bytes=-0', size)).toBeNull()
        },
      ),
    )
  })
})
