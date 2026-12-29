import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { type Kek, kekId } from '~/server/config'
import { associatedData, open, seal } from '~/server/key-crypto'
import { assertProperty, unicodeTextArb } from '../../support/shared/arbitraries'

const kekArb: fc.Arbitrary<Kek> = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((bytes) => {
  const key = Buffer.from(bytes)
  return { key, id: kekId(key) }
})

const userIdArb: fc.Arbitrary<number | string> = fc.oneof(
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 1_000_000 }) },
  {
    weight: 1,
    arbitrary: fc.string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-'),
      minLength: 1,
      maxLength: 24,
    }),
  },
)

const providerArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom('anthropic', 'openai', 'elevenlabs', 'compatible') },
  {
    weight: 1,
    arbitrary: fc.string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-'),
      minLength: 1,
      maxLength: 24,
    }),
  },
)

const plaintextArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 4, arbitrary: unicodeTextArb },
  { weight: 1, arbitrary: fc.string({ minLength: 64, maxLength: 512 }) },
)

function flipBit(source: Buffer, bitIndex: number): Buffer {
  const copy = Buffer.from(source)
  const byteIndex = Math.floor(bitIndex / 8)
  const mask = 1 << (bitIndex % 8)
  copy[byteIndex] = (copy[byteIndex] ?? 0) ^ mask
  return copy
}

describe('key-crypto properties', () => {
  it('round-trips arbitrary UTF-8 plaintexts with matching KEK and AAD', async () => {
    await assertProperty(
      fc.property(plaintextArb, kekArb, userIdArb, providerArb, (plaintext, kek, userId, provider) => {
        const aad = associatedData(userId, provider)
        const sealed = seal(plaintext, kek, aad)
        expect(sealed.iv).toHaveLength(12)
        expect(sealed.authTag).toHaveLength(16)
        expect(sealed.kekId).toBe(kek.id)
        expect(open(sealed, kek, aad)).toBe(plaintext)
      }),
    )
  })

  it('produces distinct nonces and ciphertexts across repeated seals of the same plaintext', async () => {
    await assertProperty(
      fc.property(plaintextArb, kekArb, userIdArb, providerArb, (plaintext, kek, userId, provider) => {
        const aad = associatedData(userId, provider)
        const first = seal(plaintext, kek, aad)
        const second = seal(plaintext, kek, aad)
        expect(first.iv.equals(second.iv)).toBe(false)
        expect(first.authTag.equals(second.authTag)).toBe(false)
        /** Short ciphertexts (e.g. 1 byte) legitimately collide with probability 2^(-8n); check distinctness at >= 16 bytes. */
        if (first.ciphertext.length >= 16) {
          expect(first.ciphertext.equals(second.ciphertext)).toBe(false)
        }
      }),
    )
  })

  it('rejects opening with a different userId or provider AAD, or a different KEK', async () => {
    const distinctUsersArb = fc
      .tuple(userIdArb, userIdArb)
      .filter(([first, second]) => String(first) !== String(second))
    const distinctProvidersArb = fc.tuple(providerArb, providerArb).filter(([first, second]) => first !== second)
    const distinctKeksArb = fc.tuple(kekArb, kekArb).filter(([first, second]) => !first.key.equals(second.key))

    await assertProperty(
      fc.property(
        plaintextArb,
        distinctKeksArb,
        distinctUsersArb,
        distinctProvidersArb,
        (plaintext, [kek, otherKek], [userId, otherUserId], [provider, otherProvider]) => {
          const aad = associatedData(userId, provider)
          const sealed = seal(plaintext, kek, aad)

          expect(() => open(sealed, kek, associatedData(otherUserId, provider))).toThrow()
          expect(() => open(sealed, kek, associatedData(userId, otherProvider))).toThrow()
          expect(() => open(sealed, otherKek, aad)).toThrow()
        },
      ),
    )
  })

  it('rejects any single-bit flip in ciphertext, iv or authTag', async () => {
    await assertProperty(
      fc.property(
        plaintextArb,
        kekArb,
        userIdArb,
        providerArb,
        fc.nat(10_000),
        (plaintext, kek, userId, provider, rawBitIndex) => {
          const aad = associatedData(userId, provider)
          const sealed = seal(plaintext, kek, aad)

          const ivBit = rawBitIndex % (sealed.iv.length * 8)
          expect(() => open({ ...sealed, iv: flipBit(sealed.iv, ivBit) }, kek, aad)).toThrow()

          const tagBit = rawBitIndex % (sealed.authTag.length * 8)
          expect(() => open({ ...sealed, authTag: flipBit(sealed.authTag, tagBit) }, kek, aad)).toThrow()

          if (sealed.ciphertext.length > 0) {
            const bodyBit = rawBitIndex % (sealed.ciphertext.length * 8)
            expect(() => open({ ...sealed, ciphertext: flipBit(sealed.ciphertext, bodyBit) }, kek, aad)).toThrow()
          }
        },
      ),
    )
  })
})
