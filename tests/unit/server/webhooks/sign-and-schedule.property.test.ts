import * as fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const deliverMock = vi.hoisted(() => ({ deliverDue: vi.fn(), BATCH_SIZE: 50 }))
vi.mock('~/server/webhooks/deliver', () => deliverMock)
vi.mock('~/server/db', () => ({ getDb: () => 'property-pool' }))

import type { Pool } from '~/server/db'
import { verifySvixSignature } from '~/server/mail/signature'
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

/** Known-answer vectors computed externally with Python's `hmac.new(key, f"{id}.{ts}.{body}", sha256)`. */
const KNOWN_SIGNATURE_VECTORS = [
  {
    keyBytes: Uint8Array.from(Buffer.from('test-signing-key-01', 'utf8')),
    messageId: 'msg_01',
    timestamp: 1_700_000_000,
    body: '{"event":"book.added"}',
    expected: 'v1,/aS+P4alfjkdvgwbHqkNuSJG4eYqX6eagp/iAFP62xU=',
  },
  {
    keyBytes: Uint8Array.from({ length: 16 }, (_, index) => index),
    messageId: 'msg_empty',
    timestamp: 0,
    body: '',
    expected: 'v1,6ksQOCN/OpPSWzUrgUr/q+d06D2gDH3nws8Dp0FMiGU=',
  },
  {
    keyBytes: Uint8Array.from(Buffer.from('another-secret-key-with-32-bytes', 'utf8')),
    messageId: 'msg_unicode-42',
    timestamp: 1_767_000_123,
    body: '{"text":"café 📖"}',
    expected: 'v1,LaCja9RpKaTSXmS8KP9buvHWNFJLyxtxJq9t26SaKTU=',
  },
] as const

function secretFromBytes(bytes: Uint8Array): string {
  return `${SECRET_PREFIX}${Buffer.from(bytes).toString('base64')}`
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

/** Independent reference model for HTTP `Retry-After` parsing (delta-seconds or HTTP-date, clamped to 60..86400s). */
function refRetryAfterSeconds(header: string | null, nowMs: number): number {
  const text = (header ?? '').trim()
  const parsed = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - nowMs) / 1000)
  if (!Number.isFinite(parsed) || parsed <= 0) return 60
  return Math.min(parsed, 86_400)
}

describe('webhook HMAC signing properties', () => {
  it('matches externally computed Standard Webhooks known-answer vectors', () => {
    for (const vector of KNOWN_SIGNATURE_VECTORS) {
      const secret = secretFromBytes(vector.keyBytes)
      expect(signature(secret, vector.messageId, vector.timestamp, vector.body)).toBe(vector.expected)
    }
  })

  it('verifies cleanly through verifySvixSignature with matching secret, messageId, timestamp and payload', async () => {
    await assertProperty(
      fc.property(keyBytesArb, messageIdArb, timestampArb, payloadArb, (keyBytes, messageId, timestamp, body) => {
        const secret = secretFromBytes(keyBytes)
        const signed = signature(secret, messageId, timestamp, body)
        const key = Buffer.from(keyBytes)
        const now = new Date(timestamp * 1000)

        expect(signed.startsWith('v1,')).toBe(true)
        expect(
          verifySvixSignature({ id: messageId, timestamp: String(timestamp), signature: signed, body, key, now }),
        ).toBe('ok')
        expect(signature(secret, messageId, timestamp, body)).toBe(signed)
      }),
    )
  })

  it('fails verifySvixSignature when any byte changes in payload, timestamp, messageId or secret', async () => {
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
          const key = Buffer.from(keyBytes)
          const now = new Date(timestamp * 1000)

          const tamperedBody = mutateStringByte(body, rawIndex)
          expect(
            verifySvixSignature({
              id: messageId,
              timestamp: String(timestamp),
              signature: signed,
              body: tamperedBody,
              key,
              now,
            }),
          ).toBe('bad-signature')

          const tamperedTimestamp = timestamp + tsDelta
          expect(
            verifySvixSignature({
              id: messageId,
              timestamp: String(tamperedTimestamp),
              signature: signed,
              body,
              key,
              now: new Date(tamperedTimestamp * 1000),
            }),
          ).toBe('bad-signature')

          const tamperedMessageId = mutateStringByte(messageId, rawIndex)
          expect(
            verifySvixSignature({
              id: tamperedMessageId,
              timestamp: String(timestamp),
              signature: signed,
              body,
              key,
              now,
            }),
          ).toBe('bad-signature')

          const tamperedKey = Buffer.from(flipKeyBit(keyBytes, rawIndex))
          expect(
            verifySvixSignature({
              id: messageId,
              timestamp: String(timestamp),
              signature: signed,
              body,
              key: tamperedKey,
              now,
            }),
          ).toBe('bad-signature')
        },
      ),
    )
  })
})

