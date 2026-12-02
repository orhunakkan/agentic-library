import { afterAll, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { ebookChoices, pairAudiobook, pairedAudiobook, pairedEbook, unpairAudiobook } from '~/server/audiobooks/pairing'
import { handleBookForm } from '~/server/book-details/actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook } from '~/server/user-books'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = (username: string) => testUser(db(), username, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

async function reader(username = 'reader') {
  const user = await newUser(username)
  const audiobookId = await readyAudiobook(raw, user.id)
  const ebookId = await readyEbook(raw, user.id, { title: 'Heard', author: 'Ada' })
  return { userId: user.id, audiobookId, ebookId }
}

const ebookIdOf = async (audiobookId: string) =>
  (await raw<{ ebook_id: string | null }[]>`select ebook_id from user_books where id = ${audiobookId}`)[0]?.ebook_id

describe('pairing an audiobook with an ebook', () => {
  it('pairs, unpairs and pairs again, and each side names the other while paired', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    expect(await pairedEbook(db(), userId, audiobookId)).toBeNull()
    expect(await pairedAudiobook(db(), userId, ebookId)).toBeNull()

    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
    expect(await pairedEbook(db(), userId, audiobookId)).toEqual({ id: ebookId, title: 'Heard', author: 'Ada' })
    expect(await pairedAudiobook(db(), userId, ebookId)).toEqual({
      id: audiobookId,
      title: 'Heard',
      author: 'Ada',
      cover: null,
    })

    expect(await unpairAudiobook(db(), userId, audiobookId)).toBe(true)
    expect(await pairedEbook(db(), userId, audiobookId)).toBeNull()
    expect(await pairedAudiobook(db(), userId, ebookId)).toBeNull()

    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
    expect(await ebookIdOf(audiobookId)).toBe(ebookId)
  })

  it('moves a paired audiobook to another ebook', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const other = await readyEbook(raw, userId, { title: 'Second' })
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await pairAudiobook(db(), userId, audiobookId, other)).toBe('ok')
    expect(await pairedAudiobook(db(), userId, ebookId)).toBeNull()
    expect(await pairedAudiobook(db(), userId, other)).toMatchObject({ id: audiobookId })
  })

  it('refuses an audiobook that is not the reader’s, not ready or not an audiobook', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const stranger = await reader('stranger')
    expect(await pairAudiobook(db(), userId, stranger.audiobookId, ebookId)).toBe('missing')
    expect(await pairAudiobook(db(), userId, ebookId, ebookId)).toBe('missing')
    await raw`update user_books set status = 'uploading' where id = ${audiobookId}`
    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('missing')
    expect(await pairAudiobook(db(), userId, crypto.randomUUID(), ebookId)).toBe('missing')
    expect(await unpairAudiobook(db(), userId, stranger.audiobookId)).toBe(false)
    expect(await ebookIdOf(stranger.audiobookId)).toBeNull()
  })

  it('refuses someone else’s ebook, an article, an unfinished import and an audiobook as the ebook', async () => {
    const { userId, audiobookId } = await reader()
    const stranger = await reader('stranger')
    const article = await readyEbook(raw, userId, { articleUrl: 'https://news.test/a' })
    const uploading = await readyEbook(raw, userId, { uploading: true })
    const otherAudiobook = await readyAudiobook(raw, userId)
    for (const ebook of [stranger.ebookId, article, uploading, otherAudiobook, audiobookId, crypto.randomUUID()])
      expect(await pairAudiobook(db(), userId, audiobookId, ebook)).toBe('not_ebook')
    expect(await ebookIdOf(audiobookId)).toBeNull()
  })

  it('refuses an ebook deleted while it is being paired, rather than failing', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    let pairing: Promise<string> | undefined
    await raw.begin(async (tx) => {
      await tx`delete from user_books where id = ${ebookId}`
      pairing = pairAudiobook(db(), userId, audiobookId, ebookId)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    await expect(pairing).resolves.toBe('not_ebook')
    expect(await ebookIdOf(audiobookId)).toBeNull()
  })

  it('refuses an ebook another audiobook has, and leaves that pair as it was', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const second = await readyAudiobook(raw, userId)
    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
    expect(await pairAudiobook(db(), userId, second, ebookId)).toBe('taken')
    expect(await ebookIdOf(second)).toBeNull()
    expect(await ebookIdOf(audiobookId)).toBe(ebookId)
    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
  })

  it('has Postgres refuse a pair across two readers, a text book with an ebook and a book paired with itself', async () => {
    const mine = await reader()
    const stranger = await reader('stranger')
    await expect(
      raw`update user_books set ebook_id = ${stranger.ebookId} where id = ${mine.audiobookId}`,
    ).rejects.toThrow(/user_books_ebook_fk/)
    await expect(raw`update user_books set ebook_id = ${mine.ebookId} where id = ${mine.ebookId}`).rejects.toThrow(
      /user_books_ebook_on_audio/,
    )
    await expect(
      raw`update user_books set ebook_id = ${mine.audiobookId} where id = ${mine.audiobookId}`,
    ).rejects.toThrow(/user_books_ebook_on_audio/)
    const second = await readyAudiobook(raw, mine.userId)
    await raw`update user_books set ebook_id = ${mine.ebookId} where id = ${mine.audiobookId}`
    await expect(raw`update user_books set ebook_id = ${mine.ebookId} where id = ${second}`).rejects.toThrow(
      /user_books_ebook_idx/,
    )
  })

  it('unpairs the audiobook when the ebook is deleted, and leaves the ebook alone when the audiobook is', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await deleteBook(db(), userId, ebookId)).toBe(true)
    expect(await ebookIdOf(audiobookId)).toBeNull()
    expect(await pairedEbook(db(), userId, audiobookId)).toBeNull()

    const ebook = await readyEbook(raw, userId, { title: 'Again' })
    await pairAudiobook(db(), userId, audiobookId, ebook)
    expect(await deleteBook(db(), userId, audiobookId)).toBe(true)
    const [kept] = await raw<{ title: string; status: string }[]>`
      select title, status from user_books where id = ${ebook}`
    expect(kept).toEqual({ title: 'Again', status: 'ready' })
    expect(await pairedAudiobook(db(), userId, ebook)).toBeNull()
  })

  it('names only ready books as the pair', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    await raw`update user_books set status = 'uploading' where id = ${ebookId}`
    expect(await pairedEbook(db(), userId, audiobookId)).toBeNull()
    await raw`update user_books set status = 'ready' where id = ${ebookId}`
    await raw`update user_books set status = 'uploading' where id = ${audiobookId}`
    expect(await pairedAudiobook(db(), userId, ebookId)).toBeNull()
    const stranger = await newUser('stranger')
    expect(await pairedEbook(db(), stranger.id, audiobookId)).toBeNull()
  })
})

