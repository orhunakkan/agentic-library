import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { readwiseTokenDeleted, readwiseTokenSaved } from '~/server/readwise/sync'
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
