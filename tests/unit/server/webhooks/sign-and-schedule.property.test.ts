import { createHmac, timingSafeEqual } from 'node:crypto'
import * as fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const deliverMock = vi.hoisted(() => ({ deliverDue: vi.fn(), BATCH_SIZE: 50 }))
vi.mock('~/server/webhooks/deliver', () => deliverMock)
vi.mock('~/server/db', () => ({ getDb: () => 'property-pool' }))

import type { Pool } from '~/server/db'
import { RETRY_AFTER, retryDelaySeconds } from '~/server/webhooks/backoff'
import { deliverWebhooks, NUDGE_DELAY_MS, nudgeWebhooks } from '~/server/webhooks/schedule'
import { SECRET_PREFIX, signature } from '~/server/webhooks/sign'
import { assertProperty, unicodeTextArb } from '../../../support/shared/arbitraries'

const keyBytesArb: fc.Arbitrary<Uint8Array> = fc.uint8Array({ minLength: 16, maxLength: 64 })

const messageIdArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_'),
  minLength: 1,
  maxLength: 48,
})

const timestampArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 4_000_000_000 })

const payloadArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 3, arbitrary: unicodeTextArb },
  { weight: 2, arbitrary: fc.json() },
)

function secretFromBytes(bytes: Uint8Array): string {
  return `${SECRET_PREFIX}${Buffer.from(bytes).toString('base64')}`
}

