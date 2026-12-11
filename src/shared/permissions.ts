/** The roles an account can have, in the order the Users page offers them. */
export const ROLES = ['admin', 'auditor', 'member'] as const
export type Role = (typeof ROLES)[number]

/**
 * What a role can allow, from looking at accounts to running Folio. `locales.preview` offers the pseudo-locale, for
 * checking that every text on a page is translated.
 */
export const PERMISSIONS = [
  'users.view',
  'users.manage',
  'invites.manage',
  'activity.view',
  'system.view',
  'locales.preview',
] as const
export type Permission = (typeof PERMISSIONS)[number]

/** What each role may do. The only place that says what a role means. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  /** Looks at accounts, activity and the system, and changes nothing. */
  auditor: ['users.view', 'activity.view', 'system.view'],
  member: [],
}

/**
 * A role's name in a sentence, as in “ada is now an admin”, for `pnpm db:users` on the command line, which is English.
 * The pages say it with `roleChangedText` in `~/client/features/admin/role-names`, which a translation can change.
 */
export const ROLE_IN_SENTENCE: Record<Role, string> = { admin: 'an admin', auditor: 'an auditor', member: 'a member' }

/** Whether an account with `role` may do what `permission` allows. A role this code doesn't know may do nothing. */
export function can(role: Role, permission: Permission): boolean {
  return (
    typeof role === 'string' && Object.hasOwn(ROLE_PERMISSIONS, role) && ROLE_PERMISSIONS[role].includes(permission)
  )
}

/** The roles that hold `permission`, for a query that looks for such accounts. */
export const rolesWith = (permission: Permission): Role[] => ROLES.filter((role) => can(role, permission))

/**
 * Whether `role` may do anything a member can't. Single sign-on never links such an account by email alone
 * (`OIDC_LINK_BY_EMAIL`): only from the account page, which asks for the password.
 */
export const isPrivileged = (role: Role): boolean =>
  PERMISSIONS.some((permission) => can(role, permission) && !can('member', permission))
