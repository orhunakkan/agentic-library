import { can, type Role } from '../../shared/permissions.ts'

/** Whether the reader may sign in: always while no allowed groups are set, else when they share one, matched exactly. */
export const inAllowedGroup = (allowedGroups: readonly string[], groups: readonly string[]): boolean =>
  allowedGroups.length === 0 || groups.some((group) => allowedGroups.includes(group))

/**
 * The role the reader's groups give them, or null while no admin groups are set and roles are Folio's own. The groups
 * say only who is an admin: a reader in one is made an admin, an admin in none a member, and anyone else keeps
 * `current`, so an auditor set on the Users page stays one.
 */
export function roleFromGroups(adminGroups: readonly string[], groups: readonly string[], current: Role): Role | null {
  if (adminGroups.length === 0) return null
  if (groups.some((group) => adminGroups.includes(group))) return 'admin'
  return can(current, 'users.manage') ? 'member' : current
}