describe('ebookChoices', () => {
  it('lists the reader’s ready text books that are not articles and not paired yet, by title', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const zebra = await readyEbook(raw, userId, { title: 'Zebra', author: 'Zed' })
    const apple = await readyEbook(raw, userId, { title: 'Apple', author: 'Ann' })
    await readyEbook(raw, userId, { articleUrl: 'https://news.test/a' })
    await readyEbook(raw, userId, { uploading: true })
    await reader('stranger')
    expect(await ebookChoices(db(), userId)).toEqual([
      { id: apple, title: 'Apple', author: 'Ann' },
      { id: ebookId, title: 'Heard', author: 'Ada' },
      { id: zebra, title: 'Zebra', author: 'Zed' },
    ])
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect((await ebookChoices(db(), userId)).map((c) => c.id)).toEqual([apple, zebra])
  })
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

async function signIn(userId: number) {
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId, ip: null, userAgent: 'test' })
  return `${cookieName}=${token}`
}

const post = (cookie: string | null, id: string, fields: Record<string, string>) =>
  handleBookForm(
    new Request(`${origin}/account/books/${id}`, {
      method: 'POST',
      headers: { origin, ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(fields),
    }),
    id,
  )
const location = (res: Response) => [res.status, res.headers.get('location')]
const events = () =>
  raw<{ user_id: string; detail: Record<string, unknown> }[]>`
    select user_id, detail from audit_events where event = 'book.paired' order by id`

describe('the book form’s pair and unpair', () => {
  it('pairs and unpairs, and audits each as book.paired', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const cookie = await signIn(userId)
    const page = `/account/books/${audiobookId}`
    expect(location(await post(cookie, audiobookId, { intent: 'pair', ebook: ebookId }))).toEqual([
      303,
      `${page}?status=paired`,
    ])
    expect(await ebookIdOf(audiobookId)).toBe(ebookId)
    expect(location(await post(cookie, audiobookId, { intent: 'unpair' }))).toEqual([303, `${page}?status=unpaired`])
    expect(await ebookIdOf(audiobookId)).toBeNull()
    expect(await events()).toEqual([
      { user_id: String(userId), detail: { bookId: audiobookId, ebookId } },
      { user_id: String(userId), detail: { bookId: audiobookId, ebookId: null } },
    ])
  })

  it('answers each refusal with its error code, and audits none of them', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const stranger = await reader('stranger')
    const second = await readyAudiobook(raw, userId)
    const cookie = await signIn(userId)
    const back = (id: string, code: string) => [303, `/account/books/${id}?error=${code}`]
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    await raw`delete from audit_events`

    expect(location(await post(cookie, second, { intent: 'pair', ebook: ebookId }))).toEqual(back(second, 'taken'))
    expect(location(await post(cookie, second, { intent: 'pair', ebook: stranger.ebookId }))).toEqual(
      back(second, 'not-ebook'),
    )
    expect(location(await post(cookie, stranger.audiobookId, { intent: 'pair', ebook: ebookId }))).toEqual(
      back(stranger.audiobookId, 'missing'),
    )
    expect(location(await post(cookie, stranger.audiobookId, { intent: 'unpair' }))).toEqual(
      back(stranger.audiobookId, 'missing'),
    )
    expect(location(await post(cookie, second, { intent: 'pair', ebook: 'nope' }))).toEqual(back(second, 'invalid'))
    expect(location(await post(cookie, second, { intent: 'pair', ebook: ebookId, title: 'x' }))).toEqual(
      back(second, 'invalid'),
    )
    expect(await events()).toEqual([])
    expect(await ebookIdOf(stranger.audiobookId)).toBeNull()
  })

  it('sends a signed-out visitor to sign in, and pairs nothing', async () => {
    const { audiobookId, ebookId } = await reader()
    expect(location(await post(null, audiobookId, { intent: 'pair', ebook: ebookId }))).toEqual([
      303,
      `/login?next=${encodeURIComponent(`/account/books/${audiobookId}`)}`,
    ])
    expect(await ebookIdOf(audiobookId)).toBeNull()
  })
})
