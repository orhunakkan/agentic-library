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
    expect(roleFromGroups([], ['admins'], 'member')).toBeNull()
  })

  it('makes an admin of a reader in an admin group, and a member of an admin who isn’t in one', () => {
    expect(roleFromGroups(['admins'], ['readers', 'admins'], 'member')).toBe('admin')
    expect(roleFromGroups(['admins'], ['admins'], 'auditor')).toBe('admin')
    expect(roleFromGroups(['admins'], ['readers'], 'admin')).toBe('member')
    expect(roleFromGroups(['admins'], [], 'admin')).toBe('member')
  })

  it('leaves the role of anyone else as Folio has it, so an auditor stays one (#147)', () => {
    expect(roleFromGroups(['admins'], ['readers'], 'member')).toBe('member')
    expect(roleFromGroups(['admins'], [], 'auditor')).toBe('auditor')
  })
})
