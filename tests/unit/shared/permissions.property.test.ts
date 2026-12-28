import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { can, isPrivileged, PERMISSIONS, type Permission, ROLES, type Role, rolesWith } from '~/shared/permissions'
import { assertProperty } from '../../support/shared/arbitraries'

const PROTOTYPE_POLLUTION_KEYS = [
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
] as const

const KNOWN_ROLES = new Set<string>(ROLES)

const permissionArb: fc.Arbitrary<Permission> = fc.constantFrom(...PERMISSIONS)
const roleArb: fc.Arbitrary<Role> = fc.constantFrom(...ROLES)

const unknownRoleArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...PROTOTYPE_POLLUTION_KEYS) },
  { weight: 3, arbitrary: fc.string({ maxLength: 32 }).filter((candidate) => !KNOWN_ROLES.has(candidate)) },
)

describe('permissions properties', () => {
  it('denies every permission for any string role outside ROLES, including prototype keys', async () => {
    await assertProperty(
      fc.property(unknownRoleArb, permissionArb, (unknownRole, permission) => {
        expect(can(unknownRole as Role, permission)).toBe(false)
        expect(isPrivileged(unknownRole as Role)).toBe(false)
      }),
    )
  })

  it('grants every permission to admin, none to member, and keeps rolesWith and isPrivileged consistent with can', async () => {
    await assertProperty(
      fc.property(roleArb, permissionArb, (role, permission) => {
        expect(can('member', permission)).toBe(false)
        expect(can('admin', permission)).toBe(true)

        const holders = rolesWith(permission)
        expect(holders.includes(role)).toBe(can(role, permission))

        const hasPrivilegeOverMember = PERMISSIONS.some((perm) => can(role, perm) && !can('member', perm))
        expect(isPrivileged(role)).toBe(hasPrivilegeOverMember)
      }),
    )
  })
})
