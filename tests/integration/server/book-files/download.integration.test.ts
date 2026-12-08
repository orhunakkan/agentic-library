import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { newCover, setCover } from '~/server/book-details/store'
import { handleEpubDownload } from '~/server/book-files/download'
import { newImage, storeImage } from '~/server/book-images/store'
import { BOOK_DOWNLOAD_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import type { BookBlock } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { readEpub } from '~/shared/import/epub'
import { sniffImage } from '~/shared/import/image'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { readyAudiobook } from '../../../support/server/audiobooks'
import { brokenPool } from '../../../support/server/broken-db'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { testUser } from '../../../support/server/users'
import { paragraph, prose, SQUARE, storedPages } from '../../../support/shared/book-pages'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const PICTURE = fixture('tiny.png')
const COVER = fixture('cover.jpg')
const info = (bytes: Uint8Array) => sniffImage(bytes) as NonNullable<ReturnType<typeof sniffImage>>

let accounts = 0
async function signedIn() {
  const user = await testUser(db(), `reader${++accounts}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { userId: user.id, cookie: `${cookieName}=${token}` }
}

const CHAPTERS: { title: string; blocks: BookBlock[] }[] = [
  {
    title: 'Morning',
    blocks: [
      prose(200, 'dew'),
      paragraph({ text: 'A claim' }, { note: '1', body: [[{ text: 'Its note.' }]] }, { text: ' and ' }, SQUARE),
      { type: 'image', image: 1, alt: 'A drop', caption: [{ text: 'Dew' }] },
    ],
  },
  { title: 'Noon', blocks: [prose(200, 'sun'), paragraph({ text: 'Back to ' }, { text: 'morning', chapter: 1 })] },
  { title: 'Evening', blocks: [prose(200, 'dusk')] },
]

interface BookOptions {
  title?: string
  cover?: boolean
  finish?: boolean
  articleUrl?: string
}

/** A private book imported as the app imports one, with a picture, details, and a cover unless asked not to. */
async function imported(
  userId: number,
  { title = 'Field Notes: A Year', cover = true, finish = true, articleUrl }: BookOptions = {},
) {
  const chapters = articleUrl ? CHAPTERS.slice(0, 1) : CHAPTERS
  const start = await startImport(
    db(),
    userId,
    {
      title,
      author: 'Ada Tester',
      language: 'en',
      details: { ...NO_DETAILS, description: 'Notes kept for a year.', isbn: '9780306406157', publisher: 'Folio' },
      chapterCount: chapters.length,
      images: { count: 1, bytes: PICTURE.length },
    },
    new Date(),
    DEFAULT_LIMITS,
    articleUrl ? { url: articleUrl } : undefined,
  )
  if (!start.ok) throw new Error('could not start the import')
  for (const [i, chapter] of chapters.entries())
    await storeChapter(
      db(),
      userId,
      start.id,
      i,
      { title: chapter.title, pages: storedPages(chapter.blocks, [1], start.id) },
      DEFAULT_LIMITS,
    )
  const picture = info(PICTURE)
  await storeImage(db(), userId, start.id, 1, newImage(PICTURE, { ...picture, type: 'image/png' }), DEFAULT_LIMITS)
  if (cover) await setCover(db(), userId, start.id, newCover(COVER, info(COVER), 'epub'))
  if (finish) expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return start.id
}

const download = (id: string, cookie: string | null) =>
  handleEpubDownload(new Request(`${origin}/account/books/${id}/epub`, { headers: cookie ? { cookie } : {} }), id)

describe('GET /account/books/<id>/epub', () => {
  it('gives the owner an EPUB with the book’s chapters, picture, cover and details, as a file to save', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId)
    const response = await download(id, ada.cookie)
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/epub+zip',
      'content-disposition': 'attachment; filename="field-notes-a-year.epub"',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    const book = await readEpub(bytes)
    expect(book).toMatchObject({
      title: 'Field Notes: A Year',
      author: 'Ada Tester',
      language: 'en',
      details: { description: 'Notes kept for a year.', isbn: '9780306406157', publisher: 'Folio' },
    })
    expect(book.chapters.map((c) => c.title)).toEqual(['Morning', 'Noon', 'Evening'])
    const pictures = book.pictures.flatMap((p) => ('bytes' in p ? [p.bytes] : []))
    expect(pictures).toContainEqual(PICTURE)
    expect(book.cover?.bytes).toEqual(COVER)
    const morning = book.chapters[0]?.blocks.find((b) => b.type === 'paragraph' && b.runs.some((r) => 'note' in r))
    expect(morning?.type === 'paragraph' && morning.runs.some((r) => 'math' in r)).toBe(true)

    const [event] = await raw<{ detail: { book: string; bytes: number } }[]>`
      select detail from audit_events where event = 'book.downloaded' and user_id = ${ada.userId}`
    expect(event?.detail).toEqual({ book: id, bytes: bytes.length })
  })

  it('gives an article as an EPUB with its address as the source', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId, { title: 'A Saved Article', articleUrl: 'https://example.com/post' })
    const response = await download(id, ada.cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="a-saved-article.epub"')
    const { readZip } = await import('~/shared/import/zip')
    const opf = new TextDecoder().decode(
      (await readZip(new Uint8Array(await response.arrayBuffer()))).get('OEBPS/content.opf'),
    )
    expect(opf).toContain('<dc:source>https://example.com/post</dc:source>')
  })

  it('draws Folio’s own cover into the EPUB when the book has none', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId, { cover: false })
    const book = await readEpub(new Uint8Array(await (await download(id, ada.cookie)).arrayBuffer()))
    expect(book.cover?.info).toMatchObject({ type: 'image/png', width: 600, height: 900 })
  })

  it('names a book whose title has no letters or digits “book”', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId, { title: '…' })
    expect((await download(id, ada.cookie)).headers.get('content-disposition')).toBe('attachment; filename="book.epub"')
  })

  it('sends a signed-out visitor to sign in, back to the book', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId)
    const response = await download(id, null)
    expect([response.status, response.headers.get('location')]).toEqual([
      302,
      `/login?next=${encodeURIComponent(`/account/books/${id}`)}`,
    ])
  })

  it('is a 404 for another reader’s book, an audiobook, an unfinished upload and a bad id, and spends nothing', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const id = await imported(ada.userId)
    const unfinished = await imported(ada.userId, { finish: false })
    const audiobook = await readyAudiobook(raw, ada.userId)
    for (const [bookId, cookie] of [
      [id, bob.cookie],
      [unfinished, ada.cookie],
      [audiobook, ada.cookie],
      ['nope', ada.cookie],
      ['00000000-0000-4000-8000-000000000000', ada.cookie],
    ] as const) {
      const response = await download(bookId, cookie)
      expect([bookId, response.status]).toEqual([bookId, 404])
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(await raw`select 1 from audit_events where event = 'book.downloaded'`).toHaveLength(0)
  })

  it('refuses the 31st download within the hour', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId)
    await spend(getDb(), ada.userId, 'book-download', 1, new Date(Date.now() - 61 * 60_000))
    await spend(getDb(), ada.userId, 'book-download', BOOK_DOWNLOAD_LIMIT.max - 1)
    expect((await download(id, ada.cookie)).status).toBe(200)
    const limited = await download(id, ada.cookie)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await limited.text()).toBe('You’ve downloaded 30 books in the last hour. Try again later.')
  })

  it('answers 500 when the database fails after sign-in, and logs it', async () => {
    const ada = await signedIn()
    const id = await imported(ada.userId)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
    const response = await download(id, ada.cookie)
    expect(response.status).toBe(500)
    expect(errors).toHaveBeenCalled()
  })
})
