import '@tanstack/react-start/server-only'
import postgres, { type ISql, type Sql } from 'postgres'
import { isObject } from '../shared/lib/json-shape.ts'
import { getConfig } from './config.ts'

export type Db = ISql

export type Pool = Sql

/**
 * Where a page of a keyset-ordered list ended: the last row's time and id. The time keeps Postgres's microseconds, so
 * the next page starts exactly after that row, never repeating one that shares its millisecond.
 */
export interface PageCursor {
  at: string
  id: string
}

class DatabaseNotConfiguredError extends Error {
  name = 'DatabaseNotConfiguredError'
  constructor() {
    super('The database is not configured (DATABASE_URL is not set)')
  }
}

/**
 * This process's pool of connections. Two processes: each has its own pool, so Postgres sees up to twice the
 * connections.
 */
let client: Sql | undefined

export function isDatabaseConfigured(): boolean {
  return getConfig().databaseUrl !== null
}

export function getDb(): Sql {
  if (client) return client
  const url = getConfig().databaseUrl
  if (!url) throw new DatabaseNotConfiguredError()
  client = postgres(url, {
    max: 5,
    idle_timeout: 30,
    connect_timeout: 5,
    onnotice: () => {},
    connection: { application_name: 'agentic-library', statement_timeout: 5000 },
  })
  return client
}

/** Whether `error` is Postgres refusing a write because it would break the unique `constraint` (code 23505). */
export const isUniqueViolation = (error: unknown, constraint: string) =>
  isObject(error) && error.code === '23505' && error.constraint_name === constraint

export async function closeDb(): Promise<void> {
  const current = client
  client = undefined
  await current?.end({ timeout: 5 })
}
