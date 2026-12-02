import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { saveKey } from '~/server/api-keys'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { updateHighlight } from '~/server/highlights/store'
import { pushPending } from '~/server/readwise/push'
import {
  readwiseKey,
  readwiseStub,
  resetReadwiseStub,
  STUB_READWISE_KEYS,
  stubReadwiseBatches,
} from '../../../stubs/readwise-stub'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {
  resetReadwiseStub()
})

let users = 0
const newUser = () => testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

/** Readwise's stub, called the way `fetch` is, counting each call. */
function stubFetch() {
  const calls: string[] = []
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input))
    return readwiseStub(new Request(String(input), init))
  }) as typeof fetch
  return { calls, fetchFn }
}

/** A reader with a Readwise token saved, ending with `ending` to pick how the stub answers. */
async function connected(ending = '') {
  const user = await newUser()
  await saveKey(db(), user.id, 'readwise', readwiseKey(ending, String(user.id)))
  return user
}

/** `count` highlights on `book`, made an hour ago and each changed a millisecond after the one before. */
const highlights = (userId: number, count: number, book = 'pride-and-prejudice') =>
  raw<{ id: string }[]>`
    insert into highlights
      (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color, created_at, updated_at)
    select ${userId}, ${book}, 'chapter-1', 1, 0, 9, 'Passage ' || n, 'yellow', now() - interval '1 hour',
      now() - interval '1 hour' + n * interval '1 millisecond'
    from generate_series(1, ${count}) as n
    returning id`

const syncRow = async (userId: number) =>
  (
    await raw<
      {
        sent: number
        sent_through_id: string | null
        sent_through_at: Date | null
        running_since: Date | null
        next_attempt_at: Date | null
        paused: string | null
        last_error: string | null
        last_sent_at: Date | null
      }[]
    >`select * from readwise_sync where user_id = ${userId}`
  )[0]

const sentTexts = () => stubReadwiseBatches().flatMap((batch) => batch.highlights.map((h) => h.text))
const linkOf = (id: string) => `${getConfig().appOrigin}/account/highlights/${id}`
const inSeconds = (seconds: number) => () => new Date(Date.now() + seconds * 1000)

