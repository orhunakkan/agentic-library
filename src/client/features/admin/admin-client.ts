import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { type ChangeResult, post, readChange } from '~/client/lib/post'
import {
  ADMIN_PROBLEMS,
  type AdminProblem,
  type AdminRole,
  type AdminUserView,
  type InviteView,
  type MadeInvite,
  type RoleAction,
  type RowAction,
  roleOfAction,
  type UserChange,
} from '~/shared/admin/users'
import { INVITE_MAX } from '~/shared/signup/signup'
import { roleChangedText } from './role-names'

export type AdminResult<T> = ChangeResult<T, AdminProblem>

export interface ChangedUser {
  user: AdminUserView
  password: string | null
}

async function send<T>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>) => T | undefined,
): Promise<AdminResult<T>> {
  let response: Response
  try {
    response = await post(path, body)
  } catch {
    return { ok: false, problem: 'failed' }
  }
  return readChange(response, pick, ADMIN_PROBLEMS)
}

const changedOf = (body: Record<string, unknown>): ChangedUser | undefined =>
  body.user && typeof body.user === 'object'
    ? { user: body.user as AdminUserView, password: typeof body.password === 'string' ? body.password : null }
    : undefined

const userPath = (username: string) => `/account/users/${encodeURIComponent(username)}`

export function addUser(username: string, role: AdminRole): Promise<AdminResult<ChangedUser>> {
  return send('/account/users/new', { username, role }, changedOf)
}

export function changeUser(username: string, change: UserChange): Promise<AdminResult<ChangedUser>> {
  return send(userPath(username), change, changedOf)
}

export function deleteUser(username: string): Promise<AdminResult<string>> {
  return send(userPath(username), { intent: 'delete' }, (b) => (typeof b.deleted === 'string' ? b.deleted : undefined))
}

const inviteOf = (value: unknown): InviteView | undefined =>
  value && typeof value === 'object' && typeof (value as InviteView).id === 'string' ? (value as InviteView) : undefined

export function createInvite(note: string): Promise<AdminResult<MadeInvite>> {
  const trimmed = note.trim()
  return send('/account/users/invites/new', trimmed ? { note: trimmed } : {}, (b) => {
    const invite = inviteOf(b.invite)
    return invite && typeof b.link === 'string' ? { invite, link: b.link } : undefined
  })
}

export function revokeInvite(id: string): Promise<AdminResult<string>> {
  return send(`/account/users/invites/${encodeURIComponent(id)}`, { intent: 'revoke' }, (b) =>
    typeof b.revoked === 'string' ? b.revoked : undefined,
  )
}

/** What the Users page says when the server refuses a change made `on` the add form or elsewhere. */
export function problemText(problem: AdminProblem, on: 'add' | 'change'): MessageDescriptor {
  switch (problem) {
    case 'taken':
      return msg`That username is taken.`
    case 'invalid':
      return on === 'add'
        ? msg`Usernames are 3–32 characters: a–z, 0–9, _ and -, starting with a letter or digit.`
        : msg`That request wasn’t understood. Reload and try again.`
    case 'last_admin':
      return msg`Folio needs at least one admin. Make someone else an admin first.`
    case 'self':
      return msg`Change your own account on the Account page.`
    case 'not_found':
      return msg`That user no longer exists. Reload the page.`
    case 'signed_out':
      return msg`Your session has ended. Sign in again.`
    case 'failed':
      return msg`Something went wrong. Try again in a few minutes.`
    case 'quota': {
      const max = INVITE_MAX
      return msg`${plural(max, {
        one: 'There is already # open invite. Revoke it first.',
        other: 'There are already # open invites. Revoke one first.',
      })}`
    }
    case 'closed':
      return msg`Sign-up is turned off on this server, so invites can’t be made.`
  }
}

/** Each item of a row's menu, as the menu names it. */
export const ACTION_LABELS: Record<RowAction, MessageDescriptor> = {
  'reset-password': msg`Reset password`,
  'make-admin': msg`Make admin`,
  'make-auditor': msg`Make auditor`,
  'make-member': msg`Make member`,
  unlock: msg`Unlock`,
  'sign-out': msg`Sign out everywhere`,
  disable: msg`Disable`,
  enable: msg`Enable`,
  delete: msg`Delete…`,
}

export function changeFor(action: Exclude<RowAction, 'delete'>): UserChange {
  const role = roleOfAction(action)
  if (role) return { intent: 'role', role }
  return { intent: action as Exclude<RowAction, 'delete' | RoleAction> }
}

/** The Users page's line once `action` is done to `username`'s account. */
export function doneText(action: RowAction | 'add', username: string): MessageDescriptor {
  switch (action) {
    case 'add':
      return msg`${username} was added.`
    case 'reset-password':
      return msg`${username}’s password was reset.`
    case 'make-admin':
    case 'make-auditor':
    case 'make-member':
      return roleChangedText(roleOfAction(action) ?? 'member', username)
    case 'unlock':
      return msg`${username} was unlocked.`
    case 'sign-out':
      return msg`${username} was signed out everywhere.`
    case 'disable':
      return msg`${username} was disabled.`
    case 'enable':
      return msg`${username} was enabled.`
    case 'delete':
      return msg`${username} was deleted.`
  }
}
