import '@tanstack/react-start/server-only'
import type { ApiToken } from '../../shared/api/v1.ts'
import type { AccessTokenRow } from './store.ts'

/** A token as the account page and `GET /api/tokens` show it: the public API's token schema. */
export type AccessTokenView = ApiToken

export function toAccessTokenView(row: AccessTokenRow, currentId: string | null = null): AccessTokenView {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    scope: row.scope,
    current: row.id === currentId,
  }
}
