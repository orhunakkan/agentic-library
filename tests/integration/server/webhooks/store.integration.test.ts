import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect } from 'vitest'
import { refFor } from '~/server/books/ref'
import { getConfig, kekId } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  createHighlight,
  deleteForBook,
  deleteHighlight,
  type NewHighlight,
  updateHighlight,
} from '~/server/highlights/store'
import { associatedData, open, seal } from '~/server/key-crypto'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import {
  addWebhook,
  listWebhooks,
  MAX_WAITING,
  pauseForReset,
  queueEvent,
  removeWebhook,
  renewSecret,
  resume,
  rotateWebhookSecrets,
  setEvents,
} from '~/server/webhooks/store'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { MAX_WEBHOOKS, WEBHOOK_EVENTS, type WebhookEvent } from '~/shared/webhooks/contract'
import { it, lockWaited, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const PRIDE = refFor('pride-and-prejudice')
const ALL = [...WEBHOOK_EVENTS]

let userId: number
beforeEach(async () => {
  userId = (await newReader(db())).id
})

let hooks = 0
async function hook(events: WebhookEvent[] = ALL, owner = userId) {
  const made = await addWebhook(db(), owner, { url: `https://hooks.example.com/${++hooks}`, events })
  if (made === 'limit') throw new Error('at the limit')
  return made
}

const passage = (over: Partial<NewHighlight> = {}): NewHighlight => ({
  chapter: 'chapter-6',
  page: 2,
  start: 10,
  end: 20,
  exact: 'a function',
  prefix: 'before ',
  suffix: ' after',
  color: 'yellow',
  style: 'fill',
  note: null,
  ...over,
})

async function highlight(over: Partial<NewHighlight> = {}) {
  const made = await createHighlight(db(), userId, PRIDE, passage(over))
  if (typeof made === 'string') throw new Error(made)
  return made.row
}

const queued = () =>
  raw<{ webhook_id: string; event: string; subject: string; book: string | null }[]>`
    select webhook_id, event, subject, book from webhook_deliveries order by id`

const pause = (id: string, why = 'failing') => raw`update webhooks set paused = ${why} where id = ${id}`

async function importing(url?: string) {
  const book = { title: 'A long read', author: 'news.test', language: 'en', chapterCount: 1, details: NO_DETAILS }
  const started = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS, url ? { url } : undefined)
  if (!started.ok) throw new Error('refused')
  await storeChapter(db(), userId, started.id, 0, { title: 'One', pages: ['<p>One two.</p>'] }, DEFAULT_LIMITS)
  return started.id
}

describe('a webhook', () => {
  it('is listed with its events, and its secret is answered once and kept sealed', async () => {
    const { id, secret } = await hook(['highlight.created', 'article.saved'])
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    expect(await listWebhooks(db(), userId)).toEqual([
      {
        id,
        url: `https://hooks.example.com/${hooks}`,
        events: ['highlight.created', 'article.saved'],
        paused: null,
        createdAt: expect.any(String),
        lastSuccessAt: null,
        deliveries: [],
      },
    ])
    const [row] = await raw<{ ciphertext: Buffer; iv: Buffer; auth_tag: Buffer }[]>`
      select ciphertext, iv, auth_tag from webhooks`
    if (!row) throw new Error('no webhook')
    expect(row.ciphertext.toString('latin1')).not.toContain(secret.slice(6, 20))
    const { kek } = getConfig()
    if (!kek) throw new Error('no KEK')
    const sealed = { ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }
    expect(open(sealed, kek, associatedData(userId, 'webhook'))).toBe(secret)
  })

  it('is one of five at most, counted one reader at a time, however many are added at once', async () => {
    const add = () => addWebhook(db(), userId, { url: 'https://hooks.example.com/', events: ALL })
    const made = await Promise.all(Array.from({ length: MAX_WEBHOOKS + 2 }, add))
    expect(made.filter((answer) => answer === 'limit')).toHaveLength(2)
    const other = await newReader(db())
    expect(await addWebhook(db(), other.id, { url: 'https://hooks.example.com/', events: ALL })).not.toBe('limit')
  })

  it('changes only for its own reader', async () => {
    const { id } = await hook(['highlight.created'])
    await pause(id)
    const other = (await newReader(db())).id
    expect(await setEvents(db(), other, id, ALL)).toBe(false)
    expect(await renewSecret(db(), other, id)).toBeNull()
    expect(await resume(db(), other, id)).toBe(false)
    expect(await removeWebhook(db(), other, id)).toBeNull()
    expect(await listWebhooks(db(), other)).toEqual([])
    expect(await listWebhooks(db(), userId)).toMatchObject([{ id, events: ['highlight.created'], paused: 'failing' }])

    expect(await setEvents(db(), userId, id, ['article.saved'])).toBe(true)
    expect(await renewSecret(db(), userId, id)).toMatch(/^whsec_/)
    expect(await listWebhooks(db(), userId)).toMatchObject([{ id, events: ['article.saved'] }])
    expect(await removeWebhook(db(), userId, id)).toBe(`https://hooks.example.com/${hooks}`)
    expect(await listWebhooks(db(), userId)).toEqual([])
  })

  it('lists its newest 20 deliveries, newest first', async () => {
    const { id } = await hook()
    const quiet = await hook(['article.saved'])
    for (let i = 0; i < 22; i++) await queueEvent(db(), userId, 'highlight.deleted', [`subject-${i}`], 'a-book')
    await raw`
      update webhook_deliveries set attempts = 1, done = 'delivered', done_at = now(), last_status = 204
      where subject = 'subject-21'`
    const [first, second] = await listWebhooks(db(), userId)
    expect(first?.id).toBe(id)
    expect(first?.deliveries).toHaveLength(20)
    expect(first?.deliveries[0]).toEqual({
      id: expect.any(String),
      event: 'highlight.deleted',
      at: expect.any(String),
      attempts: 1,
      outcome: 'delivered',
      status: 204,
      problem: null,
      nextAttemptAt: null,
    })
    expect(first?.deliveries[1]).toMatchObject({ outcome: 'waiting', nextAttemptAt: expect.any(String) })
    expect(second).toMatchObject({ id: quiet.id, deliveries: [] })
  })
})

