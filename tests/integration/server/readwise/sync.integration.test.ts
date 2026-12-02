import { afterAll, describe, expect } from 'vitest'
import { saveKey } from '~/server/api-keys'
import { closeDb, getDb } from '~/server/db'
import { pushPending } from '~/server/readwise/push'
import { readwiseStatus, readwiseTokenDeleted, readwiseTokenSaved } from '~/server/readwise/sync'
import { readwiseKey, readwiseStub } from '../../../stubs/readwise-stub'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const stalled = (userId: number) => raw`
  insert into readwise_sync (user_id, sent, paused, last_error, next_attempt_at)
  values (${userId}, 4, 'key_rejected', 'unavailable', now() + interval '10 minutes')`

describe('the Readwise sync row', () => {
  it('drops a pause and a wait when a token is saved, keeping how far it got, and only for that reader', async () => {
    const alice = await newUser()
    const bob = await newUser()
    await stalled(alice.id)
    await stalled(bob.id)
    await readwiseTokenSaved(db(), alice.id)
    expect(
      await raw`select user_id, sent, paused, last_error, next_attempt_at from readwise_sync order by user_id`,
    ).toEqual([
      { user_id: String(alice.id), sent: 4, paused: null, last_error: null, next_attempt_at: null },
      {
        user_id: String(bob.id),
        sent: 4,
        paused: 'key_rejected',
        last_error: 'unavailable',
        next_attempt_at: expect.any(Date),
      },
    ])
  })

  it('forgets how far it got when the token is deleted, and only for that reader', async () => {
    const alice = await newUser()
    const bob = await newUser()
    await stalled(alice.id)
    await stalled(bob.id)
    await readwiseTokenDeleted(db(), alice.id)
    expect(await raw`select user_id from readwise_sync`).toEqual([{ user_id: String(bob.id) }])
  })
})

const highlights = (userId: number, count: number, age = '1 hour') =>
  raw`
    insert into highlights
      (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color, updated_at)
    select ${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 5, 'x' || n, 'yellow',
      now() - ${age}::interval + n * interval '1 millisecond'
    from generate_series(1, ${count}) as n`

const stub = (async (input: RequestInfo | URL, init?: RequestInit) =>
  readwiseStub(new Request(String(input), init))) as typeof fetch

describe('readwiseStatus', () => {
  it('is null for a reader with no Readwise token', async () => {
    const user = await newUser()
    await highlights(user.id, 2)
    expect(await readwiseStatus(db(), user.id)).toBeNull()
  })

  it('counts every highlight as waiting before the first push', async () => {
    const user = await newUser()
    await saveKey(db(), user.id, 'readwise', readwiseKey())
    await highlights(user.id, 3)
    expect(await readwiseStatus(db(), user.id)).toEqual({
      sent: 0,
      lastSentAt: null,
      waiting: 3,
      paused: false,
      lastError: null,
      nextAttemptAt: null,
    })
  })

  it('counts what was sent, when, and what changed since, but not another reader’s', async () => {
    const user = await newUser()
    const other = await newUser()
    await saveKey(db(), user.id, 'readwise', readwiseKey())
    await highlights(user.id, 4)
    await highlights(other.id, 5)
    await pushPending(db(), user.id, { fetch: stub })
    await highlights(user.id, 2, '1 second')
    const status = await readwiseStatus(db(), user.id)
    expect(status).toMatchObject({ sent: 4, waiting: 2, paused: false, lastError: null, nextAttemptAt: null })
    expect(Date.parse(status?.lastSentAt ?? '')).toBeGreaterThan(Date.now() - 60_000)
  })

  it('says a refused token pauses sending, and when a wait after an error ends while it lasts', async () => {
    const user = await newUser()
    await saveKey(db(), user.id, 'readwise', readwiseKey())
    await raw`
      insert into readwise_sync (user_id, paused, last_error, next_attempt_at)
      values (${user.id}, 'key_rejected', 'busy', '2999-01-01T00:00:00Z')`
    expect(await readwiseStatus(db(), user.id)).toMatchObject({
      paused: true,
      lastError: 'busy',
      nextAttemptAt: '2999-01-01T00:00:00.000Z',
    })
    await raw`update readwise_sync set next_attempt_at = now() - interval '1 minute' where user_id = ${user.id}`
    expect((await readwiseStatus(db(), user.id))?.nextAttemptAt).toBeNull()
  })
})
