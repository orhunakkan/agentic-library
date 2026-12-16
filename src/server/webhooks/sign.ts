import '@tanstack/react-start/server-only'
import { createHmac } from 'node:crypto'

/** What a signing secret starts with, as Standard Webhooks writes one; the rest is the key in base64. */
export const SECRET_PREFIX = 'whsec_'

/**
 * The `webhook-signature` header for a message, as Standard Webhooks (standardwebhooks.com) specifies: `v1,` and the
 * base64 HMAC-SHA256 of `id.timestamp.body` under the secret's decoded bytes. `timestamp` is the `webhook-timestamp`
 * header's, in seconds.
 */
export function signature(secret: string, messageId: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64')
  return `v1,${createHmac('sha256', key).update(`${messageId}.${timestamp}.${body}`).digest('base64')}`
}
