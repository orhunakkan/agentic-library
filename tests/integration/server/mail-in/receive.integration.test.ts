import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, describe, expect } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  handleMailIn,
  MAX_MESSAGE_BYTES,
  MAX_NEWSLETTER_CHARACTERS,
  MAX_WAITING,
  MAX_WAITING_BYTES,
  sweepAllMailItems,
  sweepMailItems,
} from '~/server/mail-in/receive'
import { MAIL_IN_LIMIT } from '~/server/rate-limit'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { testUser } from '../../../support/server/users'

const config = getConfig()
const SECRET = 'a-mail-route-secret-of-at-least-32-characters'
const DOMAIN = 'in.folio.test'
const TOKEN = 'abcdefghijklmnopqrstuvwxyz'
const NOW = new Date('2026-12-09T12:00:00Z')

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/mail/${name}`, import.meta.url)))

function post(
  body: Uint8Array<ArrayBuffer>,
  {
    to = `${TOKEN}@${DOMAIN}`,
    secret = SECRET,
    route = 'cloudflare',
  }: { to?: string; secret?: string | null; route?: string | null } = {},
) {
  return new Request('http://localhost/mail/in', {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822',
      'x-folio-to': to,
      ...(route === null ? {} : { 'x-folio-route': route }),
      ...(secret === null ? {} : { authorization: `Bearer ${secret}` }),
    },
    body,
  })
}

async function readerWithAddress(username = 'reader', token = TOKEN): Promise<number> {
  const user = await testUser(getDb(), username, null)
  await raw`insert into mail_addresses (user_id, token) values (${user.id}, ${token})`
  return user.id
}

const items = (userId: number) =>
  raw<{ kind: string; subject: string; file_name: string | null; bytes: number; html: string | null }[]>`
    select kind, subject, file_name, bytes, html from mail_items where user_id = ${userId} order by received_at, id`

afterAll(async () => {
  config.mailIn = null
  await closeDb()
})
const AUTHSERV = 'mx.cloudflare.net'
beforeEach(() => {
  config.mailIn = { domain: DOMAIN, secret: Buffer.from(SECRET), authservId: null, requireDmarc: false }
})

/** The newsletter fixture as Cloudflare hands it on, with its DMARC result at the top. */
const withDmarc = (result: string) =>
  new Uint8Array([
    ...new TextEncoder().encode(`Authentication-Results: ${AUTHSERV}; spf=pass; dkim=pass; dmarc=${result}\r\n`),
    ...fixture('newsletter-html.eml'),
  ])

describe('handleMailIn', () => {
  it('answers 404 when email to Folio is off', async () => {
    await readerWithAddress()
    config.mailIn = null
    expect((await handleMailIn(post(fixture('newsletter-html.eml')), NOW)).status).toBe(404)
  })

  it('answers 401 without the right secret, and stores nothing', async () => {
    const userId = await readerWithAddress()
    for (const secret of [null, 'wrong', `${SECRET}x`])
      expect((await handleMailIn(post(fixture('newsletter-html.eml'), { secret }), NOW)).status).toBe(401)
    expect(await items(userId)).toEqual([])
  })

  it('answers 404 for an address no reader has, or on another domain', async () => {
    const userId = await readerWithAddress()
    const unknown = `${'z'.repeat(26)}@${DOMAIN}`
    for (const to of [unknown, `${TOKEN}@other.test`, `${TOKEN}@sub.${DOMAIN}`, 'not an address', ''])
      expect((await handleMailIn(post(fixture('newsletter-html.eml'), { to }), NOW)).status).toBe(404)
    expect(await items(userId)).toEqual([])
  })

  it('stores a newsletter for the reader, reading the address in any case, and records only counts', async () => {
    const userId = await readerWithAddress()
    const response = await handleMailIn(
      post(fixture('newsletter-html.eml'), { to: `${TOKEN.toUpperCase()}@IN.Folio.test` }),
      NOW,
    )
    expect(response.status).toBe(202)
    const [item] = await items(userId)
    expect(item).toMatchObject({ kind: 'newsletter', subject: 'Issue 42: On slow reading', file_name: null })
    expect(item?.html).toContain('On slow reading')
    expect(item?.bytes).toBe(Buffer.byteLength(item?.html ?? ''))
    const [event] = await raw<{ detail: unknown }[]>`
      select detail from audit_events where user_id = ${userId} and event = 'mail.received'`
    expect(event?.detail).toEqual({ items: 1, bytes: item?.bytes })
  })

  it('marks a message whose sender didn’t pass DMARC, or had no result, and keeps it', async () => {
    const userId = await readerWithAddress()
    const verified = () =>
      raw<{ sender_verified: boolean }[]>`select sender_verified from mail_items where user_id = ${userId}`
    expect((await handleMailIn(post(withDmarc('pass')), NOW)).status).toBe(202)
    expect(await verified()).toEqual([{ sender_verified: true }])
    for (const body of [withDmarc('fail'), fixture('newsletter-html.eml')]) {
      await raw`delete from mail_items`
      expect((await handleMailIn(post(body), NOW)).status).toBe(202)
      expect(await verified()).toEqual([{ sender_verified: false }])
    }
  })

  it('trusts Cloudflare’s result only from the Cloudflare worker, unless MAIL_IN_AUTHSERV_ID names a server', async () => {
    const userId = await readerWithAddress()
    const verified = async (route: string | null) => {
      await raw`delete from mail_items`
      expect((await handleMailIn(post(withDmarc('pass'), { route }), NOW)).status).toBe(202)
      return (await raw<{ v: boolean }[]>`select sender_verified as v from mail_items where user_id = ${userId}`)[0]?.v
    }
    expect([await verified('cloudflare'), await verified(null), await verified('pipe')]).toEqual([true, false, false])
    config.mailIn = { domain: DOMAIN, secret: Buffer.from(SECRET), authservId: 'mx.example.org', requireDmarc: false }
    expect(await verified('cloudflare')).toBe(false)
    config.mailIn = { domain: DOMAIN, secret: Buffer.from(SECRET), authservId: AUTHSERV, requireDmarc: false }
    expect(await verified(null)).toBe(true)
  })

  it('refuses a message whose sender didn’t pass DMARC with MAIL_IN_REQUIRE_DMARC, storing nothing', async () => {
    const userId = await readerWithAddress()
    config.mailIn = { domain: DOMAIN, secret: Buffer.from(SECRET), authservId: null, requireDmarc: true }
    for (const body of [withDmarc('fail'), withDmarc('none'), fixture('newsletter-html.eml')]) {
      const response = await handleMailIn(post(body), NOW)
      expect([response.status, await response.json()]).toEqual([403, { error: 'unverified' }])
    }
    expect(await items(userId)).toEqual([])
    expect((await handleMailIn(post(withDmarc('pass')), NOW)).status).toBe(202)
    expect(await items(userId)).toHaveLength(1)
  })

  it('stores each book file of a message, and no newsletter', async () => {
    const userId = await readerWithAddress()
    expect((await handleMailIn(post(fixture('epub-attachment.eml')), NOW)).status).toBe(202)
    const content = 'PK\u0003\u0004 a tiny stand-in for an EPUB'
    expect(await items(userId)).toEqual([
      { kind: 'file', subject: 'Fwd: a book', file_name: 'The Book.epub', bytes: content.length, html: null },
    ])
    const [stored] = await raw<{ file: Buffer }[]>`select file from mail_items where user_id = ${userId}`
    expect(stored?.file.toString('latin1')).toBe(content)
  })

  it('keeps a message delivered twice once', async () => {
    const userId = await readerWithAddress()
    expect((await handleMailIn(post(fixture('epub-attachment.eml')), NOW)).status).toBe(202)
    expect((await handleMailIn(post(fixture('epub-attachment.eml')), NOW)).status).toBe(202)
    const later = new Date(NOW.getTime() + 1000)
    expect((await handleMailIn(post(fixture('newsletter-html.eml')), later)).status).toBe(202)
    expect((await handleMailIn(post(fixture('newsletter-html.eml')), later)).status).toBe(202)
    expect((await items(userId)).map((item) => item.kind)).toEqual(['file', 'newsletter'])
  })

  it('answers 429 past the daily quota', async () => {
    const userId = await readerWithAddress()
    await spend(getDb(), userId, 'mail-in', MAIL_IN_LIMIT.max, NOW)
    expect((await handleMailIn(post(fixture('newsletter-html.eml')), NOW)).status).toBe(429)
    expect(await items(userId)).toEqual([])
  })

  it('answers 429 full when the reader has 25 items waiting', async () => {
    const userId = await readerWithAddress()
    for (let i = 0; i < MAX_WAITING; i++)
      await raw`
        insert into mail_items (user_id, message_id, kind, subject, html, bytes, received_at)
        values (${userId}, ${`m${i}`}, 'newsletter', 'Old', '<p>x</p>', 8, ${NOW})`
    const response = await handleMailIn(post(fixture('text-only.eml')), NOW)
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'full' })
  })

  it('answers 429 full when the new item would take the waiting bytes past 100 MiB', async () => {
    const userId = await readerWithAddress()
    const big = 20 * 1024 * 1024
    for (let i = 0; i < MAX_WAITING_BYTES / big; i++)
      await raw`
        insert into mail_items (user_id, message_id, kind, subject, file_name, file, bytes, received_at)
        values (${userId}, ${`f${i}`}, 'file', 'Big', 'big.pdf', ${Buffer.alloc(1)}, ${big}, ${NOW})`
    const response = await handleMailIn(post(fixture('epub-attachment.eml')), NOW)
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'full' })
  })

  it('answers 413 for a message over 25 MiB', async () => {
    await readerWithAddress()
    const huge = new Uint8Array(MAX_MESSAGE_BYTES + 1)
    expect((await handleMailIn(post(huge), NOW)).status).toBe(413)
  })

  it('answers 413 for a newsletter with more text than a waiting one keeps, and stores nothing', async () => {
    const userId = await readerWithAddress()
    const body = `<p>${'x'.repeat(MAX_NEWSLETTER_CHARACTERS)}</p>`
    const message = new TextEncoder().encode(
      `From: a@example.com\r\nSubject: Long\r\nContent-Type: text/html\r\n\r\n${body}\r\n`,
    )
    expect((await handleMailIn(post(message), NOW)).status).toBe(413)
    expect(await items(userId)).toEqual([])
  })

  it('answers 422 for a message with nothing to keep', async () => {
    const userId = await readerWithAddress()
    const empty = new TextEncoder().encode('From: a@example.com\r\nSubject: Nothing\r\n\r\n \r\n')
    expect((await handleMailIn(post(empty), NOW)).status).toBe(422)
    expect(await items(userId)).toEqual([])
  })

  it('sweeps the reader’s items received more than 30 days ago when mail arrives', async () => {
    const userId = await readerWithAddress()
    const other = await readerWithAddress('other', 'bcdefghijklmnopqrstuvwxyza')
    const old = new Date(NOW.getTime() - 31 * 24 * 60 * 60_000)
    for (const owner of [userId, other])
      await raw`
        insert into mail_items (user_id, message_id, kind, subject, html, bytes, received_at)
        values (${owner}, 'old', 'newsletter', 'Old', '<p>x</p>', 8, ${old})`
    expect((await handleMailIn(post(fixture('text-only.eml')), NOW)).status).toBe(202)
    expect((await items(userId)).map((item) => item.subject)).toEqual(['A note'])
    expect(await items(other)).toHaveLength(1)
    await sweepMailItems(getDb(), other, NOW)
    expect(await items(other)).toEqual([])
  })

  it('sweeps every reader’s items past 30 days, as the hourly sweeps do', async () => {
    const ada = await readerWithAddress()
    const bob = await readerWithAddress('bob', 'bcdefghijklmnopqrstuvwxyza')
    const old = new Date(Date.now() - 31 * 24 * 60 * 60_000)
    for (const [owner, at, id] of [
      [ada, old, 'old-a'],
      [bob, old, 'old-b'],
      [bob, new Date(), 'new-b'],
    ] as const)
      await raw`
        insert into mail_items (user_id, message_id, kind, subject, html, bytes, received_at)
        values (${owner}, ${id}, 'newsletter', 'X', '<p>x</p>', 8, ${at})`
    expect(await sweepAllMailItems(getDb())).toBe(2)
    expect(
      (await raw<{ message_id: string }[]>`select message_id from mail_items`).map((row) => row.message_id),
    ).toEqual(['new-b'])
  })
})
