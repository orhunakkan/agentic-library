import { createHmac } from 'node:crypto'
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { type AddressInfo, createServer as createSocketServer } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { highlightsData } from '~/server/api/v1/highlights'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { createHighlight, deleteHighlight, updateHighlight } from '~/server/highlights/store'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { setDisabled } from '~/server/users'
import { BATCH_SIZE, type DeliverOptions, deliverDue, sendTest } from '~/server/webhooks/deliver'
import { addWebhook, listWebhooks, queueEvent, resume, sweepDeliveries } from '~/server/webhooks/store'
import { apiBookSchema, apiHighlightSchema } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { WEBHOOK_EVENTS, type WebhookEvent } from '~/shared/webhooks/contract'
import { it, lockWaited, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig()
const PRIDE = refFor('pride-and-prejudice')

interface Received {
  path: string
  method: string
  headers: IncomingHttpHeaders
  body: string
}
let received: Received[] = []
/** What the receiver answers: 204 unless a test says otherwise. */
let answer: (res: ServerResponse, request: Received) => void
let receiver: Server
let base = ''

beforeAll(async () => {
  receiver = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const request = { path: req.url ?? '', method: req.method ?? '', headers: req.headers, body }
    received.push(request)
    answer(res, request)
  })
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`
})
afterAll(async () => {
  receiver.closeAllConnections()
  await new Promise<void>((resolve) => receiver.close(() => resolve()))
  await closeDb()
})

let userId: number
beforeEach(async () => {
  received = []
  answer = (res) => res.writeHead(204).end()
  config.webhookPrivate = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
  userId = (await newReader(db())).id
})
afterEach(() => {
  config.webhookPrivate = false
})

const status =
  (code: number, headers: Record<string, string> = {}) =>
  (res: ServerResponse) =>
    res.writeHead(code, headers).end('an answer')

async function hook(path = '/hook', events: readonly WebhookEvent[] = WEBHOOK_EVENTS, owner = userId) {
  const made = await addWebhook(db(), owner, { url: `${base}${path}`, events })
  if (made === 'limit') throw new Error('at the limit')
  return made
}

/** Queues `count` deletions, which need no highlight to be there when they are sent. */
const queue = (count = 1, owner = userId) =>
  queueEvent(
    db(),
    owner,
    'highlight.deleted',
    Array.from({ length: count }, (_, i) => `subject-${i}`),
    'a-book',
  )

async function highlight() {
  const made = await createHighlight(db(), userId, PRIDE, {
    chapter: 'chapter-6',
    page: 2,
    start: 10,
    end: 20,
    exact: 'a function',
    prefix: 'before ',
    suffix: ' after',
    color: 'yellow',
    style: 'fill',
    note: 'Mine.',
    tags: ['plot'],
  })
  if (typeof made === 'string') throw new Error(made)
  return made.row
}

async function article() {
  const book = { title: 'A long read', author: 'news.test', language: 'en', chapterCount: 1, details: NO_DETAILS }
  const started = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS, { url: 'https://news.test/1' })
  if (!started.ok) throw new Error('refused')
  await storeChapter(db(), userId, started.id, 0, { title: 'One', pages: ['<p>One two.</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, started.id, null)).toBe('ok')
  return started.id
}

interface Row {
  attempts: number
  done: string | null
  last_status: number | null
  last_problem: string | null
  leased_until: Date | null
  next_attempt_at: Date
}
const rows = () =>
  raw<Row[]>`
    select attempts, done, last_status, last_problem, leased_until, next_attempt_at from webhook_deliveries order by id`
const paused = async () => (await listWebhooks(db(), userId)).map((webhook) => webhook.paused)
const bodies = () => received.map((request): unknown => JSON.parse(request.body))

describe('a delivery', () => {
  it('is a signed JSON POST, with the headers Standard Webhooks names', async () => {
    const { secret } = await hook('/catch/?token=a%20b')
    await queue()
    const before = Math.floor(Date.now() / 1000)
    expect(await deliverDue(db())).toBe(1)
    const [request] = received
    if (!request) throw new Error('nothing was sent')
    expect(request).toMatchObject({ method: 'POST', path: '/catch/?token=a%20b' })
    expect(request.headers['content-type']).toBe('application/json')
    expect(request.headers['user-agent']).toBe(`Folio (+${config.appOrigin})`)
    const [delivery] = await raw<{ message_id: string; occurred_at: Date }[]>`
      select message_id, occurred_at from webhook_deliveries`
    const timestamp = String(request.headers['webhook-timestamp'])
    expect(request.headers['webhook-id']).toBe(delivery?.message_id)
    expect(Number(timestamp)).toBeGreaterThanOrEqual(before)
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
    const signed = `${delivery?.message_id}.${timestamp}.${request.body}`
    expect(request.headers['webhook-signature']).toBe(`v1,${createHmac('sha256', key).update(signed).digest('base64')}`)
    expect(JSON.parse(request.body)).toEqual({
      type: 'highlight.deleted',
      timestamp: delivery?.occurred_at.toISOString(),
      data: { id: 'subject-0', book: 'a-book' },
    })
    expect(await rows()).toMatchObject([{ attempts: 1, done: 'delivered', last_status: 204, leased_until: null }])
    expect(await listWebhooks(db(), userId)).toMatchObject([{ lastSuccessAt: expect.any(String) }])
    expect(await deliverDue(db())).toBe(0)
  })

  it('carries the highlight as the API answers it, as it is when it is sent', async () => {
    const made = await highlight()
    await hook()
    await updateHighlight(db(), userId, made.id, { color: 'pink' })
    await updateHighlight(db(), userId, made.id, { note: 'Changed again.' })
    await deliverDue(db())
    const { items } = await highlightsData(db(), userId, { book: null, updatedAfter: null, cursor: null, limit: 5 })
    expect(bodies()).toEqual([{ type: 'highlight.updated', timestamp: expect.any(String), data: items[0] }])
    expect(apiHighlightSchema.parse(items[0])).toMatchObject({ note: 'Changed again.', color: 'pink' })
  })

  it('carries a saved article as the API lists it', async () => {
    await hook()
    const id = await article()
    await deliverDue(db())
    const [body] = bodies() as { type: string; data: unknown }[]
    expect(body?.type).toBe('article.saved')
    expect(apiBookSchema.parse(body?.data)).toMatchObject({
      book: privateBookSlug(id),
      kind: 'article',
      title: 'A long read',
      articleUrl: 'https://news.test/1',
    })
  })

  it('is skipped when its highlight or article is gone, and the highlight’s deletion follows', async () => {
    await hook()
    const made = await highlight()
    await deleteHighlight(db(), userId, made.id)
    const id = await article()
    await raw`delete from user_books where id = ${id}`
    await deliverDue(db())
    expect(bodies()).toMatchObject([{ type: 'highlight.deleted', data: { id: made.id, book: 'pride-and-prejudice' } }])
    expect((await rows()).map((row) => row.done)).toEqual(['skipped', 'delivered', 'skipped'])
  })

  it('is sent once when two runs start together', async () => {
    await hook()
    await queue(6)
    const counts = await Promise.all([deliverDue(db()), deliverDue(db())])
    expect(counts[0] + counts[1]).toBe(6)
    expect(received).toHaveLength(6)
    expect(new Set(received.map((request) => request.headers['webhook-id'])).size).toBe(6)
  })

  it('is taken again once the lease of a run that died is over', async () => {
    await hook()
    await queue()
    await raw`update webhook_deliveries set leased_until = now() + interval '1 minute'`
    expect(await deliverDue(db())).toBe(0)
    await raw`update webhook_deliveries set leased_until = now() - interval '1 second'`
    expect(await deliverDue(db())).toBe(1)
  })
})

describe('a run', () => {
  it('shares its batch between readers, so one with a long queue doesn’t hold the others up', async () => {
    const other = (await newReader(db())).id
    await hook('/busy')
    await hook('/quiet', WEBHOOK_EVENTS, other)
    await queue(BATCH_SIZE + 10)
    await queue(2, other)
    expect(await deliverDue(db())).toBe(BATCH_SIZE)
    expect(received.filter((request) => request.path === '/quiet')).toHaveLength(2)
    expect(await deliverDue(db())).toBe(12)
  })

  it('sends to four webhooks at a time, one after another to each', async () => {
    for (const path of ['/1', '/2', '/3', '/4', '/5']) await hook(path)
    await queue(2)
    const open: ServerResponse[] = []
    answer = (res) => void open.push(res)
    const run = deliverDue(db())
    await vi.waitFor(() => expect(open).toHaveLength(4))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(received.map((request) => request.path).sort()).toEqual(['/1', '/2', '/3', '/4'])
    answer = (res) => res.writeHead(204).end()
    for (const res of open) res.writeHead(204).end()
    expect(await run).toBe(10)
    expect(received).toHaveLength(10)
  })

  it('tries an address that doesn’t answer once, and puts off what else waits for it', async () => {
    await hook('/slow')
    await hook('/well')
    await queue(3)
    /** Long due, as after a restart: putting them off counts from now. */
    await raw`update webhook_deliveries set next_attempt_at = now() - interval '1 hour'`
    answer = (res, request) => void (request.path === '/slow' || res.writeHead(204).end())
    await deliverDue(db(), { timeoutMs: 100 })
    expect(received.filter((request) => request.path === '/slow')).toHaveLength(1)
    expect(received.filter((request) => request.path === '/well')).toHaveLength(3)
    const waiting = (await rows()).filter((row) => row.done === null)
    expect(waiting.map((row) => [row.attempts, row.leased_until])).toEqual([
      [1, null],
      [0, null],
      [0, null],
    ])
    expect(await deliverDue(db())).toBe(0)
    expect(await deliverDue(db(), { now: new Date(Date.now() + 2 * 60 * 1000), timeoutMs: 100 })).toBe(3)
  })

  it('starts nothing more once its time is up, and leaves the rest due', async () => {
    await hook()
    await queue(3)
    expect(await deliverDue(db(), { budgetMs: 0 })).toBe(3)
    expect(received).toHaveLength(0)
    expect(await rows()).toMatchObject([1, 2, 3].map(() => ({ attempts: 0, done: null, leased_until: null })))
    expect(await deliverDue(db())).toBe(3)
    expect(received).toHaveLength(3)
  })

  it('locks a webhook before its delivery, as removing and resuming one do, so neither can deadlock', async () => {
    const { id } = await hook()
    await queue()
    let run: Promise<number> | undefined
    await db().begin(async (tx) => {
      await tx`select 1 from webhooks where id = ${id} for update`
      run = deliverDue(db())
      await lockWaited()
      const free = await raw`select id from webhook_deliveries for update skip locked`
      expect(free).toHaveLength(1)
      await tx`delete from webhooks where id = ${id}`
    })
    expect(await run).toBe(1)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('sends nothing for a paused webhook or a disabled account, and sends what waited once it may', async () => {
    const { id } = await hook()
    await queue()
    await raw`update webhooks set paused = 'failing'`
    expect(await deliverDue(db())).toBe(0)
    expect(await resume(db(), userId, id)).toBe(true)
    await setDisabled(db(), userId, true)
    expect(await deliverDue(db())).toBe(0)
    await setDisabled(db(), userId, false)
    expect(await deliverDue(db())).toBe(1)
    expect(received).toHaveLength(1)
  })

  it('sends nothing while the server has no KEK to open a secret with', async () => {
    await hook()
    await queue()
    const { kek } = config
    config.kek = null
    try {
      expect(await deliverDue(db())).toBe(0)
    } finally {
      config.kek = kek
    }
    expect(await rows()).toMatchObject([{ attempts: 0, done: null }])
  })

  it('tries again later when a secret can’t be opened, and logs why', async () => {
    await hook()
    await queue()
    await raw`update webhooks set kek_id = kek_id - 1`
    await deliverDue(db())
    expect(received).toHaveLength(0)
    expect(await rows()).toMatchObject([{ attempts: 1, done: null, last_problem: 'internal' }])
    expect(console.error).toHaveBeenCalled()
  })
})

const MINUTE = 60
const HOUR = 60 * MINUTE

describe('a delivery that fails', () => {
  /** Runs what is due at the last row's next try, and answers how many seconds later it is tried after that. */
  async function tryAgain(options: DeliverOptions = {}): Promise<number | null> {
    const [before] = await raw<{ next_attempt_at: Date }[]>`select next_attempt_at from webhook_deliveries`
    if (!before) throw new Error('nothing is queued')
    /** A millisecond on, as Postgres keeps microseconds and a Date doesn't. */
    const now = new Date(before.next_attempt_at.getTime() + 1)
    expect(await deliverDue(db(), { ...options, now })).toBe(1)
    const [after] = await rows()
    return after?.done ? null : Math.round(((after?.next_attempt_at.getTime() ?? 0) - now.getTime()) / 1000)
  }

  it('is tried eight times over two days, then given up, and its webhook paused', async () => {
    await hook()
    await queue()
    answer = status(500)
    const waits = []
    for (let i = 0; i < 8; i++) waits.push(await tryAgain())
    expect(waits).toEqual([MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, null])
    expect(await rows()).toMatchObject([{ attempts: 8, done: 'failed', last_status: 500 }])
    expect(await paused()).toEqual(['failing'])
    const ids = new Set(received.map((request) => request.headers['webhook-id']))
    expect([received.length, ids.size]).toEqual([8, 1])
    const events = await raw`select user_id, event, detail from audit_events where event like 'webhook.%'`
    const [webhook] = await listWebhooks(db(), userId)
    expect([...events]).toEqual([
      { user_id: String(userId), event: 'webhook.paused', detail: { id: webhook?.id, reason: 'failing' } },
    ])

    await queue()
    expect(await rows()).toHaveLength(1)
    answer = status(200)
    expect(await resume(db(), userId, webhook?.id ?? '')).toBe(true)
    expect(await deliverDue(db())).toBe(1)
    expect(await rows()).toMatchObject([{ attempts: 1, done: 'delivered', last_status: 200 }])
    expect(await paused()).toEqual([null])
  })

  it('waits as long as Retry-After asks on a 429 or 503, a day at most, and never less than its turn', async () => {
    await hook()
    await queue()
    answer = status(429, { 'retry-after': '120' })
    expect(await tryAgain()).toBe(120)
    answer = status(503, { 'retry-after': '5' })
    expect(await tryAgain()).toBe(5 * MINUTE)
    answer = status(503, { 'retry-after': String(90 * 24 * HOUR) })
    expect(await tryAgain()).toBe(24 * HOUR)
    answer = status(500, { 'retry-after': String(23 * HOUR) })
    expect(await tryAgain()).toBe(2 * HOUR)
  })

  it('pauses its webhook at once on a 410, which says the address is gone', async () => {
    await hook()
    await queue()
    answer = status(410)
    await deliverDue(db())
    expect(await paused()).toEqual(['gone'])
    const statuses = (await rows()).map((row) => row.last_status)
    expect(statuses).toContain(410)
    expect(await deliverDue(db(), { now: new Date(Date.now() + HOUR * 1000) })).toBe(0)
  })

  it('leaves what is left of a batch waiting once its webhook is paused', async () => {
    await hook()
    await queue(12)
    answer = status(410)
    expect(await deliverDue(db())).toBe(12)
    expect(received).toHaveLength(1)
    const waiting = (await rows()).filter((row) => row.done === null)
    expect(waiting).toHaveLength(11)
    for (const row of waiting) expect(row).toMatchObject({ attempts: 0, leased_until: null })
  })

  it('doesn’t pause an address that took another in the meantime, such as one that refuses long highlights', async () => {
    await hook()
    await queue()
    answer = status(413)
    for (let i = 0; i < 7; i++) await tryAgain()
    const [row] = await rows()
    const last = new Date((row?.next_attempt_at.getTime() ?? 0) - HOUR * 1000)
    await raw`update webhooks set last_success_at = ${last}`
    expect(await tryAgain()).toBeNull()
    expect(await rows()).toMatchObject([{ attempts: 8, done: 'failed', last_status: 413 }])
    expect(await paused()).toEqual([null])
  })

  it('counts an answer that switches protocols as none', async () => {
    const raw101 = createSocketServer((socket) => {
      socket.on('error', () => {})
      socket.once('data', () =>
        socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n'),
      )
    })
    await new Promise<void>((resolve) => raw101.listen(0, '127.0.0.1', resolve))
    const { port } = raw101.address() as AddressInfo
    await addWebhook(db(), userId, { url: `http://127.0.0.1:${port}/`, events: WEBHOOK_EVENTS })
    await queue()
    expect(await deliverDue(db())).toBe(1)
    expect(await rows()).toMatchObject([{ attempts: 1, done: null, last_problem: 'unreachable' }])
    await new Promise<void>((resolve) => raw101.close(() => resolve()))
  })

  it('follows no redirect', async () => {
    await hook()
    await queue()
    answer = status(302, { location: `${base}/elsewhere` })
    expect(await tryAgain()).toBe(MINUTE)
    expect(received.map((request) => request.path)).toEqual(['/hook'])
    expect(await rows()).toMatchObject([{ last_status: null, last_problem: 'redirect' }])
  })

  it('gives up waiting for an answer after its time', async () => {
    await hook()
    await queue()
    answer = () => {}
    expect(await tryAgain({ timeoutMs: 50 })).toBe(MINUTE)
    expect(await rows()).toMatchObject([{ last_status: null, last_problem: 'timeout' }])
  })

  it('says nothing answered when nothing listens', async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const { port } = closed.address() as AddressInfo
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    await addWebhook(db(), userId, { url: `http://127.0.0.1:${port}/`, events: WEBHOOK_EVENTS })
    await queue()
    await deliverDue(db())
    expect(await rows()).toMatchObject([{ attempts: 1, done: null, last_problem: 'unreachable' }])
  })

  it('is refused a private address, plain http and Folio’s own address by this server’s settings', async () => {
    const problem = async (url: string) => {
      await raw`delete from webhooks`
      await addWebhook(db(), userId, { url, events: WEBHOOK_EVENTS })
      await queue()
      await deliverDue(db())
      return (await rows())[0]?.last_problem
    }
    expect(await problem(`${config.appOrigin}/api/v1/books`)).toBe('own_host')
    expect(await problem('http://169.254.169.254/latest/meta-data')).toBe('address')
    config.webhookPrivate = false
    expect(await problem(base)).toBe('scheme')
    expect(await problem(base.replace('http:', 'https:'))).toBe('address')
    expect(received).toHaveLength(0)
  })
})

