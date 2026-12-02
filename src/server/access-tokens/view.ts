import '@tanstack/react-start/server-only'
import type { TokenScope } from './input.ts'
import type { AccessTokenRow } from './store.ts'

export interface AccessTokenView {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  scope: TokenScope
  current: boolean
}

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
