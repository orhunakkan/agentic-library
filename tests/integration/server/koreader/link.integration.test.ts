import { afterAll, describe, expect } from 'vitest'
import { sessionCookieName } from '~/server/auth'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { fileFor, findByDigest } from '~/server/koreader/files'
import { handleKoreaderLink, koreaderState } from '~/server/koreader/link'
import { createOpdsKey } from '~/server/opds/keys'
import { hashToken, newOpdsKey, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = sessionCookieName()
const PARTIAL = '0123456789abcdef0123456789abcdef'
const NAME = 'fedcba9876543210fedcba9876543210'
const TITLES = ['One', 'Two', 'Three']

let accounts = 0
async function signedIn() {
  const user = await testUser(getDb(), `reader${++accounts}`, null, 'member')
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { userId: user.id, cookie: `${cookieName}=${token}` }
}

function link(id: string, body: unknown, cookie: string | null): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin }
  if (cookie) headers.cookie = cookie
  return handleKoreaderLink(
    new Request(`${origin}/account/books/${id}/koreader`, { method: 'POST', headers, body: JSON.stringify(body) }),
    id,
  )
}

const epub = (fields: Record<string, unknown> = {}) => ({
  partialMd5: PARTIAL,
  nameMd5: NAME,
  format: 'epub',
  fragments: [0, 0, null, 1, 2],
  chapters: TITLES,
  ...fields,
})

