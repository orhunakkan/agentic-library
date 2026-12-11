import { describe, expect, it } from 'vitest'
import {
  can,
  isPrivileged,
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

  it('lets an auditor look at accounts, activity and the system, and change nothing', () => {
    expect(ROLE_PERMISSIONS.auditor).toEqual(['users.view', 'activity.view', 'system.view'])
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
  it.each([
    ['users.view', true, true, false],
    ['users.manage', true, false, false],
    ['invites.manage', true, false, false],
    ['activity.view', true, true, false],
    ['system.view', true, true, false],
    ['locales.preview', true, false, false],
  ] as const)('answers %s: admin %s, auditor %s, member %s', (permission, admin, auditor, member) => {
    expect([can('admin', permission), can('auditor', permission), can('member', permission)]).toEqual([
      admin,
      auditor,
      member,
    ])
  })

  it('covers every permission in the table above', () => {
    expect(PERMISSIONS).toEqual([
      'users.view',
      'users.manage',
      'invites.manage',
      'activity.view',
      'system.view',
      'locales.preview',
    ])
  })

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
    expect(rolesWith('users.view')).toEqual(['admin', 'auditor'])
  })
})

describe('isPrivileged', () => {
  it('holds for every role that may do more than a member, and no other', () => {
    expect(ROLES.filter(isPrivileged)).toEqual(['admin', 'auditor'])
  })
})
