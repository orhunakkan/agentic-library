import { afterAll, beforeEach, describe, expect } from 'vitest'
import { articlesState, handleArticlesForm } from '~/server/articles/actions'
import { type Config, getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { getAddress, mailAddressText, makeAddress, removeAddress } from '~/server/mail-in/address'
import { handleMailIn } from '~/server/mail-in/receive'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { origin } from '../../../support/server/api'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const config = getConfig() as { -readonly [K in keyof Config]: Config[K] }
const SECRET = 'a-mail-route-secret-of-at-least-32-characters'
const DOMAIN = 'in.folio.test'
const cookieName = config.cookieSecure ? '__Host-session' : 'session'
let users = 0

async function signedIn() {
  const user = await testUser(getDb(), `reader-${++users}`, null)
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { userId: user.id, cookie: `${cookieName}=${token}` }
}

const form = (cookie: string | null, fields: Record<string, string>) =>
  handleArticlesForm(
    new Request(`${origin}/account/articles`, {
      method: 'POST',
      headers: { origin, ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(fields),
    }),
  )
const where = (response: Response) => [response.status, response.headers.get('location')]

const deliver = (to: string) =>
  handleMailIn(
    new Request('http://localhost/mail/in', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'x-folio-to': to, 'content-type': 'message/rfc822' },
      body: 'From: a@example.com\r\nSubject: Hello\r\nMessage-ID: <hello@example.com>\r\n\r\nHello there.\r\n',
    }),
  )

const events = (userId: number) =>
  raw<{ event: string; detail: unknown }[]>`
    select event, detail from audit_events where user_id = ${userId} and event like 'mail_address.%' order by id`

afterAll(async () => {
  config.mailIn = null
  await closeDb()
})
beforeEach(() => {
  config.mailIn = { domain: DOMAIN, secret: Buffer.from(SECRET) }
})

describe('the reader’s Folio email address', () => {
  it('is made with 26 characters of base32, and read back', async () => {
    const { userId } = await signedIn()
    expect(await getAddress(getDb(), userId)).toBeNull()
    const token = await makeAddress(getDb(), userId, null)
    expect(token).toMatch(/^[a-z2-7]{26}$/)
    expect(await getAddress(getDb(), userId)).toBe(token)
    expect(mailAddressText(token)).toBe(`${token}@${DOMAIN}`)
    expect((await deliver(`${token}@${DOMAIN}`)).status).toBe(202)
  })

  it('is replaced by a new one, and the old one stops working at once', async () => {
    const { userId } = await signedIn()
    const old = await makeAddress(getDb(), userId, null)
    const fresh = await makeAddress(getDb(), userId, null)
    expect(fresh).not.toBe(old)
    expect((await deliver(`${old}@${DOMAIN}`)).status).toBe(404)
    expect((await deliver(`${fresh}@${DOMAIN}`)).status).toBe(202)
  })

  it('is removed, leaving the waiting mail until it is saved, discarded or swept', async () => {
    const { userId } = await signedIn()
    const token = await makeAddress(getDb(), userId, null)
    expect((await deliver(`${token}@${DOMAIN}`)).status).toBe(202)
    expect(await removeAddress(getDb(), userId, null)).toBe(true)
    expect(await removeAddress(getDb(), userId, null)).toBe(false)
    expect(await getAddress(getDb(), userId)).toBeNull()
    expect((await deliver(`${token}@${DOMAIN}`)).status).toBe(404)
    const [{ count }] = await raw<[{ count: number }]>`
      select count(*)::int as count from mail_items where user_id = ${userId}`
    expect(count).toBe(1)
  })

  it('records making and removing it without the token', async () => {
    const { userId } = await signedIn()
    const token = await makeAddress(getDb(), userId, '203.0.113.5')
    await removeAddress(getDb(), userId, null)
    expect(await events(userId)).toEqual([
      { event: 'mail_address.created', detail: {} },
      { event: 'mail_address.removed', detail: {} },
    ])
    expect(JSON.stringify(await events(userId))).not.toContain(token)
  })

  it('shows on the Articles page’s state, and the state says when email to Folio is off', async () => {
    const { userId, cookie } = await signedIn()
    const get = () => articlesState(new Request(`${origin}/account/articles`, { headers: { cookie } }))
    expect(await get()).toMatchObject({ mail: { address: null } })
    const token = await makeAddress(getDb(), userId, null)
    expect(await get()).toMatchObject({ mail: { address: `${token}@${DOMAIN}` } })
    config.mailIn = null
    expect(await get()).toMatchObject({ mail: null })
  })
})

describe('POST /account/articles (email address)', () => {
  it('gets an address, replaces it and turns it off, each landing on its notice', async () => {
    const { userId, cookie } = await signedIn()
    expect(where(await form(cookie, { intent: 'mail-on' }))).toEqual([303, '/account/articles?status=mail-on'])
    const first = await getAddress(getDb(), userId)
    expect(first).not.toBeNull()
    expect(where(await form(cookie, { intent: 'mail-new' }))).toEqual([303, '/account/articles?status=mail-new'])
    const second = await getAddress(getDb(), userId)
    expect(second).not.toBe(first)
    expect(where(await form(cookie, { intent: 'mail-off' }))).toEqual([303, '/account/articles?status=mail-off'])
    expect(await getAddress(getDb(), userId)).toBeNull()
  })

  it('changes only the signed-in reader’s address, never another reader’s', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const bobs = await makeAddress(getDb(), bob.userId, null)
    await form(ada.cookie, { intent: 'mail-new' })
    await form(ada.cookie, { intent: 'mail-off' })
    expect(await getAddress(getDb(), bob.userId)).toBe(bobs)
  })

  it('sends a signed-out reader to sign in, changing nothing', async () => {
    const response = await form(null, { intent: 'mail-on' })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toMatch(/^\/login/)
    const [{ count }] = await raw<[{ count: number }]>`select count(*)::int as count from mail_addresses`
    expect(count).toBe(0)
  })

  it('answers invalid when email to Folio is off', async () => {
    const { userId, cookie } = await signedIn()
    config.mailIn = null
    for (const intent of ['mail-on', 'mail-new', 'mail-off'])
      expect(where(await form(cookie, { intent }))).toEqual([303, '/account/articles?error=invalid'])
    expect(await getAddress(getDb(), userId)).toBeNull()
  })
})
