import { describe, expect, it } from 'vitest'
import { inAllowedGroup, roleFromGroups } from '~/server/oidc/groups'

describe('inAllowedGroup', () => {
  it('lets everyone in while no allowed groups are set', () => {
    expect(inAllowedGroup([], [])).toBe(true)
  })

  it('lets in only a reader who shares a group with the allowed ones, matched exactly', () => {
    expect(inAllowedGroup(['readers', 'staff'], ['staff'])).toBe(true)
    expect(inAllowedGroup(['readers'], ['Readers', '/readers'])).toBe(false)
    expect(inAllowedGroup(['readers'], [])).toBe(false)
  })
})

describe('roleFromGroups', () => {
  it('leaves roles alone while no admin groups are set', () => {
    expect(roleFromGroups([], ['admins'])).toBeNull()
  })

  it('makes an admin of a reader in an admin group, and a member of anyone else', () => {
    expect(roleFromGroups(['admins'], ['readers', 'admins'])).toBe('admin')
    expect(roleFromGroups(['admins'], ['readers'])).toBe('member')
    expect(roleFromGroups(['admins'], [])).toBe('member')
  })
})
