import { readFileSync } from 'node:fs'
import { afterAll, describe, expect } from 'vitest'
import { newCover, setCover } from '~/server/book-details/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleYearImage, yearCovers } from '~/server/reading-stats/year-image'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import { privateCover } from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'
import { sniffImage } from '~/shared/import/image'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { dayIn } from '~/shared/reading-stats/days'
import type { YearBook } from '~/shared/reading-stats/year-review'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `card-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE = 'pride-and-prejudice'
const THIS_YEAR = Number(dayIn(new Date(), 'UTC').slice(0, 4))
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

const jpeg = new Uint8Array(readFileSync(new URL('../../../fixtures/images/cover.jpg', import.meta.url)))

async function signedIn() {
  const user = await newUser()
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title: string, cover = false): Promise<string> {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Opening', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  if (cover) {
    const sniffed = sniffImage(jpeg)
    if (!sniffed) throw new Error('not an image')
    expect(await setCover(db(), userId, start.id, newCover(jpeg, sniffed, 'upload'))).toBe('ok')
  }
  return start.id
}

const get = (cookie: string | null, year: string | number, query = '') =>
  handleYearImage(
    new Request(`${origin}/account/stats/year/${year}/image${query}`, { headers: cookie ? { cookie } : {} }),
    String(year),
  )

const finished = (book: string, title: string, finishedAt: string): YearBook => ({
  book,
  title,
  author: 'Ada',
  href: null,
  finishedAt,
  reread: false,
})

describe('handleYearImage', () => {
  it('is a 404 signed out, with the image headers', async () => {
    const response = await get(null, THIS_YEAR)
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers the year as a PNG, private and named for the year', async () => {
    const { cookie, user } = await signedIn()
    await raw`insert into book_reads (user_id, book_slug) values (${user.id}, ${PRIDE})`
    const response = await get(cookie, THIS_YEAR)
    expect(response.status).toBe(200)
    expect([...new Uint8Array(await response.arrayBuffer()).subarray(0, 8)]).toEqual(PNG_SIGNATURE)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-disposition': `inline; filename="folio-${THIS_YEAR}.png"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    })
  })

  it('draws a different image without titles', async () => {
    const { cookie, user } = await signedIn()
    await raw`insert into book_reads (user_id, book_slug) values (${user.id}, ${PRIDE})`
    const shown = new Uint8Array(await (await get(cookie, THIS_YEAR)).arrayBuffer())
    const hidden = new Uint8Array(await (await get(cookie, THIS_YEAR, '?titles=0')).arrayBuffer())
    expect(Buffer.from(hidden).equals(Buffer.from(shown))).toBe(false)
    const other = new Uint8Array(await (await get(cookie, THIS_YEAR, '?titles=no')).arrayBuffer())
    expect(Buffer.from(other).equals(Buffer.from(shown))).toBe(true)
  })

  it('is a 404 for a year that has no data, one after this, or a path that names no year', async () => {
    const { cookie } = await signedIn()
    expect((await get(cookie, THIS_YEAR - 1)).status).toBe(404)
    expect((await get(cookie, THIS_YEAR + 1)).status).toBe(404)
    expect((await get(cookie, '20x6')).status).toBe(404)
  })
})

describe('yearCovers', () => {
  it('takes up to six different books, newest finish first, each with its own cover or a generated one', async () => {
    const { user } = await signedIn()
    const withCover = await privateBook(user.id, 'Field notes', true)
    const plain = await privateBook(user.id, 'Plain notes')
    const books = [
      finished('the-prophet', 'The Prophet', '2025-12-01T00:00:00Z'),
      finished(PRIDE, 'Pride and Prejudice', '2026-01-01T00:00:00Z'),
      finished(privateBookSlug(withCover), 'Field notes', '2026-02-01T00:00:00Z'),
      finished(privateBookSlug(plain), 'Plain notes', '2026-03-01T00:00:00Z'),
      finished(PRIDE, 'Pride and Prejudice', '2026-04-01T00:00:00Z'),
      ...Array.from({ length: 5 }, (_, i) =>
        finished(`gone-${i}`, 'A book no longer in the library', `2025-01-0${i + 1}T00:00:00Z`),
      ),
    ]
    const covers = await yearCovers(db(), user.id, books)
    expect(covers).toHaveLength(4)
    expect(covers[0]).toMatchObject({ image: { type: 'image/jpeg' } })
    expect(covers[1]).toEqual({
      generated: { title: 'Plain notes', author: 'Ada', cover: privateCover('Plain notes') },
    })
    expect(covers[2]).toEqual({ image: { type: 'image/jpeg', base64: Buffer.from(jpeg).toString('base64') } })
    expect(covers[3]).toMatchObject({ generated: { title: 'The Prophet', cover: { motif: expect.any(String) } } })
  })

  it('never uses another reader’s cover', async () => {
    const owner = await newUser()
    const theirs = await privateBook(owner.id, 'Their notes', true)
    const { user } = await signedIn()
    const covers = await yearCovers(db(), user.id, [
      finished(privateBookSlug(theirs), 'Their notes', '2026-01-01T00:00:00Z'),
    ])
    expect(covers).toEqual([{ generated: { title: 'Their notes', author: 'Ada', cover: privateCover('Their notes') } }])
  })
})
