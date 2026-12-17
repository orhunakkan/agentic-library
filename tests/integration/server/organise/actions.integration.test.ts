import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { readerAiTarget } from '~/server/ai-call'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleOrganise, organisePage, organiseProgress } from '~/server/organise/actions'
import { answersKey, organiseSettled } from '~/server/organise/run'
import type { SessionUser } from '~/server/sessions'
import { createShelf, listShelves } from '~/server/shelves/store'
import { setAiModel } from '~/server/users'
import { privateBookHref } from '~/shared/content/book-slug'
import type { OrganiseKind } from '~/shared/organise/contract'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, lockWaited, raw } from '../../../support/server/db-test'
import { signedInReader } from '../../../support/server/users'
import { queuedEvents, webhookFor } from '../../../support/server/webhooks'

const db = () => getDb()
const config = getConfig()

vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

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

/** A signed-in reader whose model is their own endpoint's, which the stub is, unless `model` is null. */
async function reader(model: string | null = 'stub-llama') {
  const { user, cookie } = await signedInReader(db())
  if (model) {
    await saveEndpoint(db(), user.id, { baseUrl: stub.base, model, contextTokens: 32_000 })
    await setAiModel(db(), user.id, 'compatible')
  }
  readers.set(cookie, user.id)
  return { userId: user.id, cookie, session: { userId: user.id } as SessionUser }
}

const readers = new Map<string, number>()
const shownBy = async (cookie: string | null) => answersKey(await readerAiTarget(db(), readers.get(cookie ?? '') ?? 0))

/** Posts a form as the page the reader sees sends it: with the model it names, unless `fields` say otherwise. */
const post = async (cookie: string | null, fields: [string, string][]) => {
  const named = fields.some(([name]) => name === 'answers')
  const key = named ? null : await shownBy(cookie)
  const answer = await handleOrganise(
    new Request(`${config.appOrigin}/account/organise`, {
      method: 'POST',
      headers: { origin: config.appOrigin, ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(key === null ? fields : [...fields, ['answers', key]]),
    }),
  )
  return [answer.status, answer.headers.get('location')]
}
const landing = (query: string) => [303, `/account/organise?${query}`]

async function shelf(userId: number, name: string, rules: SmartRules | null = null): Promise<string> {
  const made = await createShelf(db(), userId, { name, key: shelfNameKey(name) }, null, rules)
  if (typeof made === 'string') throw new Error(made)
  return made.id
}

async function highlight(userId: number, tags: string[] = [], exact = 'It is a truth'): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, tags)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 9, ${exact}, '', '', 'yellow', ${tags}) returning id`
  return row?.id ?? ''
}

/** An item of the reader's as a run leaves it, and its id. */
async function item(
  userId: number,
  { book = null, highlight: passage = null }: { book?: string | null; highlight?: string | null },
  names: string[],
  state = names.length > 0 ? 'proposed' : 'settled',
): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into organise_items (user_id, user_book_id, highlight_id, state, names)
    values (${userId}, ${book}, ${passage}, ${state}, ${names}) returning id`
  return row?.id ?? ''
}

const itemOf = async (id: string) => {
  const [row] = await raw<{ state: string; names: string[] }[]>`
    select state, names from organise_items where id = ${id}`
  return row && [row.state, row.names]
}
const shelvesOf = async (userId: number) =>
  (await listShelves(db(), userId)).map((one) => [one.name, one.books.map((book) => book.userBookId)])
const tagsOf = async (id: string) =>
  (await raw<{ tags: string[] }[]>`select tags from highlights where id = ${id}`)[0]?.tags
const chosen = (kind: OrganiseKind, name: string, ids: string[], intent = 'apply'): [string, string][] => [
  ['intent', intent],
  ['kind', kind],
  ['name', name],
  ...ids.map((id): [string, string] => ['item', id]),
]