describe('queuing an event', () => {
  it('queues each highlight write for the unpaused webhooks that take its event', async () => {
    const all = await hook()
    const deletions = await hook(['highlight.deleted'])
    await pause((await hook()).id)
    const stranger = await newReader(db())
    await hook(ALL, stranger.id)

    const made = await highlight()
    await updateHighlight(db(), userId, made.id, { note: 'Remember this.' })
    await deleteHighlight(db(), userId, made.id)
    const about = { subject: made.id, book: 'pride-and-prejudice' }
    expect(await queued()).toEqual([
      { webhook_id: all.id, event: 'highlight.created', ...about },
      { webhook_id: all.id, event: 'highlight.updated', ...about },
      ...[all.id, deletions.id].map((webhook_id) => ({ webhook_id, event: 'highlight.deleted', ...about })),
    ])
  })

  it('queues nothing for a write that changes nothing', async () => {
    await hook()
    const id = randomUUID()
    const made = await highlight({ id })
    await highlight({ id })
    const stranger = (await newReader(db())).id
    expect(await updateHighlight(db(), stranger, made.id, { color: 'pink' })).toBeNull()
    expect(await updateHighlight(db(), userId, made.id, {})).toBeNull()
    expect(await deleteHighlight(db(), stranger, made.id)).toBe(false)
    expect(await deleteForBook(db(), userId, refFor('fixture-code-book'))).toBe(0)
    expect(await queued()).toMatchObject([{ event: 'highlight.created' }])
  })

  it('queues a deletion for each highlight when a book’s go at once', async () => {
    const rows = [await highlight(), await highlight({ start: 30, end: 40 })]
    await hook()
    expect(await deleteForBook(db(), userId, PRIDE)).toBe(2)
    const events = await queued()
    expect(events.map((row) => row.event)).toEqual(['highlight.deleted', 'highlight.deleted'])
    expect(new Set(events.map((row) => row.subject))).toEqual(new Set(rows.map((row) => row.id)))
  })

  it('queues a saved article, and not an imported book', async () => {
    const { id } = await hook()
    expect(await finishImport(db(), userId, await importing(), null)).toBe('ok')
    expect(await queued()).toEqual([])
    const article = await importing('https://news.test/1')
    expect(await finishImport(db(), userId, article, null)).toBe('ok')
    expect(await queued()).toEqual([
      { webhook_id: id, event: 'article.saved', subject: article, book: privateBookSlug(article) },
    ])
  })

  it('queues one change for a highlight changed again before the first is sent, as that carries both', async () => {
    const made = await highlight()
    const other = await highlight({ start: 30, end: 40 })
    const { id } = await hook()
    const change = (highlightId: string) => updateHighlight(db(), userId, highlightId, { color: 'pink' })
    await change(made.id)
    await change(made.id)
    await change(other.id)
    expect((await queued()).map((row) => row.subject)).toEqual([made.id, other.id])
    /** One being sent may have been read already, and one that failed may wait a day. */
    await raw`update webhook_deliveries set leased_until = now() + interval '1 minute' where subject = ${made.id}`
    await raw`update webhook_deliveries set attempts = 1 where subject = ${other.id}`
    await change(made.id)
    await change(other.id)
    expect((await queued()).map((row) => row.subject)).toEqual([made.id, other.id, made.id, other.id])
    expect(await listWebhooks(db(), userId)).toMatchObject([{ id }])
  })

  it('pauses a webhook with too many waiting, rather than let its queue grow without end', async () => {
    const { id } = await hook()
    const quiet = await hook(['article.saved'])
    const fill = (count: number) => raw`
      insert into webhook_deliveries (webhook_id, event, subject)
      select ${id}, 'highlight.deleted', n from generate_series(1, ${count}) n`
    await fill(MAX_WAITING - 1)
    await queueEvent(db(), userId, 'highlight.deleted', ['last'], 'a-book')
    expect((await listWebhooks(db(), userId)).map((webhook) => webhook.paused)).toEqual([null, null])
    await queueEvent(db(), userId, 'highlight.deleted', ['over'], 'a-book')
    expect(await listWebhooks(db(), userId)).toMatchObject([
      { id, paused: 'full' },
      { id: quiet.id, paused: null },
    ])
    const events = await raw`select detail from audit_events where event = 'webhook.paused'`
    expect([...events]).toEqual([{ detail: { id, reason: 'full' } }])
  })

  it('saves the change when the webhook is being removed at the same moment', async () => {
    const made = await highlight()
    const { id } = await hook()
    let saving: ReturnType<typeof updateHighlight> | undefined
    await db().begin(async (tx) => {
      await tx`delete from webhooks where id = ${id}`
      saving = updateHighlight(db(), userId, made.id, { note: 'Kept.' })
      saving.catch(() => {})
      await lockWaited()
    })
    expect(await saving).toMatchObject({ note: 'Kept.' })
    expect(await queued()).toEqual([])
  })

  it('is undone with the change it was queued with', async () => {
    await hook()
    await raw`alter table webhook_deliveries add constraint refuse_all check (event <> 'highlight.created')`
    try {
      await expect(highlight()).rejects.toThrow('refuse_all')
      expect(await raw`select id from highlights`).toHaveLength(0)
    } finally {
      await raw`alter table webhook_deliveries drop constraint refuse_all`
    }
  })
})