describe('webhook retry backoff scheduling properties', () => {
  const nonBusyStatusArb: fc.Arbitrary<number | null> = fc.oneof(
    fc.constant(null),
    fc.constantFrom(400, 404, 500, 502, 504),
  )

  const nowMsArb: fc.Arbitrary<number> = fc.integer({
    min: Date.UTC(2020, 0, 1),
    max: Date.UTC(2035, 0, 1),
  })

  const nonIntegerAttemptArb: fc.Arbitrary<number> = fc.oneof(
    fc
      .double({ min: 0.01, max: RETRY_AFTER.length, noNaN: true, noDefaultInfinity: true })
      .filter((n) => !Number.isInteger(n)),
    fc.constant(Number.NaN),
    fc.constant(Number.POSITIVE_INFINITY),
    fc.constant(Number.NEGATIVE_INFINITY),
  )

  it('pins every valid attempt and non-busy status to RETRY_AFTER and returns null for invalid attempts or 410 Gone', async () => {
    const maxRetries = RETRY_AFTER.length
    await assertProperty(
      fc.property(
        nonBusyStatusArb,
        fc.integer({ min: 1, max: maxRetries }),
        fc.integer({ min: -50, max: 0 }),
        fc.integer({ min: maxRetries + 1, max: maxRetries + 50 }),
        nonIntegerAttemptArb,
        nowMsArb,
        (status, attempt, nonPositiveAttempt, beyondMax, nonIntegerAttempt, nowMs) => {
          expect(retryDelaySeconds(attempt, status, null, nowMs)).toBe(RETRY_AFTER[attempt - 1])
          expect(retryDelaySeconds(nonPositiveAttempt, status, null, nowMs)).toBeNull()
          expect(retryDelaySeconds(nonIntegerAttempt, status, null, nowMs)).toBeNull()
          expect(retryDelaySeconds(beyondMax, status, null, nowMs)).toBeNull()
          expect(retryDelaySeconds(attempt, 410, null, nowMs)).toBeNull()
        },
      ),
    )
  })

  it('matches max(RETRY_AFTER[attempts - 1], refRetryAfterSeconds) on 429 and 503 across delta-seconds, HTTP-dates, and garbage', async () => {
    const maxRetries = RETRY_AFTER.length
    const busyCaseArb = nowMsArb.chain((nowMs) =>
      fc.record({
        nowMs: fc.constant(nowMs),
        busyStatus: fc.constantFrom(429, 503),
        attempt: fc.integer({ min: 1, max: maxRetries }),
        header: fc.oneof(
          fc.constant(null),
          fc.constant('0'),
          fc.integer({ min: -3_600, max: -1 }).map((seconds) => String(seconds)),
          fc.integer({ min: 1, max: 86_400 }).map((seconds) => String(seconds)),
          fc.integer({ min: 86_401, max: 250_000 }).map((seconds) => String(seconds)),
          fc.integer({ min: 1, max: 86_400 }).map((seconds) => `  ${seconds}  `),
          fc
            .integer({ min: -3_600, max: 180_000 })
            .map((deltaSeconds) => new Date(nowMs + deltaSeconds * 1000).toUTCString()),
          fc.constantFrom('', '   ', 'not-a-date', '12.5', '120s', 'Infinity', 'NaN'),
        ),
      }),
    )

    await assertProperty(
      fc.property(busyCaseArb, ({ nowMs, busyStatus, attempt, header }) => {
        const expected = Math.max(RETRY_AFTER[attempt - 1] as number, refRetryAfterSeconds(header, nowMs))
        expect(retryDelaySeconds(attempt, busyStatus, header, nowMs)).toBe(expected)
        expect(retryDelaySeconds(maxRetries + 1, busyStatus, header, nowMs)).toBeNull()
      }),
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
