import '@tanstack/react-start/server-only'
import { randomBytes } from 'node:crypto'
import { recordEvent } from '../audit.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { base32Encode } from '../totp/totp.ts'

/** The address a token makes on the mail domain; only the token while email to Folio is off. */
export function mailAddressText(token: string): string {
  const domain = getConfig().mailIn?.domain
  return domain ? `${token}@${domain}` : token
}

/** The token of the reader's address, or null when they have none. */
export async function getAddress(db: Db, userId: number): Promise<string | null> {
  const [row] = await db<{ token: string }[]>`select token from mail_addresses where user_id = ${userId}`
  return row?.token ?? null
}

/**
 * Gives the reader a new address, 128 random bits, replacing any they had, which stops working at once. Returns its
 * token. The audit records that it was made, never the token.
 */
export async function makeAddress(db: Db, userId: number, ip: string | null): Promise<string> {
  const token = base32Encode(randomBytes(16)).toLowerCase()
  await db`
    insert into mail_addresses (user_id, token) values (${userId}, ${token})
    on conflict (user_id) do update set token = excluded.token, created_at = now()`
  await recordEvent(db, 'mail_address.created', { userId, ip })
  return token
}

/** Takes the reader's address away; their waiting mail stays until saved, discarded or swept. False if they had none. */
export async function removeAddress(db: Db, userId: number, ip: string | null): Promise<boolean> {
  const removed = await db`delete from mail_addresses where user_id = ${userId}`
  if (!removed.count) return false
  await recordEvent(db, 'mail_address.removed', { userId, ip })
  return true
}
