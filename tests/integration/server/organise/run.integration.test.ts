import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { readerAiTarget } from '~/server/ai-call'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { BOOK_CHARS, bookDigest } from '~/server/organise/digest'
import { namesFor } from '~/server/organise/names'
import {
  answersKey,
  continueRun,
  organiseSettled,
  runOrganise,
  scheduleOrganise,
  startRun,
  stopRun,
  sweepOrganise,
} from '~/server/organise/run'
import { ORGANISE_LIMIT } from '~/server/rate-limit'
import { createShelf } from '~/server/shelves/store'
import { setAiModel } from '~/server/users'
import { MAX_PROPOSED } from '~/shared/organise/contract'
import { shelfNameKey } from '~/shared/shelves/shelves'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { anthropicKey, anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { ORGANISE_JUNK } from '../../../stubs/prompt-stub'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { newReader } from '../../../support/server/users'

/** The real digests, through a mock, so a test can act while a run reads its books. */
vi.mock('~/server/organise/digest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/organise/digest')>()
  return { ...actual, bookDigest: vi.fn(actual.bookDigest) }
})

const db = () => getDb()
const config = getConfig()

let stub: CompatibleStub
beforeAll(async () => {
  stub = await startCompatibleStub()
})
beforeEach(() => {
  config.aiEndpointPrivate = true
})
afterEach(async () => {
  await organiseSettled()
  config.aiEndpointPrivate = false
})
afterAll(async () => {
  await stub.close()
  await closeDb()
})

