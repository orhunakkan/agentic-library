import { describe, expect, it } from 'vitest'
import {
  isReservedSignupName,
  RESERVED_SIGNUP_NAMES,
  SIGNUP_ERRORS,
  SIGNUP_MODES,
  USERNAME_PATTERN,
} from '~/shared/signup/signup'

describe('the reserved names', () => {
  it('are lowercase usernames, each once', () => {
    for (const name of RESERVED_SIGNUP_NAMES) {
      expect(name).toBe(name.toLowerCase())
      expect(USERNAME_PATTERN.test(name), name).toBe(true)
    }
    expect(new Set(RESERVED_SIGNUP_NAMES).size).toBe(RESERVED_SIGNUP_NAMES.length)
  })

  it('include the names the site seems to speak for, and not ordinary ones', () => {
    for (const name of ['admin', 'folio', 'no-reply', 'new']) expect(isReservedSignupName(name)).toBe(true)
    for (const name of ['orhun', 'tester', 'ann']) expect(isReservedSignupName(name)).toBe(false)
  })
})

describe('the codes', () => {
  it('list the modes and each error once', () => {
    expect(SIGNUP_MODES).toEqual(['off', 'invite', 'open'])
    expect(new Set(SIGNUP_ERRORS).size).toBe(SIGNUP_ERRORS.length)
    expect(SIGNUP_ERRORS).toContain('unavailable')
  })
})
