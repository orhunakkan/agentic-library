import { afterAll, describe, expect } from 'vitest'
import { chapterMap, pairAudiobook, rematch, saveChapterMap, unpairAudiobook } from '~/server/audiobooks/pairing'
import { handleBookForm } from '~/server/book-details/actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = (username: string) => testUser(db(), username, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const MIN = 60_000
const AUDIO_TITLES = ['Opening Credits', 'Chapter 1', 'Chapter 2']
const TEXT_TITLES = ['Contents', 'Chapter One', 'Chapter Two']

/** A reader with an audiobook of credits and two chapters, and an ebook of contents and the same two chapters. */
async function reader(username = 'reader') {
  const user = await newUser(username)
  const audiobookId = await readyAudiobook(raw, user.id, [MIN, 20 * MIN, 20 * MIN], AUDIO_TITLES)
  const ebookId = await readyEbook(raw, user.id, { title: 'Heard', chapters: TEXT_TITLES })
  return { userId: user.id, audiobookId, ebookId }
}

const stored = async (audiobookId: string) =>
  (
    await raw<{ ebook_chapter: number | null }[]>`
      select ebook_chapter from user_book_audio_chapters where book_id = ${audiobookId} order by position`
  ).map((row) => row.ebook_chapter)

describe('the chapter map', () => {
  it('is made when the audiobook is paired, and read with the ebook’s chapters', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
    expect(await stored(audiobookId)).toEqual([null, 1, 2])
    expect(await chapterMap(db(), userId, audiobookId)).toEqual({
      ebookId,
      ebookSlug: privateBookSlug(ebookId),
      textChapters: [
        { slug: 'one', title: 'Contents' },
        { slug: 'two', title: 'Chapter One' },
        { slug: 'three', title: 'Chapter Two' },
      ],
      map: [null, 1, 2],
    })
  })

  it('is made afresh when a paired audiobook moves to another ebook', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const other = await readyEbook(raw, userId, { title: 'Other', chapters: ['Chapter 1', 'Chapter 2'] })
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    await pairAudiobook(db(), userId, audiobookId, other)
    expect(await stored(audiobookId)).toEqual([null, 0, 1])
  })

  it('is cleared by unpairing, and is null while unpaired', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    expect(await chapterMap(db(), userId, audiobookId)).toBeNull()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await unpairAudiobook(db(), userId, audiobookId)).toBe(true)
    expect(await stored(audiobookId)).toEqual([null, null, null])
    expect(await chapterMap(db(), userId, audiobookId)).toBeNull()
  })

  it('saves the reader’s matches, and matches again automatically', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await saveChapterMap(db(), userId, audiobookId, [0, 1, 1])).toBe('ok')
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([0, 1, 1])
    expect(await rematch(db(), userId, audiobookId)).toBe('ok')
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([null, 1, 2])
  })

  it('refuses a map for the wrong number of chapters, or naming a chapter the ebook hasn’t', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    for (const map of [
      [0, 1],
      [0, 1, 2, 2],
      [0, 1, 3],
    ])
      expect(await saveChapterMap(db(), userId, audiobookId, map)).toBe('invalid')
    expect(await stored(audiobookId)).toEqual([null, 1, 2])
  })

  it('refuses someone else’s audiobook, and an unpaired one', async () => {
    const { userId, audiobookId } = await reader()
    const stranger = await reader('stranger')
    await pairAudiobook(db(), stranger.userId, stranger.audiobookId, stranger.ebookId)
    expect(await chapterMap(db(), userId, stranger.audiobookId)).toBeNull()
    expect(await saveChapterMap(db(), userId, stranger.audiobookId, [0, 0, 0])).toBe('missing')
    expect(await rematch(db(), userId, stranger.audiobookId)).toBe('missing')
    expect(await stored(stranger.audiobookId)).toEqual([null, 1, 2])
    expect(await saveChapterMap(db(), userId, audiobookId, [0, 0, 0])).toBe('missing')
    expect(await rematch(db(), userId, audiobookId)).toBe('missing')
    expect(await stored(audiobookId)).toEqual([null, null, null])
  })

  it('leaves no usable map when the ebook is deleted, and pairing again makes a fresh one', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await deleteBook(db(), userId, ebookId)).toBe(true)
    expect(await chapterMap(db(), userId, audiobookId)).toBeNull()
    expect(await saveChapterMap(db(), userId, audiobookId, [0, 0, 0])).toBe('missing')
    const again = await readyEbook(raw, userId, { title: 'Again', chapters: ['Chapter 1', 'Chapter 2', 'Chapter 3'] })
    await pairAudiobook(db(), userId, audiobookId, again)
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([null, 0, 1])
  })
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

async function signIn(userId: number) {
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId, ip: null, userAgent: 'test' })
  return `${cookieName}=${token}`
}

const post = (cookie: string, id: string, fields: [string, string][]) =>
  handleBookForm(
    new Request(`${origin}/account/books/${id}`, {
      method: 'POST',
      headers: { origin, cookie },
      body: new URLSearchParams(fields),
    }),
    id,
  )
const location = (res: Response) => [res.status, res.headers.get('location')]

describe('the book form’s chapter matches', () => {
  it('saves the matches and matches again, each back to the page with chapters-saved', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    const cookie = await signIn(userId)
    const saved = [303, `/account/books/${audiobookId}?status=chapters-saved`]
    const fields: [string, string][] = [
      ['intent', 'chapter-map'],
      ['c1', '0'],
      ['c2', ''],
      ['c3', '2'],
    ]
    expect(location(await post(cookie, audiobookId, fields))).toEqual(saved)
    expect(await stored(audiobookId)).toEqual([0, null, 2])
    expect(location(await post(cookie, audiobookId, [['intent', 'rematch']]))).toEqual(saved)
    expect(await stored(audiobookId)).toEqual([null, 1, 2])
  })

  it('answers a map that doesn’t fit with invalid, and an unpaired audiobook with missing', async () => {
    const { userId, audiobookId, ebookId } = await reader()
    const cookie = await signIn(userId)
    const back = (code: string) => [303, `/account/books/${audiobookId}?error=${code}`]
    const fits: [string, string][] = [
      ['intent', 'chapter-map'],
      ['c1', '0'],
      ['c2', '1'],
      ['c3', '2'],
    ]
    expect(location(await post(cookie, audiobookId, fits))).toEqual(back('missing'))
    expect(location(await post(cookie, audiobookId, [['intent', 'rematch']]))).toEqual(back('missing'))
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(location(await post(cookie, audiobookId, fits.slice(0, 3)))).toEqual(back('invalid'))
    expect(location(await post(cookie, audiobookId, [...fits.slice(0, 3), ['c3', '3']]))).toEqual(back('invalid'))
    expect(
      location(
        await post(cookie, audiobookId, [
          ['intent', 'chapter-map'],
          ['c1', 'x'],
        ]),
      ),
    ).toEqual(back('invalid'))
    expect(await stored(audiobookId)).toEqual([null, 1, 2])
  })
})
