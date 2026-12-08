import { afterAll, describe, expect } from 'vitest'
import {
  deleteAllThreads,
  deleteBookThreads,
  deleteThread,
  getKeepAskHistory,
  getThread,
  listThreads,
  saveThread,
  setKeepAskHistory,
  THREADS_PER_BOOK,
  THREADS_PER_USER,
} from '~/server/ask-threads/store'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { deleteBook } from '~/server/user-books'
import type { Thread } from '~/shared/ask/thread'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
/** A reader who turned keeping on, as saving needs. */
async function newUser() {
  const user = await testUser(db(), `threads-${++users}`, null)
  await setKeepAskHistory(db(), user.id, true)
  return user
}

const PROPHET: BookRef = refFor('the-prophet')
const EMMA: BookRef = refFor('emma')

const threadOf = (...questions: string[]): Thread => ({
  v: 1,
  wholeBook: false,
  turns: questions.flatMap((question, i) => [
    { role: 'user' as const, text: question, citations: [], at: 1_000 + i * 2 },
    { role: 'assistant' as const, text: `About ${question}`, citations: [], at: 1_001 + i * 2 },
  ]),
})

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function saved(userId: number, book: BookRef, id: string, thread: Thread) {
  const result = await saveThread(db(), userId, book, id, thread)
  if (typeof result === 'string') throw new Error(`not saved: ${result}`)
  return result
}

describe('saving a conversation', () => {
  it('saves one and reads it back, with its title and turn count in the list', async () => {
    const user = await newUser()
    const thread = threadOf('Who is Almustafa?')
    const { updatedAt } = await saved(user.id, PROPHET, idOf(1), thread)
    expect(updatedAt).toBeInstanceOf(Date)
    expect(await getThread(db(), user.id, PROPHET, idOf(1))).toEqual({ id: idOf(1), thread, updatedAt })
    expect(await listThreads(db(), user.id, PROPHET)).toEqual([
      { id: idOf(1), title: 'Who is Almustafa?', turnCount: 2, updatedAt },
    ])
    expect(await listThreads(db(), user.id, EMMA)).toEqual([])
  })

  it('updates it in place when saved again under the same id', async () => {
    const user = await newUser()
    const first = await saved(user.id, PROPHET, idOf(1), threadOf('One?'))
    const longer = threadOf('One?', 'Two?')
    const second = await saved(user.id, PROPHET, idOf(1), longer)
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime())
    expect(await getThread(db(), user.id, PROPHET, idOf(1))).toMatchObject({ thread: longer })
    expect(await listThreads(db(), user.id, PROPHET)).toEqual([
      { id: idOf(1), title: 'One?', turnCount: 4, updatedAt: second.updatedAt },
    ])
  })

  it('lists the newest first', async () => {
    const user = await newUser()
    await saved(user.id, PROPHET, idOf(1), threadOf('Older?'))
    await saved(user.id, PROPHET, idOf(2), threadOf('Newer?'))
    await raw`update ask_threads set updated_at = now() - interval '1 day' where id = ${idOf(1)}`
    expect((await listThreads(db(), user.id, PROPHET)).map((t) => t.title)).toEqual(['Newer?', 'Older?'])
  })

  it('answers taken for an id held by another reader or another book, and leaves it alone', async () => {
    const user = await newUser()
    const other = await newUser()
    await saved(other.id, PROPHET, idOf(1), threadOf('Theirs?'))
    expect(await saveThread(db(), user.id, PROPHET, idOf(1), threadOf('Mine?'))).toBe('taken')
    await saved(user.id, PROPHET, idOf(2), threadOf('Mine?'))
    expect(await saveThread(db(), user.id, EMMA, idOf(2), threadOf('Moved?'))).toBe('taken')
    expect(await getThread(db(), user.id, PROPHET, idOf(1))).toBeNull()
    expect(await getThread(db(), other.id, PROPHET, idOf(1))).toMatchObject({ thread: threadOf('Theirs?') })
    expect(await getThread(db(), user.id, PROPHET, idOf(2))).toMatchObject({ thread: threadOf('Mine?') })
  })

  it('won’t save to, read or list another reader’s private book', async () => {
    const owner = await newUser()
    const user = await newUser()
    const book = privateRef(await readyEbook(raw, owner.id))
    expect(await saveThread(db(), user.id, book, idOf(1), threadOf('Mine?'))).toBe('missing')
    await saved(owner.id, book, idOf(2), threadOf('Theirs?'))
    expect(await getThread(db(), user.id, book, idOf(2))).toBeNull()
    expect(await listThreads(db(), user.id, book)).toEqual([])
    expect(await deleteThread(db(), user.id, book, idOf(2))).toBe(0)
    expect(await deleteBookThreads(db(), user.id, book)).toBe(0)
    expect(await raw`select id from ask_threads`).toEqual([{ id: idOf(2) }])
  })

  it('reads back a stored value that is not a thread as none', async () => {
    const user = await newUser()
    await saved(user.id, PROPHET, idOf(1), threadOf('One?'))
    await raw`update ask_threads set thread = '{"v": 2}'::jsonb`
    expect(await getThread(db(), user.id, PROPHET, idOf(1))).toBeNull()
  })
})

describe('saving with keeping off', () => {
  it('answers off, checked under the reader’s lock, and stores nothing', async () => {
    const user = await newUser()
    await setKeepAskHistory(db(), user.id, false)
    expect(await saveThread(db(), user.id, PROPHET, idOf(1), threadOf('Mine?'))).toBe('off')
    expect(await raw`select 1 from ask_threads`).toHaveLength(0)
  })
})

