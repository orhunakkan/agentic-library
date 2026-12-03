import type { Role } from '../users.ts'

/** Whether the reader may sign in: always while no allowed groups are set, else when they share one, matched exactly. */
export const inAllowedGroup = (allowedGroups: readonly string[], groups: readonly string[]): boolean =>
  allowedGroups.length === 0 || groups.some((group) => allowedGroups.includes(group))

/** The role the reader's groups give them, or null while no admin groups are set and roles are Folio's own. */
export function roleFromGroups(adminGroups: readonly string[], groups: readonly string[]): Role | null {
  if (adminGroups.length === 0) return null
  return groups.some((group) => adminGroups.includes(group)) ? 'admin' : 'member'
}
