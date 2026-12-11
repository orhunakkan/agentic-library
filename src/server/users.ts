import '@tanstack/react-start/server-only'
import { type EmailStatus, emailStatus } from '../shared/admin/users.ts'
import { type AiChoice, resolveAiChoice } from '../shared/lib/ai-models.ts'
import { resolveSpeechModel, type SpeechModelId } from '../shared/lib/speech-models.ts'
import type { Role } from '../shared/permissions.ts'
import { USERNAME_PATTERN } from '../shared/signup/signup.ts'
import type { Db } from './db.ts'
import { SESSION_IDLE } from './sessions.ts'

export { ROLES, type Role } from '../shared/permissions.ts'

export interface User {
  id: number
  username: string
  /** Null for an account that signs in only by single sign-on or a passkey. */
  passwordHash: string | null
  role: Role
  createdAt: Date
  passwordChangedAt: Date
  disabledAt: Date | null
  aiModel: AiChoice
  email: string | null
  emailVerifiedAt: Date | null
  emailBouncedAt: Date | null
}

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase()
}

export function isValidUsername(username: string): boolean {
  return USERNAME_PATTERN.test(username)
}

interface UserRow {
  id: string
  username: string
  password_hash: string | null
  role: Role
  created_at: Date
  password_changed_at: Date
  disabled_at: Date | null
  ai_model: string | null
  email: string | null
  email_verified_at: Date | null
  email_bounced_at: Date | null
}

const toUser = (user: UserRow): User => ({
  id: Number(user.id),
  username: user.username,
  passwordHash: user.password_hash,
  role: user.role,
  createdAt: user.created_at,
  passwordChangedAt: user.password_changed_at,
  disabledAt: user.disabled_at,
  aiModel: resolveAiChoice(user.ai_model),
  email: user.email,
  emailVerifiedAt: user.email_verified_at,
  emailBouncedAt: user.email_bounced_at,
})

export async function findUserByUsername(db: Db, username: string): Promise<User | null> {
  const [row] = await db<UserRow[]>`select * from users where username = ${normalizeUsername(username)}`
  return row ? toUser(row) : null
}

export async function findUserById(db: Db, id: number): Promise<User | null> {
  const [row] = await db<UserRow[]>`select * from users where id = ${id}`
  return row ? toUser(row) : null
}

export async function createUser(db: Db, username: string, passwordHash: string | null, role: Role): Promise<User> {
  const [row] = await db<UserRow[]>`
    insert into users (username, password_hash, role)
    values (${normalizeUsername(username)}, ${passwordHash}, ${role})
    returning *`
  if (!row) throw new Error('insert returned no row')
  return toUser(row)
}

export async function setPasswordHash(db: Db, userId: number, passwordHash: string, changed = true): Promise<void> {
  await db`
    update users set password_hash = ${passwordHash},
      password_changed_at = case when ${changed}::boolean then now() else password_changed_at end
    where id = ${userId}`
}

export async function setDisabled(db: Db, userId: number, disabled: boolean): Promise<void> {
  await db`
    update users set disabled_at = case when ${disabled}::boolean then coalesce(disabled_at, now()) else null end
    where id = ${userId}`
}

export async function getAiModel(db: Db, userId: number): Promise<AiChoice> {
  const [row] = await db<{ ai_model: string | null }[]>`select ai_model from users where id = ${userId}`
  return resolveAiChoice(row?.ai_model)
}

export async function setAiModel(db: Db, userId: number, model: AiChoice): Promise<AiChoice> {
  const [row] = await db<{ previous: string | null }[]>`
    update users u set ai_model = ${model}
    from (select ai_model as previous from users where id = ${userId} for update) old
    where u.id = ${userId}
    returning old.previous`
  return resolveAiChoice(row?.previous)
}

/** The language the reader chose for Folio's pages, or null to follow the browser's. */
export async function getUserLocale(db: Db, userId: number): Promise<string | null> {
  const [row] = await db<{ locale: string | null }[]>`select locale from users where id = ${userId}`
  return row?.locale ?? null
}

export async function setUserLocale(db: Db, userId: number, locale: string | null): Promise<void> {
  await db`update users set locale = ${locale} where id = ${userId}`
}

export async function getSpeechModel(db: Db, userId: number): Promise<SpeechModelId> {
  const [row] = await db<{ speech_model: string | null }[]>`select speech_model from users where id = ${userId}`
  return resolveSpeechModel(row?.speech_model)
}

export async function setSpeechModel(db: Db, userId: number, model: SpeechModelId): Promise<SpeechModelId> {
  const [row] = await db<{ previous: string | null }[]>`
    update users u set speech_model = ${model}
    from (select speech_model as previous from users where id = ${userId} for update) old
    where u.id = ${userId}
    returning old.previous`
  return resolveSpeechModel(row?.previous)
}

export interface UserSummary {
  username: string
  role: Role
  createdAt: Date
  disabledAt: Date | null
  activeSessions: number
  hasApiKey: boolean
  email: EmailStatus
}

export async function listUsers(db: Db): Promise<UserSummary[]> {
  const rows = await db<
    {
      username: string
      role: Role
      created_at: Date
      disabled_at: Date | null
      active_sessions: string
      has_api_key: boolean
      has_email: boolean
      email_bounced: boolean
    }[]
  >`
    select u.username, u.role, u.created_at, u.disabled_at,
      (select count(*) from sessions s where s.user_id = u.id and s.expires_at > now()
        and s.last_seen_at > now() - ${SESSION_IDLE}::interval) as active_sessions,
      exists (select 1 from api_keys k where k.user_id = u.id) as has_api_key,
      u.email is not null as has_email, u.email_bounced_at is not null as email_bounced
    from users u
    order by u.username`
  return rows.map((user) => ({
    username: user.username,
    role: user.role,
    createdAt: user.created_at,
    disabledAt: user.disabled_at,
    activeSessions: Number(user.active_sessions),
    hasApiKey: user.has_api_key,
    email: emailStatus(user.has_email, user.email_bounced),
  }))
}
