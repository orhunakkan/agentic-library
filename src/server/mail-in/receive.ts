import '@tanstack/react-start/server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { noStoreJson } from '../auth.ts'
import { getConfig } from '../config.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { readCapped } from '../json-body.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { type IncomingMail, readMessage } from './parse.ts'

/** The largest message accepted, Cloudflare Email Routing's own limit. */
export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024
/** The most items a reader keeps waiting, and the most bytes they hold. */
export const MAX_WAITING = 25
export const MAX_WAITING_BYTES = 100 * 1024 * 1024
/** The most text a waiting newsletter keeps, as the table allows. */
export const MAX_NEWSLETTER_CHARACTERS = 2 * 1024 * 1024
/** How long waiting mail is kept before it is swept. */
export const MAIL_KEEP_MS = 30 * 24 * 60 * 60_000

const TOKEN = /^[a-z2-7]{26}$/

/** The name Cloudflare Email Routing gives itself in the Authentication-Results header it prepends. */
export const CLOUDFLARE_AUTHSERV_ID = 'mx.cloudflare.net'

/**
 * The receiving server whose Authentication-Results to trust for this delivery: the one MAIL_IN_AUTHSERV_ID names, or
 * with it unset Cloudflare's, but only for the Cloudflare worker (`x-folio-route: cloudflare`). Another route's server
 * may add no header of its own, and then a header the sender wrote saying `mx.cloudflare.net` would be the first.
 */
const trustedServer = (request: Request, configured: string | null) =>
  configured ?? (request.headers.get('x-folio-route') === 'cloudflare' ? CLOUDFLARE_AUTHSERV_ID : null)

const answer = (status: number, error?: string) => noStoreJson(status, error ? { error } : {})

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest()

