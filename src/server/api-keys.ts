import '@tanstack/react-start/server-only'
import { getConfig, type Kek } from './config.ts'
import { type Db, getDb } from './db.ts'
import { associatedData, open, seal } from './key-crypto.ts'

/**
 * Whose key a row holds: the AI providers', the reader's own endpoint's, ElevenLabs' for read aloud, or Readwise's,
 * where highlights are sent.
 */
export type Provider = 'anthropic' | 'compatible' | 'elevenlabs' | 'openai' | 'readwise'
export const PROVIDERS: readonly Provider[] = ['anthropic', 'openai', 'compatible', 'elevenlabs', 'readwise']

export interface ApiKeyStatus {
  provider: Provider
  last4: string
  createdAt: Date
  lastUsedAt: Date | null
}

export async function getKeyStatuses(db: Db, userId: number): Promise<ApiKeyStatus[]> {
  const rows = await db<{ provider: Provider; last4: string; created_at: Date; last_used_at: Date | null }[]>`
    select provider, last4, created_at, last_used_at from api_keys where user_id = ${userId} order by provider`
  return rows.map((apiKey) => ({
    provider: apiKey.provider,
    last4: apiKey.last4,
    createdAt: apiKey.created_at,
    lastUsedAt: apiKey.last_used_at,
  }))
}

/**
 * Whether the reader can use `provider`: a key is saved for it, or for their own endpoint, the endpoint is saved, since
 * a local model needs no key.
 */
export async function canUse(db: Db, userId: number, provider: Provider): Promise<boolean> {
  const [row] =
    provider === 'compatible'
      ? await db<{ found: boolean }[]>`select exists (select 1 from ai_endpoints where user_id = ${userId}) as found`
      : await db<{ found: boolean }[]>`
          select exists (select 1 from api_keys where user_id = ${userId} and provider = ${provider}) as found`
  return row?.found === true
}

function currentKek(): Kek {
  const kek = getConfig().kek
  if (!kek) throw new Error('No KEK is configured, so API keys cannot be stored or used')
  return kek
}

export async function saveKey(db: Db, userId: number, provider: Provider, key: string, kek = currentKek()) {
  const sealed = seal(key, kek, associatedData(userId, provider))
  await db`
    insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4, last_validated_at)
    values (${userId}, ${provider}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.authTag}, ${sealed.kekId},
      ${key.slice(-4)}, now())
    on conflict (user_id, provider) do update set
      ciphertext = excluded.ciphertext, iv = excluded.iv, auth_tag = excluded.auth_tag, kek_id = excluded.kek_id,
      last4 = excluded.last4, created_at = now(), last_used_at = null, last_validated_at = now()`
}

export async function deleteKey(db: Db, userId: number, provider: Provider): Promise<boolean> {
  const result = await db`delete from api_keys where user_id = ${userId} and provider = ${provider}`
  return result.count > 0
}

interface SealedRow {
  id: string
  user_id: string
  provider: Provider
  ciphertext: Buffer
  iv: Buffer
  auth_tag: Buffer
  kek_id: number
}

function decryptRow(row: SealedRow, keks: readonly Kek[]): string {
  const kek = keks.find((k) => k.id === row.kek_id)
  if (!kek) throw new Error(`API key ${row.id} was encrypted with an unknown KEK (id ${row.kek_id})`)
  return open(
    { ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag },
    kek,
    associatedData(row.user_id, row.provider),
  )
}

export async function withApiKey<T>(
  userId: number,
  provider: Provider,
  fn: (key: string) => Promise<T>,
  db: Db = getDb(),
): Promise<T> {
  return withOptionalKey(
    userId,
    provider,
    (key) => {
      if (key === null) throw new Error(`No ${provider} API key saved for this account`)
      return fn(key)
    },
    db,
  )
}

/** Runs `fn` with the provider's key, or with null when none is saved, as a reader's own endpoint may need none. */
export async function withOptionalKey<T>(
  userId: number,
  provider: Provider,
  fn: (key: string | null) => Promise<T>,
  db: Db = getDb(),
): Promise<T> {
  const [row] = await db<SealedRow[]>`
    select id, user_id, provider, ciphertext, iv, auth_tag, kek_id
    from api_keys where user_id = ${userId} and provider = ${provider}`
  if (!row) return fn(null)
  const { kek, kekPrevious } = getConfig()
  const key = decryptRow(
    row,
    [kek, kekPrevious].filter((k) => k !== null),
  )
  const result = await fn(key)
  await db`update api_keys set last_used_at = now() where id = ${row.id}`
  return result
}

export async function rotateKeys(db: Db, current: Kek, previous: Kek | null) {
  const rows = await db<SealedRow[]>`
    select id, user_id, provider, ciphertext, iv, auth_tag, kek_id from api_keys where kek_id <> ${current.id}`
  let rotated = 0
  let unreadable = 0
  for (const row of rows) {
    if (!previous || row.kek_id !== previous.id) {
      unreadable++
      continue
    }
    const sealed = seal(decryptRow(row, [previous]), current, associatedData(row.user_id, row.provider))
    await db`
      update api_keys set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, auth_tag = ${sealed.authTag},
        kek_id = ${sealed.kekId}
      where id = ${row.id} and kek_id = ${row.kek_id}`
    rotated++
  }
  return { rotated, unreadable }
}