describe('POST /account/organise', () => {
  it('starts a scope, or one book, and lands on the page it was posted from', async () => {
    const { userId, cookie, session } = await reader()
    const id = await readyEbook(raw, userId, { title: 'Tea' })
    const from = stub.seen.length
    expect((await organisePage(session)).scopes[0]).toEqual({
      scope: 'books',
      count: 1,
      plan: { items: 1, requests: 1, tokens: expect.any(Number) },
    })
    expect(stub.seen).toHaveLength(from)
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['scope', 'books'],
      ]),
    ).toEqual(landing('status=started'))
    await organiseSettled()
    expect(stub.seen).toHaveLength(from + 1)
    expect((await organisePage(session)).groups).toMatchObject([{ kind: 'book', name: 'Stub shelf' }])
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['book', id],
      ]),
    ).toEqual(landing(`book=${id}&status=started`))
    await organiseSettled()
    /** From a book's page, the scope's own button still starts the scope. */
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['scope', 'articles'],
        ['book', id],
      ]),
    ).toEqual(landing(`book=${id}&error=nothing`))
  })

  it('says why nothing was started', async () => {
    const { userId, cookie } = await reader()
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['scope', 'books'],
      ]),
    ).toEqual(landing('error=nothing'))
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['scope', 'repos'],
      ]),
    ).toEqual(landing('error=invalid'))
    expect(await post(cookie, [['intent', 'start']])).toEqual(landing('error=invalid'))
    const { userId: other } = await reader()
    const theirs = await readyEbook(raw, other)
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['book', theirs],
      ]),
    ).toEqual(landing(`book=${theirs}&error=missing`))
    await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    expect(
      await post(cookie, [
        ['intent', 'start'],
        ['scope', 'books'],
      ]),
    ).toEqual(landing('error=busy'))
    const { cookie: keyless } = await reader(null)
    expect(
      await post(keyless, [
        ['intent', 'start'],
        ['scope', 'books'],
      ]),
    ).toEqual(landing('error=no_key'))
  })

  it('sends nothing when the model changed since the page named one, and the next page names the new one', async () => {
    const { userId, cookie, session } = await reader()
    await readyEbook(raw, userId)
    const key = (await organisePage(session)).answers?.key ?? ''
    await saveEndpoint(db(), userId, { baseUrl: stub.base, model: 'another', contextTokens: 32_000 })
    const from = stub.seen.length
    const start: [string, string][] = [
      ['intent', 'start'],
      ['scope', 'books'],
    ]
    expect(await post(cookie, [...start, ['answers', key]])).toEqual(landing('error=model_changed'))
    expect(await post(cookie, [...start, ['answers', '']])).toEqual(landing('error=model_changed'))
    expect(
      await post(cookie, [
        ['intent', 'continue'],
        ['answers', key],
      ]),
    ).toEqual(landing('error=nothing'))
    await organiseSettled()
    expect(stub.seen).toHaveLength(from)
    expect(await post(cookie, start)).toEqual(landing('status=started'))
  })

  it('continues what waits, and stops it', async () => {
    const { userId, cookie, session } = await reader()
    expect(await post(cookie, [['intent', 'continue']])).toEqual(landing('error=nothing'))
    const id = await item(userId, { book: await readyEbook(raw, userId) }, [], 'failed')
    await raw`
      insert into organise_runs (user_id, answers, total, done, problem, retry_at)
      values (${userId}, 'compatible x', 12, 11, 'limited', '2026-12-17T10:00:00Z')`
    expect((await organisePage(session)).run).toEqual({
      state: 'paused',
      done: 11,
      total: 12,
      failed: 1,
      problem: 'limited',
      retryAt: '2026-12-17T10:00:00.000Z',
    })
    expect(await post(cookie, [['intent', 'continue']])).toEqual(landing('status=continued'))
    await organiseSettled()
    expect(await itemOf(id)).toEqual(['proposed', ['Stub shelf']])
    expect((await organisePage(session)).run).toEqual({ state: 'idle' })

    const waiting = await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    await raw`
      update organise_runs set run_id = gen_random_uuid(), leased_until = now() + interval '1 minute', done = 0`
    expect((await organisePage(session)).run).toMatchObject({ state: 'running', done: 0 })
    await raw`update organise_runs set leased_until = now() - interval '1 minute'`
    expect((await organisePage(session)).run).toMatchObject({ state: 'interrupted', problem: null })
    expect(await post(cookie, [['intent', 'stop']])).toEqual(landing('status=stopped'))
    expect(await itemOf(waiting)).toBeUndefined()
    expect(await itemOf(id)).toEqual(['proposed', ['Stub shelf']])
  })

  it('puts the ticked books on the shelf, makes one the reader has none of, and leaves the others', async () => {
    const { userId, cookie } = await reader()
    await shelf(userId, 'History')
    const [first = '', second = ''] = await Promise.all([readyEbook(raw, userId), readyEbook(raw, userId)])
    const a = await item(userId, { book: first }, ['history', 'Trade'])
    const b = await item(userId, { book: second }, ['Trade'])
    expect(await post(cookie, chosen('book', 'HISTORY', [a, b]))).toEqual(landing('status=shelved&count=1'))
    expect(await itemOf(a)).toEqual(['proposed', ['Trade']])
    expect(await shelvesOf(userId)).toEqual([['History', [first]]])
    expect(await post(cookie, [...chosen('book', 'Trade', [b]), ['book', first]])).toEqual(
      landing(`book=${first}&status=shelved&count=1`),
    )
    expect(await itemOf(b)).toEqual(['settled', []])
    expect(await itemOf(a)).toEqual(['proposed', ['Trade']])
    expect(await shelvesOf(userId)).toContainEqual(['Trade', [second]])
    /** Pressed again from a page opened before. */
    expect(await post(cookie, chosen('book', 'Trade', [b]))).toEqual(landing('error=gone'))
    const marked = await raw`select 1 from shelf_books where user_id = ${userId} and filed_by_model`
    expect(marked.count).toBe(0)
  })

  it('tags the ticked highlights as a change by hand does, and counts those that are full', async () => {
    const { userId, cookie } = await reader()
    await webhookFor(userId)
    const open = await highlight(userId)
    const full = await highlight(
      userId,
      Array.from({ length: 10 }, (_, i) => `tag${i}`),
    )
    const a = await item(userId, { highlight: open }, ['wit', 'irony'])
    const b = await item(userId, { highlight: full }, ['wit'])
    expect(await post(cookie, chosen('highlight', 'wit', [a, b]))).toEqual(landing('status=tagged-full&count=1'))
    expect(await tagsOf(open)).toEqual(['wit'])
    expect(await queuedEvents(userId)).toEqual([{ event: 'highlight.updated', subject: open }])
    expect([await itemOf(a), await itemOf(b)]).toEqual([
      ['proposed', ['irony']],
      ['settled', []],
    ])
    expect(await post(cookie, chosen('highlight', 'irony', [a]))).toEqual(landing('status=tagged&count=1'))
    await raw`update organise_items set state = 'proposed', names = '{irony}' where id = ${b}`
    expect(await post(cookie, chosen('highlight', 'irony', [b]))).toEqual(landing('error=full-tags'))
  })

  it('dismisses the ticked suggestions of one name, and files nothing', async () => {
    const { userId, cookie } = await reader()
    const a = await item(userId, { book: await readyEbook(raw, userId) }, ['Trade', 'Tea'])
    const b = await item(userId, { book: await readyEbook(raw, userId) }, ['Trade'])
    expect(await post(cookie, chosen('book', 'Trade', [a], 'dismiss'))).toEqual(landing('status=dismissed&count=1'))
    expect([await itemOf(a), await itemOf(b)]).toEqual([
      ['proposed', ['Tea']],
      ['proposed', ['Trade']],
    ])
    expect(await shelvesOf(userId)).toEqual([])
  })

  it('refuses nothing ticked, another reader’s items, a name not suggested, and a kind that isn’t the item’s', async () => {
    const { userId, cookie } = await reader()
    const { userId: other } = await reader()
    const theirs = await item(other, { book: await readyEbook(raw, other) }, ['Trade'])
    const mine = await item(userId, { book: await readyEbook(raw, userId) }, ['wit'])
    const waiting = await item(userId, { book: await readyEbook(raw, userId) }, ['Trade'], 'waiting')
    for (const intent of ['apply', 'dismiss']) {
      expect(await post(cookie, chosen('book', 'Trade', [], intent))).toEqual(landing('error=none'))
      expect(await post(cookie, chosen('book', 'Trade', ['nope'], intent))).toEqual(landing('error=none'))
      expect(await post(cookie, chosen('book', 'Trade', [theirs, mine, waiting], intent))).toEqual(
        landing('error=gone'),
      )
      expect(await post(cookie, chosen('highlight', 'wit', [mine], intent))).toEqual(landing('error=gone'))
      expect(await post(cookie, chosen('repo' as OrganiseKind, 'wit', [mine], intent))).toEqual(
        landing('error=invalid'),
      )
    }
    expect(await itemOf(theirs)).toEqual(['proposed', ['Trade']])
    expect(await shelvesOf(other)).toEqual([])
  })

  it('keeps the suggestions at a shelf limit, and drops those for a shelf that is smart by now', async () => {
    const { userId, cookie } = await reader()
    const id = await item(userId, { book: await readyEbook(raw, userId) }, ['Trade', 'Done'])
    const filler = await shelf(userId, 'Filler')
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug)
      select ${filler}, ${userId}, 'book-' || g from generate_series(1, ${MAX_SHELF_BOOKS_PER_USER}) g`
    expect(await post(cookie, chosen('book', 'Trade', [id]))).toEqual(landing('error=limit-books'))
    await shelf(userId, 'Done', { statuses: ['finished'] })
    await raw`
      insert into shelves (user_id, name, name_key)
      select ${userId}, 'Shelf ' || g, 'shelf ' || g from generate_series(1, ${MAX_SHELVES_PER_USER - 2}) g`
    expect(await post(cookie, chosen('book', 'Trade', [id]))).toEqual(landing('error=limit-shelves'))
    expect(await itemOf(id)).toEqual(['proposed', ['Trade', 'Done']])
    expect(await post(cookie, chosen('book', 'Done', [id]))).toEqual(landing('error=smart-shelf'))
    expect(await itemOf(id)).toEqual(['proposed', ['Trade']])
  })

  it('forgets what was suggested and settled when cleared, so it can be asked about again, and keeps what waits', async () => {
    const { userId, cookie, session } = await reader()
    const proposed = await item(userId, { book: await readyEbook(raw, userId) }, ['Trade'])
    const settled = await item(userId, { book: await readyEbook(raw, userId) }, [])
    const waiting = await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    expect(await organisePage(session)).toMatchObject({ settled: 1, clearable: true, scopes: [{ count: 0 }, {}, {}] })
    expect(await post(cookie, [['intent', 'clear']])).toEqual(landing('status=cleared'))
    expect([await itemOf(proposed), await itemOf(settled)]).toEqual([undefined, undefined])
    expect(await itemOf(waiting)).toEqual(['waiting', []])
    expect(await organisePage(session)).toMatchObject({ settled: 0, clearable: false, scopes: [{ count: 2 }, {}, {}] })
  })

  it('forgets the run too when cleared with nothing left to go on with, and not while one waits', async () => {
    const { userId, cookie } = await reader()
    const waiting = await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    await raw`insert into organise_runs (user_id, answers, total) values (${userId}, 'compatible x at y', 1)`
    await post(cookie, [['intent', 'clear']])
    expect(await raw`select 1 from organise_runs`).toHaveLength(1)
    await raw`update organise_items set state = 'settled' where id = ${waiting}`
    await post(cookie, [['intent', 'clear']])
    expect(await raw`select 1 from organise_runs`).toHaveLength(0)
  })

  it('sends a signed-out reader to sign in, refuses an unknown form, and says when something broke', async () => {
    expect(await post(null, [['intent', 'clear']])).toEqual([303, '/login?next=%2Faccount%2Forganise'])
    const { userId, cookie } = await reader()
    expect(await post(cookie, [['intent', 'sort']])).toEqual(landing('error=invalid'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await readyEbook(raw, userId)
    await raw`alter table organise_items rename to organise_items_away`
    try {
      expect(
        await post(cookie, [
          ['intent', 'clear'],
          ['book', id],
        ]),
      ).toEqual(landing(`book=${id}&error=unavailable`))
    } finally {
      await raw`alter table organise_items_away rename to organise_items`
    }
  })
})

describe('organiseProgress', () => {
  it('says how the run stands and how many suggestions wait, for a page that asks again', async () => {
    const { userId, session } = await reader()
    expect(await organiseProgress(session)).toEqual({ run: { state: 'idle' }, proposed: 0 })
    await item(userId, { book: await readyEbook(raw, userId) }, ['Trade'])
    await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    await raw`
      insert into organise_runs (user_id, run_id, leased_until, answers, total, done)
      values (${userId}, gen_random_uuid(), now() + interval '1 minute', 'compatible x at y', 2, 1)`
    expect(await organiseProgress(session)).toMatchObject({ run: { state: 'running', done: 1, total: 2 }, proposed: 1 })
  })
})

describe('organisePage', () => {
  it('never says a run waits for the reader when it ended while the page was read', async () => {
    const { userId, session } = await reader()
    const waiting = await item(userId, { book: await readyEbook(raw, userId) }, [], 'waiting')
    await raw`
      insert into organise_runs (user_id, run_id, leased_until, answers, total)
      values (${userId}, gen_random_uuid(), now() + interval '1 minute', 'compatible x at y', 1)`
    const reading = await db().begin(async (tx) => {
      /** Held, so the page waits for the untagged highlights while the run ends. */
      await tx`lock table highlights in access exclusive mode`
      const page = organisePage(session)
      await lockWaited()
      await raw`update organise_items set state = 'proposed', names = '{Trade}' where id = ${waiting}`
      await raw`update organise_runs set run_id = null, leased_until = null, done = 1`
      return { page }
    })
    /** Still going on, as it was when the page began: it asks again, and then sees the end. */
    expect((await reading.page).run).toMatchObject({ state: 'running' })
    expect(await organisePage(session)).toMatchObject({ run: { state: 'idle' }, groups: [{ name: 'Trade' }] })
  })

  it('groups the suggestions by shelf and by tag, most items first, and marks the new ones', async () => {
    const { userId, session } = await reader()
    await shelf(userId, 'History')
    const tea = await readyEbook(raw, userId, { title: 'Tea', author: 'Ada' })
    const article = await readyEbook(raw, userId, { title: 'Ships', articleUrl: 'https://news.test/ships' })
    const passage = await highlight(userId, [], 'A single man in possession of a good fortune')
    await highlight(userId, ['wit'])
    const a = await item(userId, { book: tea }, ['Trade', 'history'])
    const b = await item(userId, { book: article }, ['HISTORY'])
    const c = await item(userId, { highlight: passage }, ['wit', 'money'])
    await raw`update organise_items set created_at = now() - interval '1 hour' where id = ${b}`
    const items = {
      tea: { id: a, text: 'Tea', by: 'Ada' },
      ships: { id: b, text: 'Ships', by: 'news.test' },
      passage: { id: c, text: 'A single man in possession of a good fortune', by: 'Pride and Prejudice' },
    }
    expect((await organisePage(session)).groups).toEqual([
      { kind: 'book', name: 'History', isNew: false, items: [items.tea, items.ships] },
      { kind: 'book', name: 'Trade', isNew: true, items: [items.tea] },
      { kind: 'highlight', name: 'money', isNew: true, items: [items.passage] },
      { kind: 'highlight', name: 'wit', isNew: false, items: [items.passage] },
    ])
  })

  it('leaves out a suggestion that no longer holds: deleted, on the shelf or tagged by now, or for a smart shelf', async () => {
    const { userId, session, cookie } = await reader()
    const history = await shelf(userId, 'History')
    const shelved = await readyEbook(raw, userId)
    const deleted = await readyEbook(raw, userId)
    const tagged = await highlight(userId)
    await item(userId, { book: shelved }, ['History', 'Done'])
    await item(userId, { book: deleted }, ['Trade'])
    await item(userId, { highlight: tagged }, ['wit'])
    expect((await organisePage(session)).groups).toHaveLength(4)
    await shelf(userId, 'Done', { statuses: ['finished'] })
    await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${history}, ${userId}, ${shelved})`
    await raw`delete from user_books where id = ${deleted}`
    await raw`update highlights set tags = '{wit}' where id = ${tagged}`
    /** They still count as kept, so Clear is offered for them. */
    expect(await organisePage(session)).toMatchObject({ groups: [], clearable: true })
    expect(await post(cookie, [['intent', 'clear']])).toEqual(landing('status=cleared'))
  })

  it('names the book it was opened for, when it is the reader’s, and says when it has nothing to suggest', async () => {
    const { userId, session } = await reader()
    const id = await readyEbook(raw, userId, { title: 'Tea' })
    const book = {
      id,
      title: 'Tea',
      href: privateBookHref(id),
      plan: { items: 1, requests: 1, tokens: expect.any(Number) },
    }
    expect((await organisePage(session, id)).book).toEqual({ ...book, settled: false })
    await item(userId, { book: id }, [])
    expect((await organisePage(session, id)).book).toEqual({ ...book, settled: true })
    const { session: other } = await reader()
    expect((await organisePage(other, id)).book).toBeNull()
  })

  it('plans nothing without a model, and says which one answers with one', async () => {
    const { userId, session } = await reader(null)
    await readyEbook(raw, userId)
    await highlight(userId)
    expect(await organisePage(session)).toMatchObject({
      answers: null,
      scopes: [
        { scope: 'books', count: 1, plan: null },
        { scope: 'articles', count: 0, plan: null },
        { scope: 'highlights', count: 1, plan: null },
      ],
      full: false,
    })
    const { session: other } = await reader()
    expect((await organisePage(other)).answers).toEqual({
      provider: 'compatible',
      model: 'stub-llama',
      key: expect.stringMatching(/^[\w-]{16}$/),
    })
  })

  it('plans nothing more once 500 suggestions wait', async () => {
    const { userId, session } = await reader()
    await readyEbook(raw, userId)
    await raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      select ${userId}, 'pride-and-prejudice', 'chapter-1', 1, g, g + 1, 'x', 'yellow' from generate_series(1, 500) g`
    await raw`
      insert into organise_items (user_id, highlight_id, state, names)
      select user_id, id, 'proposed', '{wit}' from highlights where user_id = ${userId}`
    expect(await organisePage(session)).toMatchObject({
      full: true,
      scopes: [{ count: 1, plan: { items: 0, requests: 0, tokens: 0 } }, {}, {}],
    })
  })
})