describe('the answer', () => {
  it('decides by its status alone, however long it is or however slowly it ends', async () => {
    await hook()
    await queue(3)
    let turn = 0
    answer = (res) => {
      turn++
      if (turn === 1) res.writeHead(200, { 'content-length': String(64 * 1024 * 1024) }).write('x')
      else if (turn === 2) res.writeHead(200).end('x'.repeat(1024 * 1024))
      else res.writeHead(200).write('never ends')
    }
    await deliverDue(db(), { timeoutMs: 1000 })
    expect((await rows()).map((row) => [row.done, row.last_status])).toEqual([
      ['delivered', 200],
      ['delivered', 200],
      ['delivered', 200],
    ])
  })
})

describe('sendTest', () => {
  it('sends a ping at once, to a paused webhook too, and says how it went', async () => {
    const { id } = await hook()
    await raw`update webhooks set paused = 'failing'`
    expect(await sendTest(db(), userId, id)).toBe('delivered')
    expect(bodies()).toEqual([{ type: 'ping', timestamp: expect.any(String), data: {} }])
    expect(await paused()).toEqual(['failing'])
  })

  it('tries once, and a failure neither repeats nor pauses the webhook', async () => {
    const { id } = await hook()
    answer = status(500)
    expect(await sendTest(db(), userId, id)).toBe('failed')
    expect(await rows()).toMatchObject([{ attempts: 1, done: 'failed', last_status: 500 }])
    answer = status(410)
    expect(await sendTest(db(), userId, id)).toBe('failed')
    expect(await paused()).toEqual([null])
    expect(await deliverDue(db(), { now: new Date(Date.now() + HOUR * 1000) })).toBe(0)
  })

  it('is null for another reader’s webhook', async () => {
    const { id } = await hook()
    expect(await sendTest(db(), (await newReader(db())).id, id)).toBeNull()
    expect(await sendTest(db(), userId, 'not-an-id')).toBeNull()
    expect(received).toHaveLength(0)
  })
})

describe('sweepDeliveries', () => {
  it('deletes what was done over seven days ago, and nothing that still waits', async () => {
    const { id } = await hook()
    await raw`
      insert into webhook_deliveries (webhook_id, event, subject, occurred_at, done, done_at) values
        (${id}, 'ping', 'old', now() - interval '9 days', 'failed', now() - interval '8 days'),
        (${id}, 'ping', 'new', now() - interval '9 days', 'delivered', now() - interval '6 days'),
        (${id}, 'article.saved', 'waiting', now() - interval '9 days', null, null)`
    await sweepDeliveries(db())
    const left = await raw<{ subject: string }[]>`select subject from webhook_deliveries order by id`
    expect(left.map((row) => row.subject)).toEqual(['new', 'waiting'])
  })
})
