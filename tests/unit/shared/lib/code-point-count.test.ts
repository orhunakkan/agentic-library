import { describe, expect, it } from 'vitest'
import { codePointCount } from '~/shared/lib/code-point-count'

describe('codePointCount', () => {
  it('counts a character past U+FFFF once, where length counts its two code units', () => {
    expect('a😀'.length).toBe(3)
    expect(codePointCount('a😀')).toBe(2)
  })

  it('counts an accent written apart from its letter as a code point of its own', () => {
    expect(codePointCount('e\u0301')).toBe(2)
  })

  it('counts nothing in an empty string', () => {
    expect(codePointCount('')).toBe(0)
  })
})
