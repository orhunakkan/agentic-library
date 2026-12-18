import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Kek } from './config.ts'

export interface Sealed {
  ciphertext: Buffer
  iv: Buffer
  authTag: Buffer
  kekId: number
}

export function associatedData(userId: number | string, provider: string): Buffer {
  return Buffer.from(`api_key:v1:${userId}:${provider}`, 'utf8')
}

export function seal(plaintext: string, kek: Kek, aad: Buffer): Sealed {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', kek.key, iv, { authTagLength: 16 })
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return { ciphertext, iv, authTag: cipher.getAuthTag(), kekId: kek.id }
}

export function open(sealed: Omit<Sealed, 'kekId'>, kek: Kek, aad: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', kek.key, sealed.iv, { authTagLength: 16 })
  decipher.setAAD(aad)
  decipher.setAuthTag(sealed.authTag)
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8')
}

/** A row that keeps a sealed secret, with the columns as the tables name them. */
export interface SealedColumns {
  ciphertext: Buffer
  iv: Buffer
  auth_tag: Buffer
  kek_id: number
}

/**
 * The secret a row holds, opened with whichever of `keks` it is under. Throws when it is under neither, naming the
 * secret as `whose`.
 */
export function openRow(row: SealedColumns, keks: readonly (Kek | null)[], aad: Buffer, whose: string): string {
  const kek = keks.find((known) => known?.id === row.kek_id)
  if (!kek) throw new Error(`${whose} is under an unknown KEK (id ${row.kek_id})`)
  return open({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }, kek, aad)
}

/**
 * A KEK rotation's work on one table: re-seals each of `rows` that is under `previous` with `current`, under the same
 * associated data, and has `save` write it back. A row under any other KEK can't be opened, so it is left as it is and
 * counted as unreadable.
 */
export async function resealRows<Row extends SealedColumns>(
  rows: readonly Row[],
  { current, previous }: { current: Kek; previous: Kek | null },
  aadOf: (row: Row) => Buffer,
  save: (row: Row, sealed: Sealed) => Promise<unknown>,
): Promise<{ rotated: number; unreadable: number }> {
  let rotated = 0
  let unreadable = 0
  for (const row of rows) {
    if (!previous || row.kek_id !== previous.id) {
      unreadable++
      continue
    }
    const aad = aadOf(row)
    const secret = open({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }, previous, aad)
    await save(row, seal(secret, current, aad))
    rotated++
  }
  return { rotated, unreadable }
}
