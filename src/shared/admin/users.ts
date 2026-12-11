import { compareCodeUnits } from '../lib/natural-order.ts'
import { ROLES, type Role } from '../permissions.ts'

export type AdminRole = Role

export type EmailStatus = 'confirmed' | 'bounced' | 'none'

export function emailStatus(hasEmail: boolean, bounced: boolean): EmailStatus {
  if (!hasEmail) return 'none'
  return bounced ? 'bounced' : 'confirmed'
}

export interface AdminUserView {
  username: string
  role: AdminRole
  status: 'active' | 'disabled' | 'locked'
  lockedUntil: string | null
  createdAt: string
  lastActiveAt: string | null
  sessions: number
  hasKey: boolean
  email: EmailStatus
  you: boolean
}

export const ADMIN_PROBLEMS = [
  'taken',
  'invalid',
  'last_admin',
  'self',
  'not_found',
  'signed_out',
  'failed',
  'quota',
  'closed',
] as const
export type AdminProblem = (typeof ADMIN_PROBLEMS)[number]

export const ADMIN_INTENTS = ['reset-password', 'disable', 'enable', 'unlock', 'sign-out', 'role', 'delete'] as const
export type AdminIntent = (typeof ADMIN_INTENTS)[number]

export type UserChange = { intent: Exclude<AdminIntent, 'role'> } | { intent: 'role'; role: AdminRole }

export interface NewUser {
  username: string
  role: AdminRole
}

/** Gives an account a role: one for each role, offered for every role but the account's own. */
export type RoleAction = `make-${Role}`

export type RowAction = 'reset-password' | RoleAction | 'unlock' | 'sign-out' | 'disable' | 'enable' | 'delete'

/** The role a row action gives, or null for an action that isn't a role change. */
export const roleOfAction = (action: RowAction): Role | null => ROLES.find((role) => `make-${role}` === action) ?? null

export function rowActions(view: AdminUserView): RowAction[] {
  if (view.you) return []
  const roleActions = ROLES.filter((role) => role !== view.role).map((role): RoleAction => `make-${role}`)
  const actions: RowAction[] = ['reset-password', ...roleActions]
  if (view.lockedUntil !== null) actions.push('unlock')
  if (view.sessions > 0) actions.push('sign-out')
  actions.push(view.status === 'disabled' ? 'enable' : 'disable', 'delete')
  return actions
}

export function sortUsers(users: readonly AdminUserView[]): AdminUserView[] {
  return [...users].sort((a, b) => compareCodeUnits(a.username, b.username))
}

export interface InviteView {
  id: string
  note: string | null
  by: string | null
  createdAt: string
  expiresAt: string
}

export interface MadeInvite {
  invite: InviteView
  link: string
}