describe('POST /account/books/<id>/koreader', () => {
  it('links an EPUB with its digests and spine map, found by either digest', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    const response = await link(id, epub(), ada.cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const answer = (await response.json()) as { linked: boolean; at: string }
    expect(answer.linked).toBe(true)
    expect(Number.isNaN(Date.parse(answer.at))).toBe(false)

    const file = await fileFor(getDb(), ada.userId, id)
    expect(file).toMatchObject({
      bookId: id,
      partialMd5: PARTIAL,
      nameMd5: NAME,
      format: 'epub',
      fragments: [0, 0, null, 1, 2],
      pdfPages: null,
      ko: null,
    })
    expect((await findByDigest(getDb(), ada.userId, PARTIAL))?.bookId).toBe(id)
    expect((await findByDigest(getDb(), ada.userId, NAME))?.bookId).toBe(id)
    expect(await findByDigest(getDb(), ada.userId, 'f'.repeat(32))).toBeNull()
  })

  it('links a PDF with its page count and no map', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    const response = await link(id, { partialMd5: PARTIAL, nameMd5: NAME, format: 'pdf', pdfPages: 240 }, ada.cookie)
    expect(response.status).toBe(200)
    expect(await fileFor(getDb(), ada.userId, id)).toMatchObject({ format: 'pdf', fragments: null, pdfPages: 240 })
  })

  it('stores no map when the chapters it was made against aren’t the book’s, or an entry is past its chapters', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    await link(id, epub({ chapters: ['One', 'Three', 'Two'] }), ada.cookie)
    expect((await fileFor(getDb(), ada.userId, id))?.fragments).toBeNull()
    await link(id, epub({ chapters: ['One', 'Two'] }), ada.cookie)
    expect((await fileFor(getDb(), ada.userId, id))?.fragments).toBeNull()
    await link(id, epub({ chapters: undefined }), ada.cookie)
    expect((await fileFor(getDb(), ada.userId, id))?.fragments).toBeNull()
    await link(id, epub({ fragments: [0, 3] }), ada.cookie)
    expect((await fileFor(getDb(), ada.userId, id))?.fragments).toBeNull()
    await link(id, epub({ fragments: [0, 2] }), ada.cookie)
    expect((await fileFor(getDb(), ada.userId, id))?.fragments).toEqual([0, 2])
  })

  it('answers 404 for another reader’s book, an article, an audiobook, a book still uploading or no book', async () => {
    const ada = await signedIn()
    const bea = await signedIn()
    const theirs = await readyEbook(raw, bea.userId)
    const article = await readyEbook(raw, ada.userId, { articleUrl: 'https://example.com/post' })
    const audiobook = await readyAudiobook(raw, ada.userId)
    const uploading = await readyEbook(raw, ada.userId, { uploading: true })
    for (const id of [theirs, article, audiobook, uploading, '00000000-0000-4000-8000-000000000000', 'nope']) {
      const response = await link(id, epub(), ada.cookie)
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'not_found' })
    }
    expect(await raw`select 1 from koreader_files`).toHaveLength(0)
  })

  it('refuses a body that isn’t a link or an unlink, and a reader who isn’t signed in', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    const bad = [
      epub({ partialMd5: 'ABCDEF0123456789ABCDEF0123456789' }),
      epub({ nameMd5: 'x' }),
      epub({ format: 'mobi' }),
      epub({ fragments: [0, -1] }),
      epub({ fragments: [0.5] }),
      epub({ fragments: Array.from({ length: 5001 }, () => 0) }),
      epub({ chapters: [1, 2] }),
      { partialMd5: PARTIAL, nameMd5: NAME, format: 'pdf', pdfPages: 0 },
      { partialMd5: PARTIAL, nameMd5: NAME, format: 'pdf', pdfPages: 2001 },
      epub({ extra: true }),
      { unlink: false },
      [],
    ]
    for (const body of bad) expect((await link(id, body, ada.cookie)).status).toBe(400)
    expect((await link(id, epub(), null)).status).toBe(401)
    expect(await raw`select 1 from koreader_files`).toHaveLength(0)
  })

  it('links again by replacing the row, which clears the last KOReader place', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    await link(id, epub(), ada.cookie)
    await raw`
      update koreader_files set ko_progress = '/body/DocFragment[2].0', ko_percentage = 0.4, ko_device_id = 'abc',
        ko_at = now()`
    await link(id, epub({ partialMd5: 'a'.repeat(32) }), ada.cookie)
    const file = await fileFor(getDb(), ada.userId, id)
    expect(file).toMatchObject({ partialMd5: 'a'.repeat(32), ko: null })
  })

  it('unlinks, and unlinking a book with no file still answers', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    await link(id, epub(), ada.cookie)
    const response = await link(id, { unlink: true }, ada.cookie)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ linked: false })
    expect(await fileFor(getDb(), ada.userId, id)).toBeNull()
    expect((await link(id, { unlink: true }, ada.cookie)).status).toBe(200)
  })

  it('finds the most recently linked of two books imported from the same file', async () => {
    const ada = await signedIn()
    const first = await readyEbook(raw, ada.userId, { chapters: TITLES })
    const second = await readyEbook(raw, ada.userId, { chapters: TITLES })
    await link(first, epub(), ada.cookie)
    await link(second, epub(), ada.cookie)
    await raw`update koreader_files set linked_at = now() - interval '1 day' where user_book_id = ${first}`
    expect((await findByDigest(getDb(), ada.userId, PARTIAL))?.bookId).toBe(second)
    const bea = await signedIn()
    expect(await findByDigest(getDb(), bea.userId, PARTIAL)).toBeNull()
  })

  it('goes with the book, and with the account', async () => {
    const ada = await signedIn()
    const kept = await readyEbook(raw, ada.userId, { chapters: TITLES })
    const deleted = await readyEbook(raw, ada.userId, { chapters: TITLES })
    await link(kept, epub(), ada.cookie)
    await link(deleted, epub(), ada.cookie)
    await raw`delete from user_books where id = ${deleted}`
    expect((await raw`select user_book_id from koreader_files`).map((r) => r.user_book_id)).toEqual([kept])
    await raw`delete from users where id = ${ada.userId}`
    expect(await raw`select 1 from koreader_files`).toHaveLength(0)
  })
})

describe('koreaderState', () => {
  it('shows the KOReader block only to a reader with a key that can sync, saying whether the book is linked', async () => {
    const ada = await signedIn()
    const id = await readyEbook(raw, ada.userId, { chapters: TITLES })
    expect(await koreaderState(getDb(), ada.userId, id)).toEqual({ enabled: false, linked: false, at: null })

    await createOpdsKey(getDb(), { userId: ada.userId, keyHash: hashToken(newOpdsKey()), name: 'OPDS only' })
    expect(await koreaderState(getDb(), ada.userId, id)).toEqual({ enabled: false, linked: false, at: null })

    await createOpdsKey(getDb(), {
      userId: ada.userId,
      keyHash: hashToken(newOpdsKey()),
      syncHash: hashToken(newOpdsKey()),
      name: 'Kobo',
    })
    expect(await koreaderState(getDb(), ada.userId, id)).toEqual({ enabled: true, linked: false, at: null })

    await link(id, epub(), ada.cookie)
    expect(await koreaderState(getDb(), ada.userId, id)).toEqual({
      enabled: true,
      linked: true,
      at: expect.any(String),
    })

    await raw`update opds_keys set last_used_at = now() - interval '200 days'`
    expect(await koreaderState(getDb(), ada.userId, id)).toMatchObject({ enabled: false, linked: true })
  })
})
