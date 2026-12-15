import { afterAll, beforeEach, describe, expect } from 'vitest'
import { handleDuplicates } from '~/server/books/duplicates'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { linkFile } from '~/server/koreader/files'
import type { Duplicate } from '~/shared/import/same-book'
import { type EbookRow, readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { sessionCookie, testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const PARTIAL = '0123456789abcdef0123456789abcdef'
const ISBN = '9780141439518'
const EMMA = { title: 'Emma', author: 'Jane Austen' }

interface Account {
  userId: number
  cookie: string
}

let accounts = 0
async function signedIn(): Promise<Account> {
  const user = await testUser(getDb(), `reader${++accounts}`, null, 'member')
  return { userId: user.id, cookie: await sessionCookie(getDb(), user.id) }
}

let ada: Account
beforeEach(async () => {
  ada = await signedIn()
})

/** A book of a reader's, with the file it came from and its ISBN when given. */
async function book(userId: number, { md5, isbn, ...row }: EbookRow & { md5?: string; isbn?: string } = {}) {
  const id = await readyEbook(raw, userId, row)
  if (isbn) await raw`update user_books set isbn = ${isbn} where id = ${id}`
  if (md5) await linked(userId, id, md5)
  return id
}

const linked = (userId: number, id: string, md5: string) =>
  linkFile(getDb(), userId, id, {
    partialMd5: md5,
    nameMd5: 'fedcba9876543210fedcba9876543210',
    format: 'epub',
    fragments: null,
    pdfPages: null,
  })

const post = (body: unknown, cookie: string | null) => {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin }
  if (cookie) headers.cookie = cookie
  return handleDuplicates(
    new Request(`${origin}/account/books/duplicates`, { method: 'POST', headers, body: JSON.stringify(body) }),
  )
}

const query = (fields: Record<string, unknown> = {}) => ({
  partialMd5: null,
  isbn: null,
  title: 'Another Title',
  author: 'Someone Else',
  ...fields,
})

/** The book the server says the reader already has, for a file with these fields. */
async function found(fields: Record<string, unknown>, cookie = ada.cookie): Promise<Duplicate | null> {
  const response = await post(query(fields), cookie)
  expect(response.status).toBe(200)
  return ((await response.json()) as { duplicate: Duplicate | null }).duplicate
}

describe('POST /account/books/duplicates', () => {
  it('finds a book by its file’s fingerprint, whatever it is called now', async () => {
    const id = await book(ada.userId, { ...EMMA, md5: PARTIAL })
    expect(await found({ partialMd5: PARTIAL })).toEqual({ id, ...EMMA, by: 'file' })
    expect(await found({ partialMd5: 'f'.repeat(32) })).toBeNull()
  })

  it('finds a book by its ISBN, written either way', async () => {
    const id = await book(ada.userId, { ...EMMA, isbn: ISBN })
    expect(await found({ isbn: ISBN })).toEqual({ id, ...EMMA, by: 'isbn' })
    expect(await found({ isbn: '0-14-143951-3' })).toEqual({ id, ...EMMA, by: 'isbn' })
    expect(await found({ isbn: '9780306406157' })).toBeNull()
  })

  it('finds a book by its title and author, written another way', async () => {
    const id = await book(ada.userId, { title: 'Pride and Prejudice: Annotated', author: 'Jane Austen' })
    expect(await found({ title: 'pride & prejudice', author: 'JANE AUSTEN' })).toEqual({
      id,
      title: 'Pride and Prejudice: Annotated',
      author: 'Jane Austen',
      by: 'title',
    })
    expect(await found({ title: 'Pride and Prejudice', author: 'Someone Else' })).toBeNull()
  })

  it('answers the same file before the same ISBN, and the same ISBN before the same title', async () => {
    const byFile = await book(ada.userId, { title: 'One', md5: PARTIAL })
    const byIsbn = await book(ada.userId, { title: 'Two', isbn: ISBN })
    const byTitle = await book(ada.userId, EMMA)
    expect(await found({ ...EMMA, partialMd5: PARTIAL, isbn: ISBN })).toMatchObject({ id: byFile, by: 'file' })
    expect(await found({ ...EMMA, isbn: ISBN })).toMatchObject({ id: byIsbn, by: 'isbn' })
    expect(await found(EMMA)).toMatchObject({ id: byTitle, by: 'title' })
  })

  it('answers the newest of several copies', async () => {
    const copy = { ...EMMA, md5: PARTIAL, isbn: ISBN }
    const older = await book(ada.userId, copy)
    const newer = await book(ada.userId, copy)
    const oldest = await book(ada.userId, copy)
    await raw`update user_books set created_at = now() - interval '1 day' where id = ${older}`
    await raw`update user_books set created_at = now() - interval '2 days' where id = ${oldest}`
    expect((await found({ partialMd5: PARTIAL }))?.id).toBe(newer)
    expect((await found({ isbn: ISBN }))?.id).toBe(newer)
    expect((await found(EMMA))?.id).toBe(newer)
  })

  it('never reports another reader’s book, an article, an audiobook, an unfinished upload or a deleted book', async () => {
    const bea = await signedIn()
    const copy = { ...EMMA, md5: PARTIAL, isbn: ISBN }
    await book(bea.userId, copy)
    await book(ada.userId, { ...copy, articleUrl: 'https://example.com/emma' })
    await book(ada.userId, { ...copy, uploading: true })
    const audiobook = await readyAudiobook(raw, ada.userId)
    await raw`update user_books set title = 'Emma', author = 'Jane Austen', isbn = ${ISBN} where id = ${audiobook}`
    await linked(ada.userId, audiobook, PARTIAL)
    const deleted = await book(ada.userId, copy)
    await raw`delete from user_books where id = ${deleted}`

    expect(await found({ partialMd5: PARTIAL })).toBeNull()
    expect(await found({ isbn: ISBN })).toBeNull()
    expect(await found(EMMA)).toBeNull()
    expect(await found(EMMA, bea.cookie)).not.toBeNull()
  })

  it('refuses a reader who isn’t signed in, and a body that isn’t a book', async () => {
    const signedOut = await post(query(), null)
    expect(signedOut.status).toBe(401)
    expect(await signedOut.json()).toEqual({ error: 'signed_out' })
    for (const body of [[], {}, query({ partialMd5: 'nope' }), query({ extra: 1 })]) {
      const response = await post(body, ada.cookie)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'invalid' })
    }
    const large = await post(query({ title: 'x'.repeat(3000) }), ada.cookie)
    expect(large.status).toBe(413)
  })

  it('keeps its answer out of every cache', async () => {
    const response = await post(query(), ada.cookie)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })
})