describe('a NUL character', () => {
  it('is dropped, as jsonb can’t hold one, so the conversation still saves', async () => {
    const user = await newUser()
    const thread = threadOf('Who\u0000 is it?')
    const turn = thread.turns[1]
    if (turn) turn.citations = [{ pageHref: '/read/x/1', label: 'p.\u00001', citedText: 'a\u0000b' }]
    await saved(user.id, PROPHET, idOf(1), thread)
    const read = await getThread(db(), user.id, PROPHET, idOf(1))
    expect(read?.thread.turns[0]?.text).toBe('Who is it?')
    expect(read?.thread.turns[1]?.citations).toEqual([{ pageHref: '/read/x/1', label: 'p.1', citedText: 'ab' }])
  })
})

describe('the caps', () => {
  it('drop the least recently updated conversation past THREADS_PER_BOOK in the book', async () => {
    const user = await newUser()
    expect(THREADS_PER_BOOK).toBe(50)
    await raw`
      insert into ask_threads (id, user_id, book_slug, title, thread, turn_count, updated_at)
      select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${user.id}, 'the-prophet', 'Old ' || n,
        '{"v": 1, "wholeBook": false, "turns": []}'::jsonb, 2, now() - (n || ' hours')::interval
      from generate_series(1, ${THREADS_PER_BOOK}) n`
    await saved(user.id, EMMA, idOf(900), threadOf('Elsewhere?'))
    /** Thread 50 is the oldest, and saving it again makes it the newest, so 49 is the one to go. */
    await saved(user.id, PROPHET, idOf(THREADS_PER_BOOK), threadOf('Touched?'))
    expect(await listThreads(db(), user.id, PROPHET)).toHaveLength(THREADS_PER_BOOK)
    await saved(user.id, PROPHET, idOf(901), threadOf('One too many?'))
    const kept = (await listThreads(db(), user.id, PROPHET)).map((t) => t.id)
    expect(kept).toHaveLength(THREADS_PER_BOOK)
    expect(kept).toContain(idOf(THREADS_PER_BOOK))
    expect(kept).toContain(idOf(901))
    expect(kept).not.toContain(idOf(THREADS_PER_BOOK - 1))
    expect(await listThreads(db(), user.id, EMMA)).toHaveLength(1)
  })

  it('then drop the least recently updated past THREADS_PER_USER in the account', async () => {
    const user = await newUser()
    const other = await newUser()
    expect(THREADS_PER_USER).toBe(1_000)
    await raw`
      insert into ask_threads (id, user_id, book_slug, title, thread, turn_count, updated_at)
      select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${user.id}, 'book-' || (n % 25), 'Old ' || n,
        '{"v": 1, "wholeBook": false, "turns": []}'::jsonb, 2, now() - (n || ' minutes')::interval
      from generate_series(1, ${THREADS_PER_USER}) n`
    await saved(other.id, PROPHET, idOf(5_000), threadOf('Someone else?'))
    await saved(user.id, PROPHET, idOf(5_001), threadOf('One too many?'))
    const [count] = await raw<{ n: string }[]>`select count(*) as n from ask_threads where user_id = ${user.id}`
    expect(Number(count?.n)).toBe(THREADS_PER_USER)
    expect(await raw`select 1 from ask_threads where id = ${idOf(THREADS_PER_USER)}`).toHaveLength(0)
    expect(await raw`select 1 from ask_threads where id = ${idOf(THREADS_PER_USER - 1)}`).toHaveLength(1)
    expect(await raw`select 1 from ask_threads where id = ${idOf(5_000)}`).toHaveLength(1)
  })
})

describe('deleting', () => {
  it('deletes one conversation, a book’s, or all of a reader’s, answering how many', async () => {
    const user = await newUser()
    const other = await newUser()
    await saved(user.id, PROPHET, idOf(1), threadOf('One?'))
    await saved(user.id, PROPHET, idOf(2), threadOf('Two?'))
    await saved(user.id, PROPHET, idOf(3), threadOf('Three?'))
    await saved(user.id, EMMA, idOf(4), threadOf('Four?'))
    await saved(other.id, PROPHET, idOf(5), threadOf('Theirs?'))
    expect(await deleteThread(db(), user.id, EMMA, idOf(1))).toBe(0)
    expect(await deleteThread(db(), user.id, PROPHET, idOf(1))).toBe(1)
    expect(await deleteThread(db(), user.id, PROPHET, 'not-a-uuid')).toBe(0)
    expect(await deleteBookThreads(db(), user.id, PROPHET)).toBe(2)
    expect(await deleteAllThreads(db(), user.id)).toBe(1)
    expect(await raw`select id from ask_threads`).toEqual([{ id: idOf(5) }])
  })

  it('a private book deletes its conversations, and the user deletes the rest', async () => {
    const user = await newUser()
    const book = privateRef(await readyEbook(raw, user.id))
    await saved(user.id, book, idOf(1), threadOf('Gone soon?'))
    await saved(user.id, PROPHET, idOf(2), threadOf('Kept?'))
    await deleteBook(db(), user.id, book.userBookId)
    expect(await raw`select title from ask_threads`).toEqual([{ title: 'Kept?' }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from ask_threads`).toHaveLength(0)
  })
})

describe('keeping conversations', () => {
  it('is off until the reader turns it on, and setting it answers what it was', async () => {
    const user = await testUser(db(), `threads-${++users}`, null)
    expect(await getKeepAskHistory(db(), user.id)).toBe(false)
    expect(await setKeepAskHistory(db(), user.id, true)).toBe(false)
    expect(await getKeepAskHistory(db(), user.id)).toBe(true)
    expect(await setKeepAskHistory(db(), user.id, true)).toBe(true)
    expect(await setKeepAskHistory(db(), user.id, false)).toBe(true)
    expect(await getKeepAskHistory(db(), user.id)).toBe(false)
  })
})
