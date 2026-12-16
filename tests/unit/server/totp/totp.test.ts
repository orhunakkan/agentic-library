import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, matchStep, otpauthUri, readTypedCode, stepOf, totpAt } from '~/server/totp/totp'

/** The secret RFC 6238's Appendix B uses for its SHA-1 vectors. */
const RFC_SECRET = Buffer.from('12345678901234567890')
const at = (seconds: number) => new Date(seconds * 1000)

describe('base32', () => {
  /** RFC 4648, section 10, without the padding. */
  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('writes %j as %s, and reads it back', (text, encoded) => {
    expect(base32Encode(Buffer.from(text))).toBe(encoded)
    expect(Buffer.from(base32Decode(encoded) ?? []).toString()).toBe(text)
  })

  it('reads nothing from text that isn’t base32', () => {
    expect(base32Decode('MZXW1')).toBeNull()
    expect(base32Decode('mzxw6')).toBeNull()
    expect(base32Decode('MZXW6===')).toBeNull()
  })
})

describe('totpAt', () => {
  /** RFC 6238, Appendix B: the SHA-1 rows, whose last 6 digits are the 6-digit codes. */
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('gives the RFC’s code at %i seconds', (seconds, code) => {
    expect(totpAt(RFC_SECRET, stepOf(at(seconds)))).toBe(code)
  })
})

describe('matchStep', () => {
  const now = at(1111111109)
  const step = stepOf(now)

  it('takes the code of the step before, the step itself and the step after, and says which it was', () => {
    for (const near of [step - 1, step, step + 1])
      expect(matchStep(RFC_SECRET, totpAt(RFC_SECRET, near), now, null)).toBe(near)
  })

  it('refuses a code two steps away on either side', () => {
    for (const far of [step - 2, step + 2]) expect(matchStep(RFC_SECRET, totpAt(RFC_SECRET, far), now, null)).toBeNull()
  })

  it('refuses a code at or before the last step used, and takes a later one', () => {
    expect(matchStep(RFC_SECRET, totpAt(RFC_SECRET, step), now, step)).toBeNull()
    expect(matchStep(RFC_SECRET, totpAt(RFC_SECRET, step - 1), now, step)).toBeNull()
    expect(matchStep(RFC_SECRET, totpAt(RFC_SECRET, step + 1), now, step)).toBe(step + 1)
  })

  it('refuses what isn’t six digits', () => {
    for (const code of ['', '08180', '0818041', 'abcdef', '٠٨١٨٠٤'])
      expect(matchStep(RFC_SECRET, code, now, null)).toBeNull()
  })
})

describe('readTypedCode', () => {
  it('reads six digits as an app’s code, whatever the spaces', () => {
    expect(readTypedCode(' 081 804 ')).toEqual({ kind: 'totp', code: '081804' })
  })

  it('reads anything else as a recovery code, in capitals without spaces or dashes', () => {
    expect(readTypedCode('abcde fghij')).toEqual({ kind: 'recovery', code: 'ABCDEFGHIJ' })
    expect(readTypedCode('ABCDE-FGHIJ')).toEqual({ kind: 'recovery', code: 'ABCDEFGHIJ' })
    expect(readTypedCode('08180')).toEqual({ kind: 'recovery', code: '08180' })
  })
})

describe('otpauthUri', () => {
  it('names the issuer, the account and the settings every app reads', () => {
    expect(otpauthUri(RFC_SECRET, 'ada', 'Folio')).toBe(
      'otpauth://totp/Folio:ada?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Folio&algorithm=SHA1&digits=6&period=30',
    )
  })

  it('writes a space as %20, which apps read, rather than +', () => {
    expect(otpauthUri(RFC_SECRET, 'ada', 'My Folio')).toContain('/My%20Folio:ada?')
    expect(otpauthUri(RFC_SECRET, 'ada', 'My Folio')).toContain('&issuer=My%20Folio&')
  })
})
