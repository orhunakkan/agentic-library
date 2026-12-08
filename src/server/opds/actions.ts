import '@tanstack/react-start/server-only'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp } from '../auth.ts'
import { recheckPassword } from '../current-password.ts'
import { hashToken, keyMd5, newOpdsKey, syncKeyHash } from '../security.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { createOpdsKey, MAX_OPDS_KEYS } from './keys.ts'

const MAX_CREATE_BYTES = 4 * 1024
const NAME_MAX = 60
const DEFAULT_NAME = 'E-reader'
const PASSWORD_FIELD_MAX = 1024

export type OpdsKeyProblem =
  | 'invalid'
  | 'invalid_credentials'
  | 'limited'
  | 'quota'
  | 'signed_out'
  | 'not_found'
  | 'failed'

/** A new key's body: its name (trimmed; "E-reader" when left out) and the current password. */
export function parseOpdsKeyCreate(value: unknown): { name: string; password: string } | null {
  if (!isObject(value) || !only(value, ['name', 'password'])) return null
  const { password } = value
  if (typeof password !== 'string' || password.length > PASSWORD_FIELD_MAX) return null
  if (value.name === undefined) return { name: DEFAULT_NAME, password }
  if (typeof value.name !== 'string') return null
  const name = value.name.trim()
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
  if (!name || name.length > NAME_MAX || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return null
  return { name, password }
}

/** Making a key on the account page: same-origin, with the session cookie alone, so a token can't make one. */
const keys = signedInEndpoints<OpdsKeyProblem>({ maxBytes: MAX_CREATE_BYTES })

/**
 * `POST /account/opds-keys/new`: makes an e-reader key after the current password (or, for an account with none, a
 * single sign-on confirmation), and answers it once. Only its hash is kept.
 */
export const handleOpdsKeyCreate = (request: Request) =>
  keys.post(request, { log: 'opds key create', parse: parseOpdsKeyCreate }, async ({ session, db, input }) => {
    const ip = requestIp(request)
    const check = await recheckPassword(db, session, input.password, ip, 'opds key')
    if (check === 'locked') return keys.fail(429, 'limited')
    if (check === 'wrong') return keys.fail(401, 'invalid_credentials')
    const key = newOpdsKey()
    const made = await createOpdsKey(db, {
      userId: session.userId,
      keyHash: hashToken(key),
      syncHash: syncKeyHash(keyMd5(key)),
      name: input.name,
    })
    if (made === 'quota') return keys.fail(409, 'quota', { max: MAX_OPDS_KEYS })
    await recordEvent(db, 'opds_key.created', { userId: session.userId, ip, detail: { id: made.id, name: made.name } })
    return noStoreJson(201, { key, id: made.id, name: made.name })
  })
