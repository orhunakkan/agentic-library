import { describe, expect, it } from 'vitest'
import { signature } from '~/server/webhooks/sign'

/** The bytes 0 to 31, so no secret anyone uses. */
const SECRET = `whsec_${Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64')}`
const ID = '0b9f6a52-5d0e-4a53-9b0e-3f1f1d2c4e5a'
const TIMESTAMP = 1797325200

/**
 * The signatures were worked out with Python, not with Folio:
 *
 *     import base64, hashlib, hmac
 *     key = base64.b64decode(secret.removeprefix('whsec_'))
 *     signed = f'{message_id}.{timestamp}.{body}'.encode()
 *     'v1,' + base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
 */
describe('signature', () => {
  it('signs the id, the time and the body with the decoded secret, as Standard Webhooks says', () => {
    const body = '{"type":"ping","timestamp":"2026-12-15T09:00:00.000Z","data":{}}'
    expect(signature(SECRET, ID, TIMESTAMP, body)).toBe('v1,YsJmIFQU16FmaXA18xmpvxbU45dQUduzGe7rlfiwUxg=')
  })

  it('signs the body’s UTF-8 bytes', () => {
    const body = '{"type":"ping","timestamp":"2026-12-15T09:00:00.000Z","data":{"note":"café ’"}}'
    expect(signature(SECRET, ID, TIMESTAMP, body)).toBe('v1,2yBjlTQNOcteReDnuemRATs3dEKj0aAiRJKvQC7C7l4=')
  })
})
