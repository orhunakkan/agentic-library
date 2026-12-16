import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { hashPassword } from '~/server/passwords'
import { USERNAME_LIMIT, WEBHOOK_TEST_LIMIT } from '~/server/rate-limit'
import { hashToken } from '~/server/security'
import { markReauthenticated } from '~/server/sessions'
import { handleWebhooks, type WebhookShown, webhooksPage } from '~/server/webhooks/actions'
import { listWebhooks } from '~/server/webhooks/store'
import { MAX_WEBHOOKS } from '~/shared/webhooks/contract'
import { it, raw } from '../../../support/server/db-test'
import { fillPace } from '../../../support/server/pace'
import { sessionCookie, testUser } from '../../../support/server/users'

const PASSWORD = 'a long enough passphrase for tests'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }
const URL_TYPED = 'https://hooks.example.com/catch/?token=1'
const PAGE = '/account/webhooks'
const config = getConfig()
const origin = config.appOrigin

let status = 204
let received = 0
let receiver: Server
let base = ''
beforeAll(async () => {
  receiver = createServer((_req, res) => {
    received++
    res.writeHead(status).end()
  })
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`
})
afterAll(async () => {
  await new Promise<void>((resolve) => receiver.close(() => resolve()))
  await closeDb()
})

let userId: number
let cookie: string
beforeEach(async () => {
  status = 204
  received = 0
  userId = (await testUser(getDb(), 'ada', await hashPassword(PASSWORD, CHEAP))).id
  cookie = await sessionCookie(getDb(), userId)
})
afterEach(() => {
  config.webhookPrivate = false
})

type Fields = [string, string][]
const post = (fields: Fields, { from = origin, as = cookie }: { from?: string; as?: string } = {}) =>
  handleWebhooks(
    new Request(`${origin}${PAGE}`, {
      method: 'POST',
      headers: { origin: from, cookie: as, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    }),
  )

const adding = ({ url = URL_TYPED, events = ['highlight.created'], current = PASSWORD } = {}): Fields => [
  ['intent', 'add'],
  ['url', url],
  ...events.map((event): [string, string] => ['event', event]),
  ['current', current],
]

/** Where an answer sends the browser, or null when it shows the page itself. */
const sentTo = (answer: Response | WebhookShown) =>
  answer instanceof Response ? [answer.status, answer.headers.get('location')] : null

async function added(fields = adding()) {
  const answer = await post(fields)
  if (answer instanceof Response || answer.kind !== 'secret') throw new Error('expected a secret')
  const webhook = (await listWebhooks(getDb(), userId)).at(-1)
  if (!webhook) throw new Error('nothing was added')
  return { id: webhook.id, secret: answer.secret }
}

const events = () =>
  raw<{ event: string; detail: unknown }[]>`
    select event, detail from audit_events where event like 'webhook.%' order by id`

describe('adding a webhook', () => {
  it('takes the password, shows the secret in its own answer, and records the host but not the address', async () => {
    const answer = await post(adding({ events: ['article.saved', 'highlight.created'] }))
    expect(answer).toEqual({ kind: 'secret', secret: expect.stringMatching(/^whsec_/), renewed: false })
    const [webhook] = await listWebhooks(getDb(), userId)
    expect(webhook).toMatchObject({ url: URL_TYPED, events: ['highlight.created', 'article.saved'] })
    expect([...(await events())]).toEqual([
      { event: 'webhook.added', detail: { id: webhook?.id, host: 'hooks.example.com' } },
    ])
  })

  it('keeps what was typed when it refuses, and adds nothing', async () => {
    const refusals: [Parameters<typeof adding>[0], string][] = [
      [{ current: 'wrong' }, 'current'],
      [{ url: 'not an address' }, 'url'],
      [{ url: 'http://hooks.example.com/' }, 'scheme'],
      [{ url: 'https://192.168.1.4/' }, 'address'],
      [{ url: 'https://agenticlibrary.app/api/v1/books' }, 'own-host'],
      [{ events: [] }, 'events'],
      [{ events: ['ping'] }, 'events'],
    ]
    for (const [fields, problem] of refusals) {
      const form = { url: URL_TYPED, events: ['highlight.created'], ...fields }
      expect(await post(adding(fields)), problem).toEqual({
        kind: 'refused',
        problem,
        url: form.url,
        events: form.events.filter((event) => event !== 'ping'),
      })
    }
    expect(await listWebhooks(getDb(), userId)).toEqual([])
    expect(await events()).toHaveLength(0)
  })

  it('takes a private address when the server allows them, but not Folio’s own', async () => {
    config.webhookPrivate = true
    await added(adding({ url: 'http://192.168.1.4:8123/api/webhook/x' }))
    expect(await post(adding({ url: `${origin}/api/x` }))).toMatchObject({ problem: 'own-host' })
  })

  it('refuses a sixth, without asking for the password', async () => {
    for (let i = 0; i < MAX_WEBHOOKS; i++) await added()
    expect(await post(adding({ current: 'wrong' }))).toMatchObject({ kind: 'refused', problem: 'limit' })
    expect(await listWebhooks(getDb(), userId)).toHaveLength(MAX_WEBHOOKS)
    const failures = await raw`select 1 from login_attempts where not succeeded`
    expect(failures).toHaveLength(0)
  })

  it('counts wrong passwords towards the sign-in lock', async () => {
    for (let i = 0; i < USERNAME_LIMIT.max; i++) await post(adding({ current: 'wrong' }))
    expect(await post(adding())).toMatchObject({ kind: 'refused', problem: 'locked' })
    expect(
      await raw`select 1 from audit_events where event = 'login.locked' and detail ->> 'via' = 'webhook'`,
    ).toHaveLength(1)
  })

  it('takes a single sign-on confirmation, once, from an account with no password', async () => {
    const sso = await testUser(getDb(), 'sso', null)
    const as = await sessionCookie(getDb(), sso.id)
    expect(await post(adding({ current: '' }), { as })).toMatchObject({ problem: 'current' })
    await markReauthenticated(getDb(), hashToken(as.split('=')[1] ?? ''))
    expect(await post(adding({ current: '' }), { as })).toMatchObject({ kind: 'secret' })
    expect(await post(adding({ current: '' }), { as })).toMatchObject({ problem: 'current' })
  })

  it('is refused from another site, and sends a signed-out reader to sign in', async () => {
    expect(await post(adding(), { from: 'https://evil.example' })).toMatchObject({ status: 403 })
    expect(sentTo(await post(adding(), { as: '' }))).toEqual([303, `/login?next=${encodeURIComponent(PAGE)}`])
    expect(await listWebhooks(getDb(), userId)).toEqual([])
  })
})

describe('changing a webhook', () => {
  it('changes its events', async () => {
    const { id } = await added()
    const change = (chosen: string[]) =>
      post([['intent', 'events'], ['id', id], ...chosen.map((event): [string, string] => ['event', event])])
    expect(sentTo(await change(['highlight.deleted']))).toEqual([303, `${PAGE}?status=events`])
    expect(await listWebhooks(getDb(), userId)).toMatchObject([{ events: ['highlight.deleted'] }])
    expect(sentTo(await change([]))).toEqual([303, `${PAGE}?error=no-events`])
    expect(await listWebhooks(getDb(), userId)).toMatchObject([{ events: ['highlight.deleted'] }])
    expect((await events()).slice(1)).toEqual([
      { event: 'webhook.events_changed', detail: { id, events: ['highlight.deleted'] } },
    ])
  })

  it('renews its secret with the password', async () => {
    const { id, secret } = await added()
    const renew = (current: string) =>
      post([
        ['intent', 'renew'],
        ['id', id],
        ['current', current],
      ])
    expect(sentTo(await renew('wrong'))).toEqual([303, `${PAGE}?error=current`])
    const answer = await renew(PASSWORD)
    expect(answer).toEqual({ kind: 'secret', secret: expect.stringMatching(/^whsec_/), renewed: true })
    expect(answer).not.toMatchObject({ secret })
    expect((await events()).at(-1)).toEqual({ event: 'webhook.secret_renewed', detail: { id } })
  })

  it('resumes it when it is paused, and removes it', async () => {
    const { id } = await added()
    expect(
      sentTo(
        await post([
          ['intent', 'resume'],
          ['id', id],
        ]),
      ),
    ).toEqual([303, `${PAGE}?error=missing`])
    await raw`update webhooks set paused = 'gone'`
    expect(
      sentTo(
        await post([
          ['intent', 'resume'],
          ['id', id],
        ]),
      ),
    ).toEqual([303, `${PAGE}?status=resumed`])
    expect(await listWebhooks(getDb(), userId)).toMatchObject([{ paused: null }])
    expect(
      sentTo(
        await post([
          ['intent', 'remove'],
          ['id', id],
        ]),
      ),
    ).toEqual([303, `${PAGE}?status=removed`])
    expect(
      sentTo(
        await post([
          ['intent', 'remove'],
          ['id', id],
        ]),
      ),
    ).toEqual([303, `${PAGE}?error=missing`])
    expect((await events()).map((row) => [row.event, row.detail])).toEqual([
      ['webhook.added', { id, host: 'hooks.example.com' }],
      ['webhook.resumed', { id }],
      ['webhook.removed', { id, host: 'hooks.example.com' }],
    ])
  })

  it('refuses another reader’s webhook, and an intent it doesn’t know', async () => {
    const { id } = await added()
    await raw`update webhooks set paused = 'failing'`
    const bob = await testUser(getDb(), 'bob', await hashPassword(PASSWORD, CHEAP))
    const as = await sessionCookie(getDb(), bob.id)
    for (const intent of ['events', 'renew', 'resume', 'remove', 'test']) {
      const answer = await post(
        [
          ['intent', intent],
          ['id', id],
          ['event', 'article.saved'],
          ['current', PASSWORD],
        ],
        { as },
      )
      expect(sentTo(answer), intent).toEqual([303, `${PAGE}?error=missing`])
    }
    expect(await listWebhooks(getDb(), userId)).toMatchObject([{ events: ['highlight.created'], paused: 'failing' }])
    expect(
      sentTo(
        await post([
          ['intent', 'nope'],
          ['id', id],
        ]),
      ),
    ).toEqual([303, `${PAGE}?error=invalid`])
  })
})

describe('sending a test', () => {
  const test = (id: string) =>
    post([
      ['intent', 'test'],
      ['id', id],
    ])

  it('sends a ping at once and says how it went', async () => {
    config.webhookPrivate = true
    const { id } = await added(adding({ url: base }))
    expect(sentTo(await test(id))).toEqual([303, `${PAGE}?status=tested`])
    status = 500
    expect(sentTo(await test(id))).toEqual([303, `${PAGE}?error=test-failed`])
    expect(received).toBe(2)
    const [webhook] = await listWebhooks(getDb(), userId)
    expect(webhook?.deliveries).toMatchObject([
      { event: 'ping', outcome: 'failed', status: 500 },
      { event: 'ping', outcome: 'delivered', status: 204 },
    ])
  })

  it('sends ten an hour at most', async () => {
    config.webhookPrivate = true
    const { id } = await added(adding({ url: base }))
    await fillPace('webhook-test', String(userId), WEBHOOK_TEST_LIMIT.max - 1)
    expect(sentTo(await test(id))).toEqual([303, `${PAGE}?status=tested`])
    expect(sentTo(await test(id))).toEqual([303, `${PAGE}?error=test-limit`])
    expect(received).toBe(1)
    expect(WEBHOOK_TEST_LIMIT).toMatchObject({ max: 10, windowMs: 60 * 60 * 1000 })
  })
})

describe('the page', () => {
  const ENDS = { expiresAt: new Date(Date.now() + 60_000), locale: null }
  const session = () => ({ userId, username: 'ada', role: 'member' as const, ...ENDS })

  it('lists the reader’s webhooks, and how they confirm a change', async () => {
    const { id } = await added()
    const page = await webhooksPage(session())
    expect(page).toEqual({
      on: true,
      username: 'ada',
      privateAllowed: false,
      confirmation: null,
      webhooks: [expect.objectContaining({ id, url: URL_TYPED })],
    })
    expect(JSON.stringify(page)).not.toContain('whsec_')
  })

  it('is off on a server with no KEK, which then adds none', async () => {
    const { kek } = config
    config.kek = null
    try {
      expect(await webhooksPage(session())).toMatchObject({ on: false })
      expect(sentTo(await post(adding()))).toEqual([303, PAGE])
    } finally {
      config.kek = kek
    }
  })

  it('asks an account with no password to confirm at its provider', async () => {
    const sso = await testUser(getDb(), 'sso', null)
    const tokenHash = hashToken((await sessionCookie(getDb(), sso.id)).split('=')[1] ?? '')
    const who = { userId: sso.id, username: 'sso', role: 'member' as const, sessionTokenHash: tokenHash, ...ENDS }
    expect(await webhooksPage(who)).toMatchObject({ confirmation: { name: null, confirmed: false } })
    await markReauthenticated(getDb(), tokenHash)
    expect(await webhooksPage(who)).toMatchObject({ confirmation: { name: null, confirmed: true } })
  })
})
