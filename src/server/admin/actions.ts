import '@tanstack/react-start/server-only'
import type { AdminUserView, InviteView, UserChange } from '~/shared/admin/users'
import { can } from '~/shared/permissions'
import type { SignupMode } from '../../shared/signup/signup.ts'
import { endedDetail, endUserAccess } from '../access-tokens/store.ts'
import { type AuditEvent, recordEvent } from '../audit.ts'
import { noStoreJson, requestIp } from '../auth.ts'
import { getConfig } from '../config.ts'
import { getDb, type Pool } from '../db.ts'
import { clearFailures } from '../login-attempts.ts'
import { removePasskeysForReset } from '../passkeys/store.ts'
import { generatePassword, hashPassword } from '../passwords.ts'
import type { SessionUser } from '../sessions.ts'
import { turnOff } from '../totp/store.ts'
import { findUserByUsername, isValidUsername, setPasswordHash, type User } from '../users.ts'
import { pauseForReset } from '../webhooks/store.ts'
import { admins, fail, requires } from './caller.ts'
import { parseNewUser, parseUserChange } from './input.ts'
import { invitesForAdmin } from './invites.ts'
import { addUser, deleteAccount, listForAdmin, setDisabledGuarded, setRole } from './store.ts'
import { toAdminUserView, toAdminUserViews } from './view.ts'

async function rowOf(admin: SessionUser, username: string, extra: { password?: string } = {}): Promise<Response> {
  const [row] = await listForAdmin(getDb(), admin.userId, username)
  return row ? noStoreJson(200, { user: toAdminUserView(row), ...extra }) : fail(404, 'not_found')
}

export interface UsersPage {
  users: AdminUserView[]
  /** The open invites, for an account that may manage them; empty for one that can't. */
  invites: InviteView[]
  signup: SignupMode
  /** What the viewer may change, so the page offers only that. The handlers check again. */
  manage: { users: boolean; invites: boolean }
}

/** What the Users page shows the viewer, or null for one who may not see the accounts. */
export async function usersPage(session: SessionUser): Promise<UsersPage | null> {
  if (!can(session.role, 'users.view')) return null
  const manage = { users: can(session.role, 'users.manage'), invites: can(session.role, 'invites.manage') }
  return {
    users: toAdminUserViews(await listForAdmin(getDb(), session.userId)),
    invites: manage.invites ? await invitesForAdmin() : [],
    signup: getConfig().signup,
    manage,
  }
}

export const handleNewUser = (request: Request) =>
  admins.post(
    request,
    { log: 'users page add', before: requires('users.manage'), parse: parseNewUser },
    async ({ session, db, input }) => {
      const password = generatePassword()
      const user = await addUser(db, input.username, await hashPassword(password), input.role)
      if (user === 'taken') return fail(409, 'taken')
      await recordEvent(db, 'user.created', {
        userId: user.id,
        ip: requestIp(request),
        detail: { via: 'users page', by: session.userId, role: user.role },
      })
      return rowOf(session, user.username, { password })
    },
  )

export const handleUserChange = (request: Request, username: string) =>
  admins.post(
    request,
    {
      log: 'users page change',
      before: (gate) =>
        requires('users.manage')(gate) ?? (isValidUsername(username) ? undefined : fail(404, 'not_found')),
      parse: parseUserChange,
    },
    async ({ session, db, input: change }) => {
      const target = await findUserByUsername(db, username)
      if (!target) return fail(404, 'not_found')
      if (target.id === session.userId) return fail(409, 'self')
      return apply(request, session, target, change)
    },
  )

function guardedRefusal(result: 'missing' | 'last_admin'): Response {
  return result === 'missing' ? fail(404, 'not_found') : fail(409, 'last_admin')
}

interface ResetPasswordContext {
  admin: SessionUser
  target: User
  ip: string | null
  changedBy: { via: string; by: number }
  audit: (event: AuditEvent, detail: object) => Promise<void>
}

/** Resets a user's password to a generated one, clears their ways in and failures, and audits the reset. */
async function resetUserPassword(
  db: Pool,
  { admin, target, ip, changedBy, audit }: ResetPasswordContext,
): Promise<Response> {
  const password = generatePassword()
  const passwordHash = await hashPassword(password)
  await db.begin(async (tx) => {
    await setPasswordHash(tx, target.id, passwordHash)
    await removePasskeysForReset(tx, target.id, { ip, detail: changedBy })
    await pauseForReset(tx, target.id, { ip, detail: changedBy })
    /** A reader who lost their phone and their recovery codes comes to an admin for this. */
    await turnOff(tx, target.id, { ip, detail: changedBy })
  })
  const ended = await endUserAccess(db, target.id, { via: 'admin', ip })
  const failuresCleared = await clearFailures(db, target.username)
  await audit('password.changed', { ...endedDetail(ended), failuresCleared })
  return rowOf(admin, target.username, { password })
}

async function apply(request: Request, admin: SessionUser, target: User, change: UserChange): Promise<Response> {
  const db = getDb()
  const ip = requestIp(request)
  const changedBy = { via: 'users page', by: admin.userId }
  const audit = (event: AuditEvent, detail: object) =>
    recordEvent(db, event, { userId: target.id, ip, detail: { ...changedBy, ...detail } })

  switch (change.intent) {
    case 'reset-password':
      return resetUserPassword(db, { admin, target, ip, changedBy, audit })
    case 'disable':
    case 'enable': {
      const disabled = change.intent === 'disable'
      const result = await setDisabledGuarded(db, target.id, disabled, { via: 'admin', ip })
      if (typeof result === 'string') return guardedRefusal(result)
      await audit(disabled ? 'user.disabled' : 'user.enabled', result)
      return rowOf(admin, target.username)
    }
    case 'unlock': {
      const failuresCleared = await clearFailures(db, target.username)
      await audit('user.unlocked', { failuresCleared })
      return rowOf(admin, target.username)
    }
    case 'sign-out': {
      await audit('sessions.revoked', endedDetail(await endUserAccess(db, target.id, { via: 'admin', ip })))
      return rowOf(admin, target.username)
    }
    case 'role': {
      const result = await setRole(db, target.id, change.role)
      if (typeof result === 'string') return guardedRefusal(result)
      if (result.from !== result.to) await audit('user.role_changed', { from: result.from, to: result.to })
      return rowOf(admin, target.username)
    }
    case 'delete': {
      const result = await deleteAccount(db, target.id, { ip, detail: changedBy })
      if (result !== 'deleted') return guardedRefusal(result)
      return noStoreJson(200, { deleted: target.username })
    }
  }
}
