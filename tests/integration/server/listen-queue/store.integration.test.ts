import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor, slugOf } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { addToQueue, clearQueue, listQueue, orderQueue, removeFromQueue } from '~/server/listen-queue/store'
import { deleteBook } from '~/server/user-books'
import { MAX_QUEUE } from '~/shared/listen-queue/limits'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `queue-${++users}`, null)

const PROPHET = refFor('the-prophet')
const EMMA = refFor('emma')
const DRACULA = refFor('dracula')

const slugs = async (userId: number) => (await listQueue(db(), userId)).map((row) => slugOf(row.ref))

const positions = async (userId: number) =>
  (
    await raw<{ position: number }[]>`select position from listen_queue where user_id = ${userId} order by position`
  ).map((row) => row.position)

describe('adding to the queue', () => {
  it('adds at the end or next, skips a book already queued, and keeps positions without gaps', async () => {
    const user = await newUser()
    expect(await addToQueue(db(), user.id, [PROPHET, EMMA], 'end')).toBe('ok')
    expect(await addToQueue(db(), user.id, [DRACULA, PROPHET], 'next')).toBe('ok')
    expect(await slugs(user.id)).toEqual(['dracula', 'the-prophet', 'emma'])
    expect(await positions(user.id)).toEqual([0, 1, 2])
    expect(await addToQueue(db(), user.id, [EMMA, EMMA], 'end')).toBe('ok')
    expect(await slugs(user.id)).toEqual(['dracula', 'the-prophet', 'emma'])
  })

  it('keeps a private book and a catalogue book apart, with when each was added', async () => {
    const user = await newUser()
    const mine = privateRef(await readyEbook(raw, user.id))
    await addToQueue(db(), user.id, [mine, PROPHET], 'end')
    const rows = await listQueue(db(), user.id)
    expect(rows.map((row) => row.ref)).toEqual([mine, PROPHET])
    expect(rows[0]?.addedAt).toBeInstanceOf(Date)
  })

  it(`refuses an add that would pass ${MAX_QUEUE}, adding none of it, while already queued books still fit`, async () => {
    const user = await newUser()
    const many: BookRef[] = Array.from({ length: MAX_QUEUE - 1 }, (_, i) => refFor(`book-${i}`))
    expect(await addToQueue(db(), user.id, many, 'end')).toBe('ok')
    expect(await addToQueue(db(), user.id, [PROPHET, EMMA], 'end')).toBe('full')
    expect(await listQueue(db(), user.id)).toHaveLength(MAX_QUEUE - 1)
    expect(await addToQueue(db(), user.id, [PROPHET, refFor('book-0')], 'next')).toBe('ok')
    expect(await listQueue(db(), user.id)).toHaveLength(MAX_QUEUE)
    expect((await slugs(user.id))[0]).toBe('the-prophet')
    expect(await addToQueue(db(), user.id, [EMMA], 'end')).toBe('full')
    expect(await addToQueue(db(), user.id, [PROPHET], 'end')).toBe('ok')
  })

  it("keeps each reader's queue to themselves", async () => {
    const ada = await newUser()
    const bea = await newUser()
    await addToQueue(db(), ada.id, [PROPHET], 'end')
    await addToQueue(db(), bea.id, [EMMA], 'end')
    expect(await slugs(ada.id)).toEqual(['the-prophet'])
    expect(await slugs(bea.id)).toEqual(['emma'])
  })
})

describe('changing the queue', () => {
  it('orders the named books first, keeping the rest in their places after them', async () => {
    const user = await newUser()
    await addToQueue(db(), user.id, [PROPHET, EMMA, DRACULA, refFor('walden')], 'end')
    await orderQueue(db(), user.id, [DRACULA, refFor('not-queued'), PROPHET, DRACULA])
    expect(await slugs(user.id)).toEqual(['dracula', 'the-prophet', 'emma', 'walden'])
    expect(await positions(user.id)).toEqual([0, 1, 2, 3])
  })

  it('removes one book, closing the gap, and leaves the queue as it is for a book not in it', async () => {
    const user = await newUser()
    await addToQueue(db(), user.id, [PROPHET, EMMA, DRACULA], 'end')
    await removeFromQueue(db(), user.id, EMMA)
    await removeFromQueue(db(), user.id, refFor('walden'))
    expect(await slugs(user.id)).toEqual(['the-prophet', 'dracula'])
    expect(await positions(user.id)).toEqual([0, 1])
  })

  it('clears the whole queue, and only that reader’s', async () => {
    const ada = await newUser()
    const bea = await newUser()
    await addToQueue(db(), ada.id, [PROPHET, EMMA], 'end')
    await addToQueue(db(), bea.id, [PROPHET], 'end')
    await clearQueue(db(), ada.id)
    expect(await listQueue(db(), ada.id)).toEqual([])
    expect(await slugs(bea.id)).toEqual(['the-prophet'])
  })
})

describe('changes at once from two devices', () => {
  it('makes a clear wait for a change holding the reader’s lock, so the change can’t bring cleared books back', async () => {
    const user = await newUser()
    await addToQueue(db(), user.id, [PROPHET], 'end')
    let cleared = false
    let clearing: Promise<void> = Promise.resolve()
    await raw.begin(async (tx) => {
      await tx`select id from users where id = ${user.id} for update`
      await tx`delete from listen_queue where user_id = ${user.id}`
      await tx`
        insert into listen_queue (user_id, book_slug, position)
        values (${user.id}, 'the-prophet', 0), (${user.id}, 'emma', 1)`
      clearing = clearQueue(db(), user.id).then(() => {
        cleared = true
      })
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(cleared).toBe(false)
    })
    await clearing
    expect(await listQueue(db(), user.id)).toEqual([])
  })
})

describe('the rows go with what they belong to', () => {
  it('when the private book is deleted, and when the reader is', async () => {
    const user = await newUser()
    const bookId = await readyEbook(raw, user.id)
    await addToQueue(db(), user.id, [PROPHET, privateRef(bookId), EMMA], 'end')
    await deleteBook(db(), user.id, bookId)
    expect(await slugs(user.id)).toEqual(['the-prophet', 'emma'])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from listen_queue`).toHaveLength(0)
  })
})