/** Whether the request carries `Bearer <secret>`, compared in constant time on digests of both sides. */
function authorized(request: Request, secret: Buffer): boolean {
  const header = request.headers.get('authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  return timingSafeEqual(digest(Buffer.from(given)), digest(secret))
}

/** The address's token when the envelope recipient is on the mail domain, lower-cased; null for anything else. */
function tokenOf(recipient: string | null, domain: string): string | null {
  const address = (recipient ?? '').trim().toLowerCase()
  const at = address.lastIndexOf('@')
  const token = address.slice(0, at)
  return at > 0 && address.slice(at + 1) === domain && TOKEN.test(token) ? token : null
}

/** The oldest a waiting item may be received to be opened or fetched, before a sweep has deleted it. */
export const keptSince = (now = new Date()) => new Date(now.getTime() - MAIL_KEEP_MS)

/** Deletes the reader's waiting mail received more than 30 days before `now`. */
export async function sweepMailItems(db: Db, userId: number, now = new Date()): Promise<void> {
  await db`delete from mail_items where user_id = ${userId} and received_at < ${keptSince(now)}`
}

/** Deletes every reader's waiting mail received more than 30 days ago, with the server's other sweeps. */
export async function sweepAllMailItems(db: Db, now = new Date()): Promise<number> {
  const swept = await db`delete from mail_items where received_at < ${keptSince(now)}`
  return swept.count
}

interface NewItem {
  kind: 'newsletter' | 'file'
  html: string | null
  fileName: string | null
  file: Uint8Array | null
  bytes: number
}

function itemsOf(mail: IncomingMail): NewItem[] {
  if (mail.html !== null)
    return [{ kind: 'newsletter', html: mail.html, fileName: null, file: null, bytes: Buffer.byteLength(mail.html) }]
  return mail.files.map((file) => ({
    kind: 'file',
    html: null,
    fileName: file.name,
    file: file.bytes,
    bytes: file.bytes.length,
  }))
}

type Kept = { ok: true; items: number; bytes: number } | { ok: false }

/**
 * Keeps the message's items for the reader, with their row locked so parallel deliveries queue: sweeps what is past
 * 30 days, then refuses when the new items would take them past the waiting caps. Items a message delivered before
 * already left are skipped, so a second delivery is kept once and never refused for the room it already has.
 */
function keep(pool: Pool, userId: number, mail: IncomingMail, now: Date): Promise<Kept> {
  return pool.begin(async (tx): Promise<Kept> => {
    await tx`select id from users where id = ${userId} for update`
    await sweepMailItems(tx, userId, now)
    const existing = await tx<{ file_name: string | null }[]>`
      select file_name from mail_items where user_id = ${userId} and message_id = ${mail.messageId}`
    const kept = new Set(existing.map((row) => row.file_name ?? ''))
    const fresh = itemsOf(mail).filter((item) => !kept.has(item.fileName ?? ''))
    if (!fresh.length) return { ok: true, items: 0, bytes: 0 }
    const [waiting] = await tx<{ count: number; bytes: number }[]>`
      select count(*)::int as count, coalesce(sum(bytes), 0)::int as bytes from mail_items where user_id = ${userId}`
    const bytes = fresh.reduce((sum, item) => sum + item.bytes, 0)
    if ((waiting?.count ?? 0) + fresh.length > MAX_WAITING || (waiting?.bytes ?? 0) + bytes > MAX_WAITING_BYTES)
      return { ok: false }
    for (const item of fresh)
      await tx`
        insert into mail_items (user_id, message_id, kind, subject, sender_name, sender_address, sender_verified, html,
          file_name, file, bytes, received_at)
        values (${userId}, ${mail.messageId}, ${item.kind}, ${mail.subject}, ${mail.sender.name},
          ${mail.sender.address}, ${mail.senderVerified}, ${item.html}, ${item.fileName}, ${item.file}, ${item.bytes},
          ${now})
        on conflict do nothing`
    return { ok: true, items: fresh.length, bytes }
  })
}

/**
 * Takes a message from the mail route (the Cloudflare Email Worker, or a mail server's pipe) for the reader whose
 * address is its envelope recipient, `x-folio-to`. The route authenticates with the secret as a bearer token. A message
 * whose sender didn't pass DMARC is kept, marked, or with MAIL_IN_REQUIRE_DMARC refused with 403. Answers name nothing
 * about the reader, and the audit keeps only how many items and bytes were kept.
 */
export async function handleMailIn(request: Request, now = new Date()): Promise<Response> {
  const mailIn = getConfig().mailIn
  if (!mailIn) return answer(404, 'not_found')
  if (!authorized(request, mailIn.secret)) return answer(401, 'unauthorized')
  const token = tokenOf(request.headers.get('x-folio-to'), mailIn.domain)
  if (!token) return answer(404, 'not_found')
  const db = getDb()
  try {
    const [address] = await db<{ user_id: number }[]>`select user_id from mail_addresses where token = ${token}`
    if (!address) return answer(404, 'not_found')
    const userId = address.user_id
    const raw = await readCapped(request, MAX_MESSAGE_BYTES)
    if (!raw) return answer(413, 'too_large')
    const taken = await take(db, userId, 'mail-in', { now })
    if (!taken.ok) return answer(429, 'limited')
    const mail = await readMessage(raw, trustedServer(request, mailIn.authservId))
    if (!mail) {
      await taken.settle({ items: 0, bytes: 0 })
      return answer(422, 'unreadable')
    }
    if (mailIn.requireDmarc && !mail.senderVerified) {
      await taken.settle({ items: 0, bytes: 0 })
      return answer(403, 'unverified')
    }
    if (mail.html && mail.html.length > MAX_NEWSLETTER_CHARACTERS) {
      await taken.settle({ items: 0, bytes: 0 })
      return answer(413, 'too_large')
    }
    const kept = await keep(db, userId, mail, now)
    await taken.settle(kept.ok ? { items: kept.items, bytes: kept.bytes } : { items: 0, bytes: 0 })
    return kept.ok ? answer(202) : answer(429, 'full')
  } catch (error) {
    logError('mail in', error)
    return answer(500, 'failed')
  }
}
