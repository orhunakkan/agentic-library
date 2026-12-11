/**
 * A Cloudflare Email Worker that delivers mail sent to readers' Folio addresses: Email Routing hands it each message
 * for the subdomain (a catch-all rule), and it posts the raw message to Folio's /mail/in with the shared secret. Deploy
 * it with `npx wrangler deploy scripts/mail-in/email-worker.ts --name folio-mail-in`, with FOLIO_URL as a variable and
 * MAIL_IN_SECRET as a secret (`npx wrangler secret put MAIL_IN_SECRET`). It holds no state and logs nothing of a
 * message. It passes the raw message on unchanged, saying it came this way (`x-folio-route: cloudflare`): Folio
 * then reads the sender's DMARC result from the Authentication-Results header Email Routing prepends to it. A message
 * Folio can't take for good is rejected, so the sender gets a bounce; anything else throws, so the message isn't
 * accepted and the sending server tries again later.
 */

/** The largest message Folio takes, Cloudflare Email Routing's own limit. */
export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024

/** The part of Cloudflare's ForwardableEmailMessage the worker uses. */
export interface EmailMessage {
  /** The envelope recipient: the reader's address. */
  readonly to: string
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  setReject(reason: string): void
}

export interface Env {
  /** Folio's origin, such as https://agenticlibrary.app. */
  FOLIO_URL: string
  MAIL_IN_SECRET: string
}

/** What the sender is told for each answer that means the message can never be delivered. */
const REJECTIONS: Record<number, string> = {
  404: 'No such address',
  413: 'Message too large',
  /** Reading a message gives the same answer every time, so sending it again only spends the reader's daily 100. */
  422: 'Message could not be read',
  429: 'This mailbox is full. Try again tomorrow.',
}

/**
 * 'Sender not verified' when Folio refused the message because its sender didn't pass DMARC (with
 * MAIL_IN_REQUIRE_DMARC). Any other 403, such as a proxy's or a firewall's in front of Folio, is left to retry.
 */
async function unverified(response: Response): Promise<string | null> {
  if (response.status !== 403) return null
  const body: unknown = await response.json().catch(() => null)
  return typeof body === 'object' && body !== null && 'error' in body && body.error === 'unverified'
    ? 'Sender not verified'
    : null
}

export default {
  async email(message: EmailMessage, env: Env): Promise<void> {
    if (message.rawSize > MAX_MESSAGE_BYTES) return message.setReject('Message too large')
    const response = await fetch(`${env.FOLIO_URL.replace(/\/+$/, '')}/mail/in`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.MAIL_IN_SECRET}`,
        'x-folio-to': message.to,
        /** Tells Folio the first Authentication-Results is Cloudflare's own, so it may read it. */
        'x-folio-route': 'cloudflare',
        'content-type': 'message/rfc822',
      },
      body: await new Response(message.raw).arrayBuffer(),
    })
    if (response.status === 202) return
    const rejection = REJECTIONS[response.status] ?? (await unverified(response))
    if (rejection) return message.setReject(rejection)
    throw new Error(`Folio answered ${response.status}; the message is left for the sender to retry`)
  },
}