function verifySignature(secret: string, messageId: string, timestamp: number, body: string, header: string): boolean {
  if (!header.startsWith('v1,')) return false
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64')
  const expected = createHmac('sha256', key).update(`${messageId}.${timestamp}.${body}`).digest()
  const actual = Buffer.from(header.slice(3), 'base64')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function flipKeyBit(bytes: Uint8Array, rawBit: number): Uint8Array {
  const copy = new Uint8Array(bytes)
  const bitIndex = rawBit % (copy.length * 8)
  const byteIndex = Math.floor(bitIndex / 8)
  copy[byteIndex] = (copy[byteIndex] ?? 0) ^ (1 << (bitIndex % 8))
  return copy
}

function mutateStringByte(text: string, position: number): string {
  if (text.length === 0) return 'x'
  const index = position % text.length
  const code = text.charCodeAt(index)
  const replacement = code === 0x78 ? 'y' : 'x'
  return `${text.slice(0, index)}${replacement}${text.slice(index + 1)}`
}

describe('webhook HMAC signing properties', () => {
  it('verifies cleanly with matching secret, messageId, timestamp and payload', async () => {
    await assertProperty(
      fc.property(keyBytesArb, messageIdArb, timestampArb, payloadArb, (keyBytes, messageId, timestamp, body) => {
        const secret = secretFromBytes(keyBytes)
        const signed = signature(secret, messageId, timestamp, body)
        expect(signed.startsWith('v1,')).toBe(true)
        expect(verifySignature(secret, messageId, timestamp, body, signed)).toBe(true)
        expect(signature(secret, messageId, timestamp, body)).toBe(signed)
      }),
    )
  })

  it('fails verification when any byte changes in payload, timestamp, messageId or secret', async () => {
    await assertProperty(
      fc.property(
        keyBytesArb,
        messageIdArb,
        timestampArb,
        payloadArb,
        fc.nat(10_000),
        fc.integer({ min: 1, max: 1_000_000 }),
        (keyBytes, messageId, timestamp, body, rawIndex, tsDelta) => {
          const secret = secretFromBytes(keyBytes)
          const signed = signature(secret, messageId, timestamp, body)

          const tamperedBody = mutateStringByte(body, rawIndex)
          expect(verifySignature(secret, messageId, timestamp, tamperedBody, signed)).toBe(false)

          const tamperedTimestamp = timestamp + tsDelta
          expect(verifySignature(secret, messageId, tamperedTimestamp, body, signed)).toBe(false)

          const tamperedMessageId = mutateStringByte(messageId, rawIndex)
          expect(verifySignature(secret, tamperedMessageId, timestamp, body, signed)).toBe(false)

          const tamperedSecret = secretFromBytes(flipKeyBit(keyBytes, rawIndex))
          expect(verifySignature(tamperedSecret, messageId, timestamp, body, signed)).toBe(false)
        },
      ),
    )
  })
})

describe('webhook retry backoff scheduling properties', () => {
  const nonBusyStatusArb: fc.Arbitrary<number | null> = fc.oneof(
    fc.constant(null),
    fc.constantFrom(400, 404, 408, 422, 500, 502, 504),
  )

  const retryAfterHeaderArb: fc.Arbitrary<string | null> = fc.oneof(
    fc.constant(null),
    fc.integer({ min: -60, max: 200_000 }).map((seconds) => String(seconds)),
    fc.constant('not-a-date'),
  )

  it('is strictly positive, non-decreasing across attempt counts, and terminates cleanly at max attempts', async () => {
    const maxRetries = RETRY_AFTER.length
    await assertProperty(
      fc.property(
        nonBusyStatusArb,
        fc.integer({ min: 1, max: maxRetries }),
        fc.integer({ min: 1, max: maxRetries }),
        fc.integer({ min: maxRetries + 1, max: maxRetries + 20 }),
        fc.integer({ min: 1_000_000, max: 2_000_000_000_000 }),
        (status, attemptA, attemptB, beyondMax, nowMs) => {
          const earlier = Math.min(attemptA, attemptB)
          const later = Math.max(attemptA, attemptB)
          const delayEarlier = retryDelaySeconds(earlier, status, null, nowMs)
          const delayLater = retryDelaySeconds(later, status, null, nowMs)

          expect(delayEarlier).not.toBeNull()
          expect(delayLater).not.toBeNull()
          expect(delayEarlier as number).toBeGreaterThan(0)
          expect(delayLater as number).toBeGreaterThanOrEqual(delayEarlier as number)

          expect(retryDelaySeconds(beyondMax, status, null, nowMs)).toBeNull()
          expect(retryDelaySeconds(earlier, 410, null, nowMs)).toBeNull()
          expect(retryDelaySeconds(0, status, null, nowMs)).toBeNull()
        },
      ),
    )
  })

  it('respects Retry-After on 429 and 503 without ever dropping below the base backoff or exceeding one day', async () => {
    const maxRetries = RETRY_AFTER.length
    await assertProperty(
      fc.property(
        fc.constantFrom(429, 503),
        fc.integer({ min: 1, max: maxRetries }),
        retryAfterHeaderArb,
        fc.integer({ min: 1_000_000, max: 2_000_000_000_000 }),
        (busyStatus, attempt, header, nowMs) => {
          const base = retryDelaySeconds(attempt, 500, null, nowMs) as number
          const busy = retryDelaySeconds(attempt, busyStatus, header, nowMs)
          expect(busy).not.toBeNull()
          expect(busy as number).toBeGreaterThanOrEqual(base)
          expect(busy as number).toBeLessThanOrEqual(24 * 60 * 60)
          expect(retryDelaySeconds(maxRetries + 1, busyStatus, header, nowMs)).toBeNull()
        },
      ),
    )
  })
})

describe('webhook nudge scheduler properties', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    deliverMock.deliverDue.mockReset().mockResolvedValue(0)
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    errorSpy.mockRestore()
  })

  it('coalesces arbitrary nudge bursts into one run and drains full batches until a partial batch terminates', async () => {
    await assertProperty(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: deliverMock.BATCH_SIZE - 1 }),
        async (burstCount, fullBatches, finalBatch) => {
          deliverMock.deliverDue.mockReset()
          for (let i = 0; i < fullBatches; i++) deliverMock.deliverDue.mockResolvedValueOnce(deliverMock.BATCH_SIZE)
          deliverMock.deliverDue.mockResolvedValueOnce(finalBatch)

          for (let i = 0; i < burstCount; i++) nudgeWebhooks()
          await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * (fullBatches + 2))
          expect(errorSpy).not.toHaveBeenCalled()

          expect(deliverMock.deliverDue).toHaveBeenCalledTimes(fullBatches + 1)

          deliverMock.deliverDue.mockReset().mockResolvedValueOnce(finalBatch)
          await deliverWebhooks('property-pool' as unknown as Pool)
          await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * 2)
          expect(deliverMock.deliverDue).toHaveBeenCalledTimes(1)
        },
      ),
      { numRuns: 50 },
    )
  })
})
