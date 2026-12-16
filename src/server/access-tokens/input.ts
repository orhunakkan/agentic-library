import { isInt, isObject, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { isWellFormedAccessToken, isWellFormedAppToken } from '../security.ts'

export const TOKEN_NAME_MAX = 60
export const DEFAULT_TOKEN_NAME = 'Access token'
export const MAX_TOKEN_DAYS = 30
export const USERNAME_FIELD_MAX = 64
export const PASSWORD_FIELD_MAX = 1024
export const CODE_FIELD_MAX = 64

/** What a token may do: `read` reaches the read endpoints, `write` those and the writes too. */
export type TokenScope = 'read' | 'write'

const DEFAULT_TOKEN_SCOPE: TokenScope = 'read'

/** Whether a token of scope `held` may reach an endpoint that needs `needed`: `write` covers `read`. */
export function scopeCovers(held: TokenScope, needed: TokenScope): boolean {
  return held === 'write' || needed === 'read'
}

/** What an `Authorization` header holds: a reader's access token (`bearer`), a connected app's (`app`), or neither. */
export type Authorization =
  | { kind: 'none' }
  | { kind: 'bearer' | 'app'; token: string }
  | { kind: 'invalid'; bearer: boolean }

export function parseAuthorization(value: string | null): Authorization {
  if (value === null) return { kind: 'none' }
  const match = /^bearer ([^\s,]+)$/i.exec(value)
  if (match && isWellFormedAccessToken(match[1])) return { kind: 'bearer', token: match[1] }
  if (match && isWellFormedAppToken(match[1])) return { kind: 'app', token: match[1] }
  return { kind: 'invalid', bearer: /^bearer(\s|$)/i.test(value) }
}

export interface TokenCreateInput {
  username: string
  password: string
  /** The two-step code, when one was sent. */
  code?: string
  name: string
  days: number
  scope: TokenScope
}

function tokenName(value: unknown): string | null {
  if (value === undefined) return DEFAULT_TOKEN_NAME
  if (typeof value !== 'string') return null
  const name = value.trim()
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
  if (!name || name.length > TOKEN_NAME_MAX || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return null
  return name
}

function tokenDays(value: unknown): number | null {
  if (value === undefined) return MAX_TOKEN_DAYS
  return isInt(value, 1, MAX_TOKEN_DAYS) ? value : null
}

function tokenScope(value: unknown): TokenScope | null {
  if (value === undefined) return DEFAULT_TOKEN_SCOPE
  return value === 'read' || value === 'write' ? value : null
}

/** The fields both ways of making a token share: the current password, the name, the lifetime and the scope. */
function tokenFields(value: Record<string, unknown>): Omit<TokenCreateInput, 'username' | 'code'> | null {
  const { password } = value
  if (typeof password !== 'string' || password.length > PASSWORD_FIELD_MAX) return null
  const name = tokenName(value.name)
  const days = tokenDays(value.expiresInDays)
  const scope = tokenScope(value.scope)
  if (name === null || days === null || scope === null) return null
  return { password, name, days, scope }
}

export function parseTokenCreate(value: unknown): TokenCreateInput | null {
  if (!isObject(value) || !only(value, ['username', 'password', 'code', 'name', 'expiresInDays', 'scope'])) return null
  const { username, code } = value
  if (typeof username !== 'string' || username.length > USERNAME_FIELD_MAX) return null
  if (code !== undefined && (typeof code !== 'string' || code.length > CODE_FIELD_MAX)) return null
  const fields = tokenFields(value)
  return fields && { username, ...fields, ...(code === undefined ? {} : { code }) }
}

/** A token made on the account page: the reader is signed in, so it takes the current password and no username. */
export function parseAccountTokenCreate(value: unknown): Omit<TokenCreateInput, 'username' | 'code'> | null {
  if (!isObject(value) || !only(value, ['password', 'name', 'expiresInDays', 'scope'])) return null
  return tokenFields(value)
}

export function parseTokenRevoke(value: unknown): boolean {
  return isObject(value) && only(value, ['intent']) && value.intent === 'revoke'
}

export function isTokenId(value: string): boolean {
  return isUuid(value)
}