/** A fetch to the Anthropic stub that keeps each message sent through it, and runs `during` while it waits. */
function capturing(during: () => Promise<unknown> = async () => {}) {
  const sent: string[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const body = (await request.clone().json()) as { messages: [{ content: [{ text: string }] }] }
    sent.push(body.messages[0].content[0].text)
    await during()
    return anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

/** A reader with a Claude key, unless `key` is null. */
async function reader(key: string | null = anthropicKey()): Promise<number> {
  const user = await newReader(db())
  if (key) await saveKey(db(), user.id, 'anthropic', key)
  return user.id
}

async function shelf(userId: number, name: string, rules: SmartRules | null = null): Promise<string> {
  const made = await createShelf(db(), userId, { name, key: shelfNameKey(name) }, null, rules)
  if (typeof made === 'string') throw new Error(made)
  return made.id
}

/** Books titled "Book 1" to "Book n", the first one the newest. */
async function books(userId: number, count: number, title = 'Book'): Promise<string[]> {
  const ids: string[] = []
  for (let n = 1; n <= count; n++) {
    const id = await readyEbook(raw, userId, { title: `${title} ${n}` })
    await raw`update user_books set ready_at = now() - ${n} * interval '1 minute' where id = ${id}`
    ids.push(id)
  }
  return ids
}

async function highlights(userId: number, count: number, exact = 'It is a truth', tags: string[] = []) {
  const rows = await raw<{ id: string }[]>`
    insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color,
      tags, created_at)
    select ${userId}, 'pride-and-prejudice', 'chapter-1', 1, g, g + 9, ${exact} || ' ' || g, '', '', 'yellow', ${tags},
      now() - g * interval '1 minute'
    from generate_series(1, ${count}) g returning id`
  return rows.map((row) => row.id)
}

/** The model the reader's page names, as its forms post it back. */
const shownTo = async (userId: number) => answersKey(await readerAiTarget(db(), userId))
const start = async (userId: number, what: Parameters<typeof startRun>[2]) =>
  startRun(db(), userId, what, await shownTo(userId))
const goOn = async (userId: number) => continueRun(db(), userId, await shownTo(userId))

async function begin(userId: number, what: Parameters<typeof startRun>[2]): Promise<string> {
  const started = await start(userId, what)
  if (typeof started === 'string') throw new Error(started)
  return started.runId
}

const items = async (userId: number) =>
  (
    await raw<{ subject: string; state: string; names: string[] }[]>`
      select coalesce(user_book_id, highlight_id) as subject, state, names from organise_items
      where user_id = ${userId} order by created_at desc, id`
  ).map(({ subject, state, names }) => [subject, state, names])
const states = async (userId: number) => (await items(userId)).map(([, state]) => state)
const runOf = async (userId: number) => {
  const [run] = await raw`
    select run_id is not null as going, total, done, problem, retry_at from organise_runs where user_id = ${userId}`
  return run
}
const audits = async (userId: number) =>
  (
    await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'library.organised' and user_id = ${userId} order by id`
  ).map((row) => row.detail)
const titles = (message: string) => [...message.matchAll(/^Title: (.*)$/gm)].map((match) => match[1])

const ENDED = { going: false, problem: null, retry_at: null }

describe('a run', () => {
  it('suggests shelves for books and audiobooks on none, ten to a request, newest first, and files nothing', async () => {
    const userId = await reader()
    await setAiModel(db(), userId, 'claude-sonnet-5-5')
    const history = await shelf(userId, 'History')
    await shelf(userId, 'Finished', { statuses: ['finished'] })
    const ids = await books(userId, 12)
    const audiobook = await readyAudiobook(raw, userId)
    const shelved = await readyEbook(raw, userId, { title: 'Shelved' })
    await raw`
      insert into shelf_books (shelf_id, user_id, user_book_id) values (${history}, ${userId}, ${shelved})`
    await readyEbook(raw, userId, { title: 'An article', articleUrl: 'https://news.test/1' })
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })

    expect(sent).toHaveLength(2)
    expect(titles(sent[0] ?? '')).toEqual(['Heard', ...Array.from({ length: 9 }, (_, i) => `Book ${i + 1}`)])
    expect(titles(sent[1] ?? '')).toEqual(['Book 10', 'Book 11', 'Book 12'])
    expect(sent[0]).toContain('<shelves>\n<name>History</name>\n</shelves>')
    /** The second request knows the name the first one made. */
    expect(sent[1]).toContain('<name>Stub shelf</name>')
    expect(await items(userId)).toEqual([
      [audiobook, 'proposed', ['History', 'Stub shelf']],
      ...ids.map((id, i) => [id, 'proposed', i === 9 ? ['History', 'Stub shelf'] : ['History']]),
    ])
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 13, done: 13 })
    expect((await raw`select 1 from shelf_books where user_id = ${userId}`).count).toBe(1)
    const spent = { kind: 'book', model: 'claude-sonnet-5-5', inputTokens: 1_600, outputTokens: 20 }
    expect(await audits(userId)).toEqual([
      { ...spent, items: 10 },
      { ...spent, items: 3 },
    ])
  })

  it('suggests shelves for articles, archived or not, and leaves those their own card asks about', async () => {
    const userId = await reader()
    const article = (title: string) => readyEbook(raw, userId, { title, articleUrl: `https://news.test/${title}` })
    const plain = await article('plain')
    const archived = await article('archived')
    await raw`update user_books set archived_at = now(), ready_at = now() - interval '1 day' where id = ${archived}`
    await raw`update user_books set suggested_shelves = '{Trade}' where id = ${await article('asked')}`
    await raw`update user_books set summary_state = 'pending' where id = ${await article('pending')}`
    await books(userId, 1)
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'articles' }), { fetch })
    expect(sent.map(titles)).toEqual([['plain', 'archived']])
    expect(await items(userId)).toEqual([
      [plain, 'proposed', ['Stub shelf']],
      [archived, 'settled', []],
    ])
  })

  it('suggests tags for highlights with none, 25 to a request, and tags nothing', async () => {
    const userId = await reader()
    await highlights(userId, 1, 'Tagged', ['wit'])
    const ids = await highlights(userId, 30)
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'highlights' }), { fetch })
    expect(sent.map((message) => message.match(/<item /g)?.length)).toEqual([25, 5])
    expect(sent[0]).toContain('<tags>\n<name>wit</name>\n</tags>')
    expect(sent[0]).toContain(
      '<item n="1">\nPassage: It is a truth 1\nBook: Pride and Prejudice, by Jane Austen\n</item>',
    )
    const found = await items(userId)
    expect(found.map(([id]) => id)).toEqual(ids)
    expect(found[0]).toEqual([ids[0], 'proposed', ['wit', 'stubtag']])
    expect(found[1]).toEqual([ids[1], 'proposed', ['wit']])
    expect((await raw`select 1 from highlights where user_id = ${userId} and tags <> '{}'`).count).toBe(1)
    expect((await audits(userId))[0]).toMatchObject({ kind: 'highlight', items: 25 })
  })

  it('keeps what had nothing to suggest settled, so the next start passes it over', async () => {
    const userId = await reader()
    const [first, second] = await books(userId, 2)
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), capturing())
    expect(await items(userId)).toEqual([
      [first, 'proposed', ['Stub shelf']],
      [second, 'settled', []],
    ])
    expect(await start(userId, { scope: 'books' })).toBe('nothing')
  })

  it('asks about one book by itself, on a shelf or not, and replaces what was suggested for it', async () => {
    const userId = await reader()
    const history = await shelf(userId, 'History')
    const [id = '', other = ''] = await books(userId, 2)
    await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${history}, ${userId}, ${id})`
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { book: id }), { fetch })
    /** The stub names History too, which the book is on. */
    expect(await items(userId)).toEqual([[id, 'proposed', ['Stub shelf']]])
    await runOrganise(db(), userId, await begin(userId, { book: id }), { fetch })
    expect(await items(userId)).toEqual([[id, 'proposed', ['Stub shelf']]])
    expect(sent.map(titles)).toEqual([['Book 1'], ['Book 1']])
    expect(await runOf(userId)).toMatchObject({ total: 1, done: 1 })
    await runOrganise(db(), userId, await begin(userId, { book: other }), { fetch })
    expect(await items(userId)).toContainEqual([other, 'proposed', ['History', 'Stub shelf']])
  })

  it('sends an endpoint as many items as fit its context, in at most 20 requests a press', async () => {
    const userId = await reader(null)
    await saveEndpoint(db(), userId, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 4_000 })
    await setAiModel(db(), userId, 'compatible')
    await books(userId, 22)
    const from = stub.seen.length
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }))
    expect(stub.seen.length - from).toBe(20)
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 20, done: 20 })
  })

  it('stops at 20 requests when fewer items fit than when it started, and leaves the rest unsorted', async () => {
    const userId = await reader(null)
    await saveEndpoint(db(), userId, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 8_000 })
    await setAiModel(db(), userId, 'compatible')
    await books(userId, 45)
    const runId = await begin(userId, { scope: 'books' })
    const taken = (await items(userId)).length
    expect(taken).toBeGreaterThan(20)
    await raw`update ai_endpoints set context_tokens = 4000 where user_id = ${userId}`
    const from = stub.seen.length
    await runOrganise(db(), userId, runId)
    expect(stub.seen.length - from).toBe(20)
    expect(await items(userId)).toHaveLength(20)
    expect(await runOf(userId)).toEqual({ ...ENDED, total: taken, done: 20 })
  })

  it('holds its lease for longer than a request may take', async () => {
    const userId = await reader()
    await books(userId, 1)
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    let held = 0
    const { fetch } = capturing(async () => {
      const [run] = await raw<{ ms: number }[]>`
        select extract(epoch from leased_until - now())::float8 * 1000 as ms from organise_runs`
      held = run?.ms ?? 0
    })
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    const longest = Math.max(...timeout.mock.calls.map(([ms]) => ms))
    expect(longest).toBe(5 * 60_000)
    expect(held).toBeGreaterThan(longest)
  })
})

describe('startRun', () => {
  it('says why it can’t: no model, nothing to sort, a book that isn’t the reader’s, or too much to look at', async () => {
    const keyless = await reader(null)
    await books(keyless, 1)
    expect(await start(keyless, { scope: 'books' })).toBe('no_key')
    const userId = await reader()
    expect(await start(userId, { scope: 'books' })).toBe('nothing')
    const [theirs = ''] = await books(keyless, 1)
    const uploading = await readyEbook(raw, userId, { uploading: true })
    for (const book of [theirs, uploading, 'nope', 'pride-and-prejudice'])
      expect(await start(userId, { book })).toBe('missing')
    const [mine = ''] = await books(userId, 1)
    await highlights(userId, MAX_PROPOSED)
    await raw`
      insert into organise_items (user_id, highlight_id, state, names)
      select user_id, id, 'proposed', '{wit}' from highlights where user_id = ${userId}`
    expect(await start(userId, { scope: 'books' })).toBe('review')
    expect(await start(userId, { book: mine })).toBe('review')
    expect(await runOf(userId)).toBeUndefined()
    /** With room for one, a start takes one. */
    await raw`delete from organise_items where id = (select id from organise_items limit 1)`
    await books(userId, 1)
    await begin(userId, { scope: 'books' })
    expect(await runOf(userId)).toMatchObject({ total: 1 })
  })

  it('refuses, as continuing does, when the model isn’t the one the page named', async () => {
    const userId = await reader()
    await books(userId, 1)
    const shown = await shownTo(userId)
    await setAiModel(db(), userId, 'claude-haiku-5-5')
    expect(await startRun(db(), userId, { scope: 'books' }, shown)).toBe('model_changed')
    expect(await startRun(db(), userId, { scope: 'books' }, '')).toBe('model_changed')
    expect(await items(userId)).toEqual([])
    await begin(userId, { scope: 'books' })
    await raw`update organise_runs set leased_until = now() - interval '1 second'`
    expect(await continueRun(db(), userId, shown)).toBe('model_changed')
    expect(await goOn(userId)).toEqual({ runId: expect.any(String) })
  })

  it('is busy while a run goes on, and while items wait or failed', async () => {
    const userId = await reader()
    const [id = ''] = await books(userId, 1)
    const runId = await begin(userId, { scope: 'books' })
    expect(await start(userId, { scope: 'highlights' })).toBe('busy')
    expect(await start(userId, { book: id })).toBe('busy')
    await raw`update organise_runs set run_id = null, leased_until = null where run_id = ${runId}`
    expect(await start(userId, { book: id })).toBe('busy')
    await raw`update organise_items set state = 'failed'`
    expect(await start(userId, { scope: 'books' })).toBe('busy')
    await raw`update organise_items set state = 'proposed', names = '{Trade}'`
    expect(await start(userId, { book: id })).toEqual({ runId: expect.any(String) })
  })

  it('begins one run when two are started at once, or continued at once', async () => {
    const userId = await reader()
    await books(userId, 3)
    const started = await Promise.all([1, 2].map(() => start(userId, { scope: 'books' })))
    expect(started.filter((result) => result === 'busy')).toHaveLength(1)
    expect(await items(userId)).toHaveLength(3)
    await raw`update organise_runs set leased_until = now() - interval '1 second'`
    const continued = await Promise.all([1, 2].map(() => goOn(userId)))
    expect(continued.filter((result) => result === 'busy')).toHaveLength(1)
  })
})

describe('a run that doesn’t go through', () => {
  it('makes no further request once another has taken it over, nor stores the answer on its way', async () => {
    const userId = await reader()
    await books(userId, 12)
    const { sent, fetch } = capturing(async () => {
      await raw`update organise_runs set run_id = gen_random_uuid()`
    })
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toHaveLength(1)
    expect(new Set(await states(userId))).toEqual(new Set(['waiting']))
    expect(await runOf(userId)).toMatchObject({ going: true, done: 0 })
    /** The request was paid for, so its tokens are recorded all the same. */
    expect(await audits(userId)).toMatchObject([{ inputTokens: 1_600 }])
  })

  it('drops the answer on its way when it is stopped, and keeps what it suggested before', async () => {
    const userId = await reader()
    await books(userId, 12)
    let requests = 0
    const { sent, fetch } = capturing(async () => {
      if (++requests === 2) expect(await stopRun(db(), userId)).toBe(true)
    })
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toHaveLength(2)
    expect(await items(userId)).toHaveLength(10)
    expect(await states(userId)).not.toContain('waiting')
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 12, done: 10 })
    expect(await stopRun(db(), userId)).toBe(false)
  })

  /** Runs `act` once, while the run reads the first book it is about to send. */
  function whileReading(act: () => Promise<unknown>) {
    const read = vi.mocked(bookDigest).getMockImplementation()
    if (!read) throw new Error('no digest to wrap')
    vi.mocked(bookDigest).mockImplementationOnce(async (...args) => {
      await act()
      return read(...args)
    })
  }

  it('sends nothing more once it is stopped while it reads the books to send', async () => {
    const userId = await reader()
    await books(userId, 2)
    whileReading(() => stopRun(db(), userId))
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toEqual([])
    expect(await items(userId)).toEqual([])
  })

  it('leaves another run’s items to it when it was stopped and that one started while it read', async () => {
    const userId = await reader()
    await books(userId, 2)
    let second = ''
    whileReading(async () => {
      await stopRun(db(), userId)
      second = await begin(userId, { scope: 'books' })
    })
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toEqual([])
    expect(await runOf(userId)).toMatchObject({ going: true, done: 0 })
    await runOrganise(db(), userId, second, { fetch })
    expect(sent).toHaveLength(1)
  })

  it('sends nothing to a model chosen while it reads, or to the one before', async () => {
    const userId = await reader()
    await books(userId, 1)
    whileReading(() => setAiModel(db(), userId, 'claude-haiku-5-5'))
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toEqual([])
    expect(await runOf(userId)).toMatchObject({ going: false, problem: 'model_changed' })
    expect(await states(userId)).toEqual(['waiting'])
  })

  it('reads no book at the hour’s limit', async () => {
    const userId = await reader()
    await books(userId, 2)
    await spend(db(), userId, 'organise', ORGANISE_LIMIT.max)
    vi.mocked(bookDigest).mockClear()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), capturing())
    expect(bookDigest).not.toHaveBeenCalled()
    expect(await runOf(userId)).toMatchObject({ problem: 'limited', retry_at: expect.any(Date) })
  })

  it('ends, not waits, when its last request was the hour’s last', async () => {
    const userId = await reader()
    await books(userId, 1)
    await spend(db(), userId, 'organise', ORGANISE_LIMIT.max - 1)
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), capturing())
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 1, done: 1 })
  })

  it('waits at the hour’s limit, with when to go on, and goes on when continued', async () => {
    const userId = await reader()
    await books(userId, 12)
    await spend(db(), userId, 'organise', ORGANISE_LIMIT.max - 1)
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toHaveLength(1)
    expect(await runOf(userId)).toEqual({
      going: false,
      problem: 'limited',
      retry_at: expect.any(Date),
      total: 12,
      done: 10,
    })
    await raw`update audit_events set at = at - interval '2 hours'`
    const continued = await goOn(userId)
    if (typeof continued === 'string') throw new Error(continued)
    expect(await runOf(userId)).toMatchObject({ going: true, problem: null, retry_at: null })
    await runOrganise(db(), userId, continued.runId, { fetch })
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 12, done: 12 })
    expect(sent).toHaveLength(2)
  })

  it('waits with the model’s error, its batch still to do', async () => {
    const userId = await reader(anthropicKey(STUB_KEYS.rejected))
    await books(userId, 1)
    const { fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(await runOf(userId)).toEqual({ ...ENDED, problem: 'key_rejected', total: 1, done: 0 })
    expect(await states(userId)).toEqual(['waiting'])
    expect(await audits(userId)).toMatchObject([{ error: 'key_rejected', inputTokens: 0 }])
  })

  it('waits when the model changed or went, and continues only with one, the new one', async () => {
    const userId = await reader()
    await books(userId, 1)
    const { sent, fetch } = capturing()
    const runId = await begin(userId, { scope: 'books' })
    await setAiModel(db(), userId, 'claude-haiku-5-5')
    await runOrganise(db(), userId, runId, { fetch })
    expect(await runOf(userId)).toMatchObject({ going: false, problem: 'model_changed' })
    await raw`delete from api_keys`
    expect(await goOn(userId)).toBe('no_key')
    await saveKey(db(), userId, 'anthropic', anthropicKey())
    const continued = await goOn(userId)
    if (typeof continued === 'string') throw new Error(continued)
    await raw`delete from api_keys`
    await runOrganise(db(), userId, continued.runId, { fetch })
    expect(await runOf(userId)).toMatchObject({ problem: 'no_key' })
    expect(sent).toEqual([])
  })

  it('waits as failed, and logs why, when something breaks on the way', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const userId = await reader()
    await books(userId, 1)
    await raw`update api_keys set kek_id = 99`
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }))
    expect(await runOf(userId)).toMatchObject({ going: false, problem: 'failed' })
    expect(logged).toHaveBeenCalled()
  })

  it('sets aside a batch it can’t read and goes on, and tries it again when continued', async () => {
    const userId = await reader()
    const [junk = ''] = await books(userId, 11)
    await raw`update user_books set title = ${ORGANISE_JUNK} where id = ${junk}`
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toHaveLength(2)
    expect((await states(userId)).sort()).toEqual([...Array(10).fill('failed'), 'proposed'])
    /** It went through everything, so there is no reason to show but what it couldn't sort. */
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 11, done: 1 })
    expect(await audits(userId)).toMatchObject([{ error: 'bad_format', inputTokens: 1_600 }, { items: 1 }])
    await raw`update user_books set title = 'Readable' where id = ${junk}`
    const continued = await goOn(userId)
    if (typeof continued === 'string') throw new Error(continued)
    await runOrganise(db(), userId, continued.runId, { fetch })
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 11, done: 11 })
    expect(await states(userId)).not.toContain('failed')
  })

  it('waits after two batches in a row it can’t read, a declined one among them', async () => {
    const userId = await reader(anthropicKey(STUB_KEYS.refusal))
    await books(userId, 21)
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect(sent).toHaveLength(2)
    expect(await runOf(userId)).toEqual({ ...ENDED, problem: 'bad_format', total: 21, done: 0 })
    expect((await states(userId)).filter((state) => state === 'failed')).toHaveLength(20)
    expect((await audits(userId)).map((detail) => detail.error)).toEqual(['declined', 'declined'])
  })

  it('goes on without a book or highlight deleted meanwhile', async () => {
    const userId = await reader()
    const [gone = '', kept] = await books(userId, 2)
    const { fetch } = capturing(() => raw`delete from user_books where id = ${gone}`)
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), { fetch })
    expect((await items(userId)).map(([id]) => id)).toEqual([kept])
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 2, done: 2 })
    const [lost = ''] = await highlights(userId, 1)
    await runOrganise(db(), userId, await begin(userId, { scope: 'highlights' }), {
      fetch: capturing(() => raw`delete from highlights where id = ${lost}`).fetch,
    })
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 1, done: 1 })
  })

  it('settles an item it can’t read without sending it', async () => {
    const userId = await reader()
    const [gone = ''] = await books(userId, 11)
    const runId = await begin(userId, { scope: 'books' })
    await raw`update user_books set status = 'uploading' where id = ${gone}`
    const { sent, fetch } = capturing()
    await runOrganise(db(), userId, runId, { fetch })
    expect(sent.map((message) => titles(message).length)).toEqual([9, 1])
    expect((await items(userId))[0]).toEqual([gone, 'settled', []])
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 11, done: 11 })
  })
})

describe('continueRun', () => {
  it('has nothing to go on with when there was no run, or it went through', async () => {
    const userId = await reader()
    expect(await goOn(userId)).toBe('nothing')
    await books(userId, 1)
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), capturing())
    expect(await goOn(userId)).toBe('nothing')
  })
})

describe('namesFor', () => {
  it('counts the new names in open suggestions as known, and allows ten new shelves at most', async () => {
    const userId = await reader()
    await shelf(userId, 'History')
    const ids = await books(userId, 9)
    for (const [i, id] of ids.entries())
      await raw`
        insert into organise_items (user_id, user_book_id, state, names)
        values (${userId}, ${id}, 'proposed', ${[`New ${i}`, 'history']})`
    const names = await namesFor(db(), userId, 'book')
    expect(names.sent).toEqual(['History', ...ids.map((_, i) => `New ${i}`)])
    const bookId = ids[0] ?? ''
    expect(names.pick(['Tenth', 'Eleventh', 'new 3'], { bookId })).toEqual(['Tenth', 'New 3'])
    expect(names.pick(['Eleventh', 'tenth'], { bookId })).toEqual(['Tenth'])
  })

  it('never suggests more new shelves than the reader may still make', async () => {
    const userId = await reader()
    await raw`
      insert into shelves (user_id, name, name_key)
      select ${userId}, 'Shelf ' || g, 'shelf ' || g from generate_series(1, 49) g`
    const [bookId = ''] = await books(userId, 1)
    const names = await namesFor(db(), userId, 'book')
    expect(names.pick(['One', 'Shelf 1'], { bookId })).toEqual(['One', 'Shelf 1'])
    expect(names.pick(['Two', 'Shelf 1'], { bookId })).toEqual(['Shelf 1'])
  })

  it('knows every tag the reader has, though it sends only the fifty used most', async () => {
    const userId = await reader()
    for (let i = 0; i < 60; i++) await highlights(userId, i < 40 ? 2 : 1, 'Tagged', [`tag${i}`])
    const names = await namesFor(db(), userId, 'highlight')
    expect(names.sent).toHaveLength(50)
    expect(names.sent).not.toContain('tag59')
    expect(names.pick(['tag59', 'tag58', 'tag57'], { tags: [] })).toEqual(['tag59', 'tag58', 'tag57'])
  })

  it('leaves out the tags a highlight has, and allows fifteen new ones at most', async () => {
    const userId = await reader()
    await highlights(userId, 1, 'Tagged', ['wit'])
    const names = await namesFor(db(), userId, 'highlight')
    expect(names.pick(['Wit', 'irony'], { tags: ['wit'] })).toEqual(['irony'])
    for (let i = 2; i <= 15; i++) expect(names.pick([`new${i}`], { tags: [] })).toEqual([`new${i}`])
    expect(names.pick(['new16', 'irony'], { tags: [] })).toEqual(['irony'])
  })
})

describe('bookDigest', () => {
  it('gives a book’s description, chapters and the opening of its text, past the front matter', async () => {
    const userId = await reader()
    const id = await readyEbook(raw, userId, {
      title: 'Tea',
      chapters: ['Preface', 'Ships'],
      pages: [['<p>Thanks.</p>'], [`<p>Tea came by sea.</p><p>${'word '.repeat(500)}</p>`]],
    })
    await raw`update user_books set description = 'How tea came.' where id = ${id}`
    const digest = (await bookDigest(db(), userId, id)) ?? ''
    expect(digest).toMatch(
      /^Title: Tea\nAuthor: Ada\nLanguage: en\nDescription: How tea came\.\nChapters: Preface; Ships\nOpening: Tea came by sea\./,
    )
    expect(digest.length).toBeLessThanOrEqual(BOOK_CHARS)
    expect(await bookDigest(db(), (await newReader(db())).id, id)).toBeNull()
  })

  it('gives an article’s site and text, or its summary once it has one', async () => {
    const userId = await reader()
    const id = await readyEbook(raw, userId, {
      title: 'Tea',
      articleUrl: 'https://www.news.test/tea',
      pages: [['<p>Tea was dear.</p>']],
    })
    expect(await bookDigest(db(), userId, id)).toBe('Title: Tea\nSite: news.test\nLanguage: en\nOpening: Tea was dear.')
    await raw`update user_books set summary = 'It says tea was dear.' where id = ${id}`
    expect(await bookDigest(db(), userId, id)).toBe(
      'Title: Tea\nSite: news.test\nLanguage: en\nSummary: It says tea was dear.',
    )
  })

  it('gives an audiobook’s description and chapter titles', async () => {
    const userId = await reader()
    const id = await readyAudiobook(raw, userId)
    expect(await bookDigest(db(), userId, id)).toBe(
      'Title: Heard\nAuthor: Ada\nLanguage: en\nChapters: Chapter 1; Chapter 2',
    )
  })
})

describe('scheduleOrganise', () => {
  it('goes through a run in this process, on the reader’s own endpoint', async () => {
    const userId = await reader(null)
    await saveEndpoint(db(), userId, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 32_000 })
    await setAiModel(db(), userId, 'compatible')
    await books(userId, 1)
    scheduleOrganise(userId, await begin(userId, { scope: 'books' }))
    await organiseSettled()
    expect(await runOf(userId)).toEqual({ ...ENDED, total: 1, done: 1 })
  })
})

describe('sweepOrganise', () => {
  it('deletes items past 30 days, and runs with no items that nothing is working on', async () => {
    const userId = await reader()
    const [old = '', recent] = await books(userId, 2)
    await runOrganise(db(), userId, await begin(userId, { scope: 'books' }), capturing())
    await raw`update organise_items set created_at = now() - interval '31 days' where user_book_id = ${old}`
    await sweepOrganise(db())
    expect((await items(userId)).map(([id]) => id)).toEqual([recent])
    expect(await runOf(userId)).toBeDefined()
    await raw`delete from organise_items`
    await raw`update organise_runs set run_id = gen_random_uuid(), leased_until = now() + interval '1 minute'`
    await sweepOrganise(db())
    expect(await runOf(userId)).toBeDefined()
    await raw`update organise_runs set leased_until = now() - interval '1 minute'`
    await sweepOrganise(db())
    expect(await runOf(userId)).toBeUndefined()
  })
})