describe('resuming a webhook', () => {
  it('sends what waits now, and what failed in the last seven days, each with all its tries', async () => {
    const { id } = await hook()
    await pause(id)
    await raw`
      insert into webhook_deliveries (webhook_id, event, subject, attempts, next_attempt_at, done, done_at) values
        (${id}, 'article.saved', 'waiting', 5, now() + interval '6 hours', null, null),
        (${id}, 'article.saved', 'failed', 8, now() - interval '1 hour', 'failed', now() - interval '6 days'),
        (${id}, 'article.saved', 'old', 8, now() - interval '9 days', 'failed', now() - interval '8 days'),
        (${id}, 'article.saved', 'sent', 1, now() - interval '1 hour', 'delivered', now() - interval '1 hour'),
        (${id}, 'ping', 'test', 1, now() - interval '1 hour', 'failed', now() - interval '1 hour')`
    expect(await resume(db(), userId, id)).toBe(true)
    const due = await raw<{ subject: string; attempts: number }[]>`
      select subject, attempts from webhook_deliveries
      where done is null and done_at is null and next_attempt_at <= now() order by id`
    expect([...due]).toEqual([
      { subject: 'waiting', attempts: 0 },
      { subject: 'failed', attempts: 0 },
    ])
    expect(await listWebhooks(db(), userId)).toMatchObject([{ paused: null }])
    expect(await resume(db(), userId, id)).toBe(false)
  })
})

describe('pauseForReset', () => {
  it('pauses every webhook of the account that sends, and leaves one already paused as it was', async () => {
    const sending = await hook()
    const gone = await hook()
    await pause(gone.id, 'gone')
    const stranger = await newReader(db())
    const theirs = await hook(ALL, stranger.id)
    expect(await pauseForReset(db(), userId, { detail: { via: 'reset link' } })).toBe(1)
    const rows = await raw<{ id: string; paused: string | null }[]>`select id, paused from webhooks order by created_at`
    expect([...rows]).toEqual([
      { id: sending.id, paused: 'reset' },
      { id: gone.id, paused: 'gone' },
      { id: theirs.id, paused: null },
    ])
    const events = await raw`select user_id, detail from audit_events where event = 'webhook.paused'`
    expect([...events]).toEqual([
      { user_id: String(userId), detail: { via: 'reset link', id: sending.id, reason: 'reset' } },
    ])
    expect(await resume(db(), userId, sending.id)).toBe(true)
  })
})

describe('rotateWebhookSecrets', () => {
  it('re-seals the secrets under the previous KEK, and leaves those under neither', async () => {
    const { id, secret } = await hook()
    const { kek } = getConfig()
    if (!kek) throw new Error('no KEK')
    const key = randomBytes(32)
    const old = { key, id: kekId(key) }
    const sealed = seal(secret, old, associatedData(userId, 'webhook'))
    await raw`
      update webhooks set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, auth_tag = ${sealed.authTag},
        kek_id = ${sealed.kekId} where id = ${id}`
    expect(await rotateWebhookSecrets(db(), kek, null)).toEqual({ rotated: 0, unreadable: 1 })
    expect(await rotateWebhookSecrets(db(), kek, old)).toEqual({ rotated: 1, unreadable: 0 })
    expect(await rotateWebhookSecrets(db(), kek, old)).toEqual({ rotated: 0, unreadable: 0 })
    const [row] = await raw<{ ciphertext: Buffer; iv: Buffer; auth_tag: Buffer }[]>`
      select ciphertext, iv, auth_tag from webhooks`
    if (!row) throw new Error('no webhook')
    const now = { ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }
    expect(open(now, kek, associatedData(userId, 'webhook'))).toBe(secret)
  })
})
