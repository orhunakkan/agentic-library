import '@tanstack/react-start/server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'

/** One-time codes from an authenticator app: RFC 6238 on HMAC-SHA-1, 6 digits and 30-second steps. */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEP_SECONDS = 30
const DIGITS = 6
/** How many steps either side of now a code is still taken from, for a clock that is a little off. */
const DRIFT_STEPS = 1

/** RFC 4648 base32, without padding. */
export function base32Encode(bytes: Uint8Array): string {
  let text = ''
  let bits = 0
  let pending = 0
  for (const byte of bytes) {
    pending = (pending << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      text += ALPHABET[(pending >> bits) & 31]
    }
    pending &= (1 << bits) - 1
  }
  return bits > 0 ? text + ALPHABET[(pending << (5 - bits)) & 31] : text
}

/** The bytes of unpadded base32 in capitals, or null when `text` holds anything else. */
export function base32Decode(text: string): Uint8Array | null {
  const bytes: number[] = []
  let bits = 0
  let pending = 0
  for (const letter of text) {
    const value = ALPHABET.indexOf(letter)
    if (value < 0) return null
    pending = (pending << 5) | value
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push(pending >> bits)
      pending &= (1 << bits) - 1
    }
  }
  return Uint8Array.from(bytes)
}

/** RFC 6238: HMAC-SHA-1, 6 digits. */
export function totpAt(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', secret).update(counter).digest()
  const offset = mac.readUInt8(mac.length - 1) & 15
  const number = mac.readUInt32BE(offset) & 0x7fffffff
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0')
}

export const stepOf = (now: Date) => Math.floor(now.getTime() / (STEP_SECONDS * 1000))

/** The step a code matches within one step either side, or null; never a step at or before `lastStep`. */
export function matchStep(secret: Uint8Array, code: string, now: Date, lastStep: number | null): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null
  const typed = Buffer.from(code)
  const current = stepOf(now)
  for (let step = current - DRIFT_STEPS; step <= current + DRIFT_STEPS; step++) {
    if (lastStep !== null && step <= lastStep) continue
    if (timingSafeEqual(Buffer.from(totpAt(secret, step)), typed)) return step
  }
  return null
}

/**
 * What a reader typed in a code field: six digits are an app's code, and anything else a recovery code, in capitals
 * and without spaces or dashes, as it is hashed.
 */
export function readTypedCode(text: string): { kind: 'totp' | 'recovery'; code: string } {
  const code = text.replace(/\s/g, '')
  return /^[0-9]{6}$/.test(code)
    ? { kind: 'totp', code }
    : { kind: 'recovery', code: code.replaceAll('-', '').toUpperCase() }
}

/** The address a QR code holds for an authenticator app. Spaces are %20: some apps show a `+` as it is. */
export function otpauthUri(secret: Uint8Array, account: string, issuer: string): string {
  const name = encodeURIComponent(issuer)
  return (
    `otpauth://totp/${name}:${encodeURIComponent(account)}?secret=${base32Encode(secret)}&issuer=${name}` +
    `&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`
  )
}
