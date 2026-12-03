import { describe, expect, it } from 'vitest'
import { needsUserInfo, readClaims } from '~/server/oidc/claims'

describe('readClaims', () => {
  it('reads the subject, email and names from the ID token', () => {
    expect(
      readClaims(
        { sub: 'abc', email: 'Ann@IdP.test', email_verified: true, preferred_username: 'ann', name: 'Ann Lee' },
        null,
      ),
    ).toEqual({
      subject: 'abc',
      email: 'Ann@IdP.test',
      emailVerified: true,
      preferredUsername: 'ann',
      name: 'Ann Lee',
      authTime: null,
      groups: [],
    })
  })

  it('has no identity without a subject of 1 to 255 characters', () => {
    expect(readClaims({}, null)).toBeNull()
    expect(readClaims({ sub: '' }, null)).toBeNull()
    expect(readClaims({ sub: 42 }, null)).toBeNull()
    expect(readClaims({ sub: 'x'.repeat(256) }, null)).toBeNull()
    expect(readClaims('not claims', null)).toBeNull()
  })

  it('counts an email as verified only when email_verified is the boolean true', () => {
    for (const verified of ['true', 1, null, undefined, false])
      expect(readClaims({ sub: 'a', email: 'a@b.test', email_verified: verified }, null)?.emailVerified).toBe(false)
  })

  it('takes the email and whether it is verified from UserInfo, together, when the ID token has none', () => {
    const info = { sub: 'a', email: 'a@b.test', email_verified: true, preferred_username: 'from-info' }
    expect(readClaims({ sub: 'a' }, info)).toMatchObject({
      email: 'a@b.test',
      emailVerified: true,
      preferredUsername: 'from-info',
    })
    expect(readClaims({ sub: 'a', email: 'id@b.test' }, info)).toMatchObject({
      email: 'id@b.test',
      emailVerified: false,
    })
  })

  it('ignores claims of the wrong type or length', () => {
    expect(
      readClaims({ sub: 'a', email: ['a@b.test'], preferred_username: 7, name: 'n'.repeat(256) }, 'not an object'),
    ).toEqual({
      subject: 'a',
      email: null,
      emailVerified: false,
      preferredUsername: null,
      name: null,
      authTime: null,
      groups: [],
    })
  })

  it('takes when the reader last signed in at the provider from the ID token alone, in whole seconds', () => {
    expect(readClaims({ sub: 'a', auth_time: 1_800_000_000 }, null)?.authTime).toBe(1_800_000_000)
    expect(readClaims({ sub: 'a' }, { auth_time: 1_800_000_000 })?.authTime).toBeNull()
    expect(readClaims({ sub: 'a', auth_time: '1800000000' }, null)?.authTime).toBeNull()
    expect(readClaims({ sub: 'a', auth_time: 1.5 }, null)?.authTime).toBeNull()
  })
})

describe('reading groups', () => {
  it('reads the named claim from the ID token as a list of strings', () => {
    expect(readClaims({ sub: 'a', groups: ['readers', 'admins'] }, null)?.groups).toEqual(['readers', 'admins'])
    expect(readClaims({ sub: 'a', roles: ['admins'], groups: ['x'] }, null, 'roles')?.groups).toEqual(['admins'])
  })

  it('reads it from UserInfo when the ID token has none', () => {
    expect(readClaims({ sub: 'a' }, { groups: ['readers'] })?.groups).toEqual(['readers'])
    expect(readClaims({ sub: 'a', groups: [] }, { groups: ['readers'] })?.groups).toEqual([])
  })

  it('treats a claim of the wrong shape as no groups', () => {
    for (const groups of ['admins', ['admins', 7], { admins: true }, null, 7])
      expect(readClaims({ sub: 'a', groups }, null)?.groups, JSON.stringify(groups)).toEqual([])
  })
})

describe('needsUserInfo', () => {
  it('is true only when the ID token has no email, or no groups when groups are wanted', () => {
    expect(needsUserInfo({ sub: 'a' }, null)).toBe(true)
    expect(needsUserInfo({ sub: 'a', email: 'a@b.test' }, null)).toBe(false)
    expect(needsUserInfo(undefined, null)).toBe(true)
    expect(needsUserInfo({ sub: 'a', email: 'a@b.test' }, 'groups')).toBe(true)
    expect(needsUserInfo({ sub: 'a', email: 'a@b.test', groups: [] }, 'groups')).toBe(false)
  })
})