describe('pushPending', () => {
  it('sends a first 250 highlights in three batches, oldest first, and moves the watermark past them', async () => {
    const user = await connected()
    const made = await highlights(user.id, 250)
    const { fetchFn, calls } = stubFetch()
    expect(await pushPending(db(), user.id, { fetch: fetchFn })).toEqual({ outcome: 'sent', sent: 250 })
    expect(stubReadwiseBatches().map((batch) => batch.highlights.length)).toEqual([100, 100, 50])
    expect(calls).toEqual(Array(3).fill(`${getConfig().readwiseApiBase}/api/v2/highlights/`))
    expect(sentTexts()).toEqual(Array.from({ length: 250 }, (_, i) => `Passage ${i + 1}`))
    expect(stubReadwiseBatches()[0]?.key).toBe(readwiseKey('', String(user.id)))
    expect(stubReadwiseBatches()[0]?.highlights[0]).toMatchObject({
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      category: 'books',
      source_type: 'folio',
      highlight_url: linkOf(made[0]?.id ?? ''),
    })
    const row = await syncRow(user.id)
    expect(row).toMatchObject({ sent: 250, sent_through_id: made[249]?.id, running_since: null, last_error: null })
    expect(row?.last_sent_at).toBeInstanceOf(Date)
  })

  it('sends nothing the second time', async () => {
    const user = await connected()
    await highlights(user.id, 3)
    await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })
    const again = stubFetch()
    expect(await pushPending(db(), user.id, { fetch: again.fetchFn })).toEqual({ outcome: 'sent', sent: 0 })
    expect(again.calls).toEqual([])
    expect((await syncRow(user.id))?.sent).toBe(3)
  })

  it('sends an edited note again, by the same link, so Readwise updates the highlight', async () => {
    const user = await connected()
    const [first] = await highlights(user.id, 2)
    await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })
    resetReadwiseStub()
    await updateHighlight(db(), user.id, first?.id ?? '', { note: 'Read this again.' })
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn, now: inSeconds(11) })).toEqual({
      outcome: 'sent',
      sent: 1,
    })
    expect(stubReadwiseBatches().flatMap((batch) => batch.highlights)).toEqual([
      expect.objectContaining({ text: 'Passage 1', note: 'Read this again.', highlight_url: linkOf(first?.id ?? '') }),
    ])
  })

  it('waits for a highlight changed in the last 10 seconds, so one that commits late isn’t passed over', async () => {
    const user = await connected()
    await raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 0, 4, 'Just', 'yellow')`
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'sent', sent: 0 })
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn, now: inSeconds(11) })).toEqual({
      outcome: 'sent',
      sent: 1,
    })
  })

  it('pauses when Readwise refuses the token, and doesn’t ask again', async () => {
    const user = await connected(STUB_READWISE_KEYS.rejected)
    await highlights(user.id, 2)
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({
      outcome: 'key_rejected',
      sent: 0,
    })
    expect(await syncRow(user.id)).toMatchObject({ paused: 'key_rejected', sent_through_id: null, running_since: null })
    const again = stubFetch()
    expect(await pushPending(db(), user.id, { fetch: again.fetchFn })).toEqual({ outcome: 'paused', sent: 0 })
    expect(again.calls).toEqual([])
  })

  it('waits as long as a 429 asks, then tries again', async () => {
    const user = await connected(STUB_READWISE_KEYS.busy)
    await highlights(user.id, 2)
    const before = Date.now()
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'busy', sent: 0 })
    const row = await syncRow(user.id)
    expect(row?.last_error).toBe('busy')
    expect(row?.next_attempt_at?.getTime()).toBeGreaterThanOrEqual(before + 119_000)
    expect(row?.next_attempt_at?.getTime()).toBeLessThanOrEqual(Date.now() + 121_000)

    const waiting = stubFetch()
    expect(await pushPending(db(), user.id, { fetch: waiting.fetchFn })).toEqual({ outcome: 'waiting', sent: 0 })
    expect(waiting.calls).toEqual([])
    const later = stubFetch()
    expect(await pushPending(db(), user.id, { fetch: later.fetchFn, now: inSeconds(125) })).toEqual({
      outcome: 'busy',
      sent: 0,
    })
    expect(later.calls).toHaveLength(1)
  })

  it('leaves the watermark where it was when Readwise is down, and waits 15 minutes', async () => {
    const user = await connected()
    await highlights(user.id, 150)
    await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })
    const through = (await syncRow(user.id))?.sent_through_id
    await raw`delete from api_keys where user_id = ${user.id}`
    await saveKey(db(), user.id, 'readwise', readwiseKey(STUB_READWISE_KEYS.down, String(user.id)))
    await raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color, updated_at)
      values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 0, 5, 'Later', 'yellow', now() - interval '1 minute')`
    const before = Date.now()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({
      outcome: 'unavailable',
      sent: 0,
    })
    const logged = errors.mock.calls.join(' ')
    errors.mockRestore()
    expect(logged).toContain('Readwise answered 502')
    expect(logged).not.toContain(readwiseKey(STUB_READWISE_KEYS.down, String(user.id)))
    const row = await syncRow(user.id)
    expect(row).toMatchObject({ sent: 150, sent_through_id: through, last_error: 'unavailable', running_since: null })
    expect(row?.next_attempt_at?.getTime()).toBeGreaterThanOrEqual(before + 15 * 60_000 - 1000)
  })

  it('counts a network error as Readwise being down', async () => {
    const user = await connected()
    await highlights(user.id, 1)
    const failing = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await pushPending(db(), user.id, { fetch: failing })).toEqual({ outcome: 'unavailable', sent: 0 })
    errors.mockRestore()
    expect((await syncRow(user.id))?.last_error).toBe('unavailable')
  })

  it('sends each highlight once when two pushes run at once', async () => {
    const user = await connected()
    await highlights(user.id, 120)
    const results = await Promise.all([
      pushPending(db(), user.id, { fetch: stubFetch().fetchFn }),
      pushPending(db(), user.id, { fetch: stubFetch().fetchFn }),
    ])
    expect(results.map((r) => r.sent).sort((a, b) => a - b)).toEqual([0, 120])
    const links = stubReadwiseBatches().flatMap((batch) => batch.highlights.map((h) => h.highlight_url))
    expect(links).toHaveLength(120)
    expect(new Set(links).size).toBe(120)
  })

  it('takes over a lease left by a push that died more than 5 minutes ago, and no sooner', async () => {
    const user = await connected()
    await highlights(user.id, 1)
    await raw`insert into readwise_sync (user_id, running_since) values (${user.id}, now() - interval '1 minute')`
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'running', sent: 0 })
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn, now: inSeconds(5 * 60) })).toEqual({
      outcome: 'sent',
      sent: 1,
    })
  })

  it('never sends another reader’s highlights', async () => {
    const alice = await connected()
    const bob = await newUser()
    await highlights(alice.id, 2)
    await highlights(bob.id, 3)
    await pushPending(db(), alice.id, { fetch: stubFetch().fetchFn })
    expect(sentTexts()).toEqual(['Passage 1', 'Passage 2'])
    expect(await pushPending(db(), bob.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'no_key', sent: 0 })
    expect(stubReadwiseBatches()).toHaveLength(1)
  })

  it('sends a highlight on a book the reader can no longer open with its text and no place, beside the rest', async () => {
    const user = await connected()
    await highlights(user.id, 1, 'a-book-since-removed')
    await highlights(user.id, 1)
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'sent', sent: 2 })
    const [gone, kept] = stubReadwiseBatches()[0]?.highlights ?? []
    expect(gone).toMatchObject({ text: 'Passage 1', title: 'A book no longer in the library' })
    expect(gone).not.toHaveProperty('location')
    expect(kept).toMatchObject({ text: 'Passage 1', title: 'Pride and Prejudice' })
  })

  it('files a highlight in a saved article under articles, with the article’s address', async () => {
    const user = await connected()
    const [article] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url)
      values (${user.id}, 'Saved', 'A. Writer', 'en', 1, 'ready', now(), 'https://news.test/a') returning id`
    await raw`insert into user_book_chapters (book_id, position, slug, title, pages)
      values (${article?.id ?? ''}, 0, 'article', 'Saved', ${raw.json(['<p>news of the day</p>'])})`
    await raw`
      insert into highlights (user_id, user_book_id, chapter, page, start_offset, end_offset, exact, color, updated_at)
      values (${user.id}, ${article?.id ?? ''}, 'article', 1, 0, 4, 'news', 'yellow', now() - interval '1 minute')`
    expect(await pushPending(db(), user.id, { fetch: stubFetch().fetchFn })).toEqual({ outcome: 'sent', sent: 1 })
    expect(stubReadwiseBatches()[0]?.highlights[0]).toMatchObject({
      text: 'news',
      title: 'Saved',
      author: 'A. Writer',
      category: 'articles',
      source_url: 'https://news.test/a',
      location: 1,
      location_type: 'order',
    })
  })
})
