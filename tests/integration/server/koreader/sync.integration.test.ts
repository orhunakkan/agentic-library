import { createHash } from 'node:crypto'
import { afterAll, describe, expect } from 'vitest'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { linkFile } from '~/server/koreader/files'
import {
  handleKoreaderAuth,
  handleKoreaderHealthcheck,
  handleKoreaderPull,
  handleKoreaderPush,
  handleKoreaderRegister,
} from '~/server/koreader/sync'
import { createOpdsKey } from '~/server/opds/keys'
import { KOSYNC_LIMIT, KOSYNC_SIGN_IN_ADDRESS_LIMIT, KOSYNC_SIGN_IN_LIMIT } from '~/server/rate-limit'
import { hashToken, newOpdsKey, newSessionToken, syncKeyHash } from '~/server/security'
import { createSession } from '~/server/sessions'
import { it, raw } from '../../../support/server/db-test'
import { fillPace } from '../../../support/server/pace'
import { viaProxy } from '../../../support/server/requests'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const md5 = (text: string) => createHash('md5').update(text).digest('hex')
const PARTIAL = '0123456789abcdef0123456789abcdef'
const NAME = 'fedcba9876543210fedcba9876543210'
const SLUGS = ['one', 'two', 'three']

/** A reader with a sync key, signing in as KOReader does: the username, and the MD5 of the key. */
async function reader(username: string) {
  const user = await testUser(getDb(), username, null)
  const key = newOpdsKey()
  const made = await createOpdsKey(getDb(), {
    userId: user.id,
    keyHash: hashToken(key),
    syncHash: syncKeyHash(md5(key)),
    name: 'Kobo',
  })
  if (made === 'quota') throw new Error('quota')
  return { userId: user.id, headers: { 'x-auth-user': username, 'x-auth-key': md5(key) }, key, keyId: made.id }
}

