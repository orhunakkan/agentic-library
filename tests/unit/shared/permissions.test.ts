import { describe, expect, it } from 'vitest'
import {
  can,
  PERMISSIONS,
  type Permission,
  ROLE_IN_SENTENCE,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
  ROLES,
  type Role,
  rolesWith,
} from '~/shared/permissions'

describe('ROLE_PERMISSIONS', () => {
  it('gives an admin every permission and a member none', () => {
    expect(ROLE_PERMISSIONS.admin).toEqual(PERMISSIONS)
    expect(ROLE_PERMISSIONS.member).toEqual([])
  })

  it('says what every role may do, naming each permission once', () => {
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([...ROLES].sort())
    for (const role of ROLES) expect(new Set(ROLE_PERMISSIONS[role]).size).toBe(ROLE_PERMISSIONS[role].length)
  })
})

describe('ROLE_NAMES and ROLE_IN_SENTENCE', () => {
  it('name every role, with its article in a sentence', () => {
    for (const role of ROLES) {
      expect(ROLE_NAMES[role]).toBeTruthy()
      expect(ROLE_IN_SENTENCE[role]).toMatch(new RegExp(`^an? ${ROLE_NAMES[role].toLowerCase()}$`))
    }
  })
})

describe('can', () => {
  it.each(PERMISSIONS.map((permission) => [permission] as const))(
    'lets an admin, and not a member, %s',
    (permission) => {
      expect(can('admin', permission)).toBe(true)
      expect(can('member', permission)).toBe(false)
    },
  )

  it('refuses a permission no role knows', () => {
    expect(can('admin', 'books.burn' as Permission)).toBe(false)
  })

  it('refuses everything to a role it doesn’t know, or none at all', () => {
    expect(can('owner' as Role, 'users.view')).toBe(false)
    expect(can('toString' as Role, 'users.view')).toBe(false)
    expect(can(undefined as unknown as Role, 'users.view')).toBe(false)
  })
})

describe('rolesWith', () => {
  it('names the roles that hold a permission, in the order of ROLES', () => {
    expect(rolesWith('users.manage')).toEqual(['admin'])
  })
})