/** A ready text book of three chapters of 10, 20 and 10 pages, slugged one, two and three. */
async function book(userId: number) {
  const [row] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
    values (${userId}, 'Paced', 'Ada', 'en', 'ready', 3, now()) returning id`
  const id = row?.id as string
  for (const [position, count] of [10, 20, 10].entries())
    await raw`
      insert into user_book_chapters (book_id, position, slug, title, pages)
      values (${id}, ${position}, ${SLUGS[position] ?? ''}, ${`Chapter ${position + 1}`},
        ${raw.json(Array.from({ length: count }, (_, i) => `<p>Page ${i + 1}</p>`))})`
  return id
}

/** The book linked as an EPUB of five spine items: a cover and chapter one's file, a dropped one, then two and three. */
async function linkedEpub(userId: number) {
  const id = await book(userId)
  await linkFile(getDb(), userId, id, {
    partialMd5: PARTIAL,
    nameMd5: NAME,
    format: 'epub',
    fragments: [0, 0, null, 1, 2],
    pdfPages: null,
  })
  return id
}

/** The book linked as a PDF of 200 pages. */
async function linkedPdf(userId: number) {
  const id = await book(userId)
  await linkFile(getDb(), userId, id, {
    partialMd5: PARTIAL,
    nameMd5: NAME,
    format: 'pdf',
    fragments: null,
    pdfPages: 200,
  })
}

const KOREADER_HEADERS = { accept: 'application/vnd.koreader.v1+json', 'content-type': 'application/json' }

function push(headers: Record<string, string>, body: unknown, ip = '203.0.113.7') {
  return handleKoreaderPush(
    viaProxy(
      new Request(`${origin}/koreader/syncs/progress`, {
        method: 'PUT',
        headers: { ...KOREADER_HEADERS, ...headers, 'x-real-ip': ip },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    ),
  )
}

function pull(headers: Record<string, string>, document: string) {
  return handleKoreaderPull(
    viaProxy(
      new Request(`${origin}/koreader/syncs/progress/${document}`, {
        headers: { ...KOREADER_HEADERS, ...headers, 'x-real-ip': '203.0.113.7' },
      }),
    ),
    document,
  )
}

function auth(headers: Record<string, string>, ip = '203.0.113.7') {
  return handleKoreaderAuth(
    viaProxy(
      new Request(`${origin}/koreader/users/auth`, { headers: { ...KOREADER_HEADERS, ...headers, 'x-real-ip': ip } }),
    ),
  )
}

const place = (progress: string, percentage: number, document = PARTIAL) => ({
  document,
  progress,
  percentage,
  device: 'Kobo Libra 2',
  device_id: 'A1B2C3',
})

const readingPlace = async (userId: number) =>
  (
    await raw<{ chapter: string; page: number; device: string }[]>`
      select chapter, page, device from reading_places where user_id = ${userId}`
  )[0]

describe('the KOReader sync server', () => {
  it('answers its health check, and refuses to register a reader', async () => {
    const health = handleKoreaderHealthcheck()
    expect(health.status).toBe(200)
    expect(health.headers.get('cache-control')).toBe('private, no-store')
    expect(await health.json()).toEqual({ state: 'OK' })
    const register = handleKoreaderRegister()
    expect(register.status).toBe(403)
    expect(register.headers.get('cache-control')).toBe('private, no-store')
    expect(await register.json()).toEqual({
      code: 2005,
      message: 'Make an e-reader key on your Folio account page and use it as the password.',
    })
  })

  it('signs in with the username and the MD5 of an e-reader key, and nothing else', async () => {
    const ada = await reader('ada')
    const ok = await auth(ada.headers)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('private, no-store')
    expect(await ok.json()).toEqual({ authorized: 'OK' })
    expect((await auth({ ...ada.headers, 'x-auth-user': 'ADA' })).status).toBe(200)

    const bea = await reader('bea')
    const token = newSessionToken()
    await createSession(getDb(), { tokenHash: hashToken(token), userId: ada.userId, ip: null, userAgent: 'test' })
    const refused: Record<string, string>[] = [
      { ...ada.headers, 'x-auth-key': md5(newOpdsKey()) },
      { ...ada.headers, 'x-auth-user': 'bea' },
      { ...ada.headers, 'x-auth-key': ada.key },
      { 'x-auth-user': 'ada' },
      { cookie: `${sessionCookieName()}=${token}` },
      { ...bea.headers, 'x-auth-user': 'x'.repeat(200) },
    ]
    for (const headers of refused) {
      const response = await auth(headers)
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ code: 2001, message: 'Unauthorized' })
    }
  })

  it('refuses a key made before sync, which has no sync hash', async () => {
    const user = await testUser(getDb(), 'ada', null)
    const key = newOpdsKey()
    await raw`insert into opds_keys (user_id, key_hash, name) values (${user.id}, ${hashToken(key)}, 'Old')`
    expect((await auth({ 'x-auth-user': 'ada', 'x-auth-key': md5(key) })).status).toBe(401)
  })

  it('moves Folio’s place to the spine item’s chapter, and gives KOReader its own place back as sent', async () => {
    const ada = await reader('ada')
    const id = await linkedEpub(ada.userId)
    const progress = '/body/DocFragment[4]/body/div/p[5]/text().40'
    const pushed = await push(ada.headers, place(progress, 0.5))
    expect(pushed.status).toBe(200)
    expect(pushed.headers.get('cache-control')).toBe('private, no-store')
    const answer = (await pushed.json()) as { document: string; timestamp: number }
    expect(answer.document).toBe(PARTIAL)
    expect(Math.abs(answer.timestamp - Date.now() / 1000)).toBeLessThan(5)
    expect(await readingPlace(ada.userId)).toEqual({ chapter: 'two', page: 11, device: 'KOReader on Kobo Libra 2' })

    const pulled = await pull(ada.headers, PARTIAL)
    expect(pulled.status).toBe(200)
    expect(pulled.headers.get('cache-control')).toBe('private, no-store')
    expect(await pulled.json()).toEqual({
      document: PARTIAL,
      progress,
      percentage: 0.5,
      device: 'Kobo Libra 2',
      device_id: 'A1B2C3',
      timestamp: answer.timestamp,
    })
    expect((await raw`select ko_device_id from koreader_files where user_book_id = ${id}`)[0]).toEqual({
      ko_device_id: 'A1B2C3',
    })
  })

  it('gives a place read in Folio after the push as the start of its spine item, with its percentage', async () => {
    const ada = await reader('ada')
    await linkedEpub(ada.userId)
    await push(ada.headers, place('/body/DocFragment[4].0', 0.5))
    await raw`
      update reading_places set chapter = 'three', page = 1, at = at + interval '1 second', device = 'Firefox on Linux'
      where user_id = ${ada.userId}`
    expect(await (await pull(ada.headers, PARTIAL)).json()).toEqual({
      document: PARTIAL,
      progress: '/body/DocFragment[5].0',
      percentage: 0.75,
      device: 'Firefox on Linux',
      device_id: 'folio',
      timestamp: expect.any(Number),
    })
  })

  it('keeps KOReader’s place only when it moved Folio’s, so a newer Folio place isn’t passed off as KOReader’s', async () => {
    const ada = await reader('ada')
    const id = await linkedEpub(ada.userId)
    await push(ada.headers, place('/body/DocFragment[4].0', 0.5))
    await raw`update reading_places set at = now() + interval '1 hour' where user_id = ${ada.userId}`
    expect((await push(ada.headers, place('/body/DocFragment[5].0', 0.9))).status).toBe(200)
    expect((await raw`select ko_progress, ko_percentage from koreader_files where user_book_id = ${id}`)[0]).toEqual({
      ko_progress: '/body/DocFragment[4].0',
      ko_percentage: 0.5,
    })
    expect(await readingPlace(ada.userId)).toMatchObject({ chapter: 'two', page: 11 })
  })

  it('has no place to give when Folio’s place names a chapter the book no longer has', async () => {
    const ada = await reader('ada')
    await linkedEpub(ada.userId)
    await push(ada.headers, place('/body/DocFragment[4].0', 0.5))
    await raw`update reading_places set chapter = 'gone', at = at + interval '1 second' where user_id = ${ada.userId}`
    expect(await (await pull(ada.headers, PARTIAL)).json()).toEqual({})
  })

  it('takes a PDF page sent as a number, and gives it back as text', async () => {
    const ada = await reader('ada')
    await linkedPdf(ada.userId)
    expect((await push(ada.headers, { ...place('', 0.5), progress: 101 })).status).toBe(200)
    expect(await (await pull(ada.headers, PARTIAL)).json()).toMatchObject({ progress: '101' })
  })

  it('finds the book by the file name’s digest too, and keeps a PDF’s page within the book', async () => {
    const ada = await reader('ada')
    await linkedPdf(ada.userId)
    expect((await push(ada.headers, place('101', 0.9, NAME))).status).toBe(200)
    expect(await readingPlace(ada.userId)).toMatchObject({ chapter: 'two', page: 11 })
    expect(await (await pull(ada.headers, NAME.toUpperCase())).json()).toMatchObject({
      document: NAME.toUpperCase(),
      progress: '101',
      percentage: 0.9,
    })
  })

  it('says a document isn’t linked, and has no place for it, nor for a linked book never read', async () => {
    const ada = await reader('ada')
    const missing = await push(ada.headers, place('/body/DocFragment[1].0', 0.1, 'f'.repeat(32)))
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ message: 'This book isn’t linked in your Folio library.' })
    expect(await (await pull(ada.headers, 'f'.repeat(32))).json()).toEqual({})
    expect(await (await pull(ada.headers, 'not-a-digest')).json()).toEqual({})
    await linkedEpub(ada.userId)
    expect(await (await pull(ada.headers, PARTIAL)).json()).toEqual({})
  })

  it('never finds another reader’s book, even from the same file', async () => {
    const ada = await reader('ada')
    const bea = await reader('bea')
    await linkedEpub(bea.userId)
    await push(bea.headers, place('/body/DocFragment[4].0', 0.5))
    expect((await push(ada.headers, place('/body/DocFragment[4].0', 0.5))).status).toBe(404)
    expect(await (await pull(ada.headers, PARTIAL)).json()).toEqual({})
    expect(await readingPlace(ada.userId)).toBeUndefined()
  })

  it('refuses a body KOReader wouldn’t send', async () => {
    const ada = await reader('ada')
    await linkedEpub(ada.userId)
    const good = place('/body/DocFragment[4].0', 0.5)
    const bad: unknown[] = [
      { ...good, document: 'not hex' },
      { ...good, progress: 'x'.repeat(2001) },
      { ...good, progress: ['/body/DocFragment[4].0'] },
      { ...good, percentage: 1.5 },
      { ...good, percentage: '0.5' },
      { ...good, device: 'd'.repeat(101) },
      { ...good, device_id: 'd'.repeat(101) },
      { ...good, device_id: undefined },
      { ...good, metadata: 'm'.repeat(9000) },
      'not json',
      [],
    ]
    for (const body of bad) {
      const response = await push(ada.headers, body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 2003 })
    }
    expect(await readingPlace(ada.userId)).toBeUndefined()
  })

  it('answers 429 past 600 requests an hour for one key, with when to try again', async () => {
    const ada = await reader('ada')
    await fillPace('kosync', ada.keyId, KOSYNC_LIMIT.max)
    const limited = await auth(ada.headers)
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    const bea = await reader('bea')
    expect((await auth(bea.headers)).status).toBe(200)
  })

  it('answers 429 to the wrong key after 30 failed sign-ins for one username from one address in 10 minutes', async () => {
    const ada = await reader('ada')
    const bea = await reader('bea')
    const wrong = { ...ada.headers, 'x-auth-key': md5('guess') }
    for (let i = 0; i < KOSYNC_SIGN_IN_LIMIT.max; i++) expect((await auth(wrong, '198.51.100.9')).status).toBe(401)
    const blocked = await auth(wrong, '198.51.100.9')
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await auth(wrong, '198.51.100.10')).status).toBe(401)
    /** The right key still signs in, and another reader at the same address isn't held back. */
    expect((await auth(ada.headers, '198.51.100.9')).status).toBe(200)
    expect((await auth({ ...bea.headers, 'x-auth-key': md5('guess') }, '198.51.100.9')).status).toBe(401)
    expect((await auth(bea.headers, '198.51.100.9')).status).toBe(200)
  })

  it('caps the failures one address can make, whatever usernames it sends, so it can’t fill the database', async () => {
    const ada = await reader('ada')
    const guess = (username: string, ip: string) => auth({ 'x-auth-user': username, 'x-auth-key': md5('guess') }, ip)
    for (let i = 0; i < KOSYNC_SIGN_IN_ADDRESS_LIMIT.max; i++)
      expect((await guess(`name${i}`, '2001:db8:7:7::1')).status).toBe(401)
    /** Another address in the same /64 is the same network, and past the cap a new username gets 429 too. */
    const blocked = await guess('fresh', '2001:db8:7:7::2')
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) await guess(`more${i}`, '2001:db8:7:7::3')
    const [{ count }] = await raw<[{ count: number }]>`select count(*)::int as count from pace_events`
    expect(count).toBe(2 * KOSYNC_SIGN_IN_ADDRESS_LIMIT.max)
    /** The right key still signs in from there, and another network isn't held back. */
    expect((await auth(ada.headers, '2001:db8:7:7::1')).status).toBe(200)
    expect((await guess('fresh', '2001:db8:7:8::1')).status).toBe(401)
  })

  it('doesn’t let one reader’s failures hold back another when the address isn’t known', async () => {
    const ada = await reader('ada')
    const bea = await reader('bea')
    const noAddress = (headers: Record<string, string>) =>
      handleKoreaderAuth(
        viaProxy(new Request(`${origin}/koreader/users/auth`, { headers: { ...KOREADER_HEADERS, ...headers } })),
      )
    for (let i = 0; i < KOSYNC_SIGN_IN_LIMIT.max; i++)
      expect((await noAddress({ ...ada.headers, 'x-auth-key': md5('guess') })).status).toBe(401)
    expect((await noAddress({ ...ada.headers, 'x-auth-key': md5('guess') })).status).toBe(429)
    expect((await noAddress({ ...bea.headers, 'x-auth-key': md5('guess') })).status).toBe(401)
    expect((await noAddress(bea.headers)).status).toBe(200)
  })
})
