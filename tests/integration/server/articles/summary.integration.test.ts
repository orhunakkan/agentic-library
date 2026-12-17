import { afterAll, afterEach, beforeAll, describe, expect, vi } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { runSummary, scheduleSummary, summariesSettled } from '~/server/articles/summary'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { ARTICLE_SUMMARY_LIMIT } from '~/server/rate-limit'
import { createShelf } from '~/server/shelves/store'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { setAiModel } from '~/server/users'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { anthropicKey, anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { newReader } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig()

let stub: CompatibleStub
beforeAll(async () => {
  stub = await startCompatibleStub()
})
afterEach(async () => {
  await summariesSettled()
  config.aiEndpointPrivate = false
})
afterAll(async () => {
  await stub.close()
  await closeDb()
})

/** A fetch to the Anthropic stub that counts the calls made through it. */
function counting() {
  const calls = { count: 0 }
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.count++
    return anthropicStub(new Request(input, init))
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

/** A reader with a Claude key, unless `key` is null, and the setting on, unless `on` is false. */
async function reader({ key = anthropicKey() as string | null, on = true } = {}) {
  const user = await newReader(db())
  if (key) await saveKey(db(), user.id, 'anthropic', key)
  if (on) await raw`update users set summarise_articles = true where id = ${user.id}`
  return user
}

let articles = 0
/** Saves an article for the reader straight through the store, so nothing schedules its summary. */
async function savedArticle(userId: number, title = 'A long read') {
  const book = { title, author: 'news.test', language: 'en', chapterCount: 1, details: NO_DETAILS }
  const url = `https://news.test/${++articles}`
  const started = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS, { url })
  if (!started.ok) throw new Error('refused')
  const pages = ['<p>One two three.</p><p>Four five.</p>']
  await storeChapter(db(), userId, started.id, 0, { title, pages }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, started.id, null)).toBe('ok')
  return started.id
}

const rowOf = async (id: string) =>
  (
    await raw`
      select summary, summary_model, suggested_shelves, summary_state, summary_leased_until
      from user_books where id = ${id}`
  )[0]

const audits = (userId: number) => raw<{ detail: Record<string, unknown> }[]>`
  select detail from audit_events where event = 'article.summarised' and user_id = ${userId} order by at, id`

const NOTHING_WRITTEN = { summary: null, summary_model: null, suggested_shelves: [], summary_leased_until: null }

describe('runSummary', () => {
  it('stores the summary and the shelves of a saved article, and audits one use with its tokens', async () => {
    const user = await reader()
    await setAiModel(db(), user.id, 'claude-sonnet-5-5')
    await createShelf(db(), user.id, { name: 'History', key: 'history' }, null)
    await createShelf(db(), user.id, { name: 'Another', key: 'another' }, null, {})
    const id = await savedArticle(user.id)
    const { calls, fetch } = counting()
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('summarised')
    expect(await rowOf(id)).toEqual({
      summary: 'Stub summary of “A long read”.',
      summary_model: 'claude-sonnet-5-5',
      suggested_shelves: ['History', 'Stub shelf'],
      summary_state: null,
      summary_leased_until: null,
    })
    expect(calls.count).toBe(1)
    expect(await audits(user.id)).toEqual([
      { detail: { id, model: 'claude-sonnet-5-5', inputTokens: 1_600, outputTokens: 20 } },
    ])
  })

  it('sends nothing for an article saved with the setting off, or already summarised', async () => {
    const user = await reader({ on: false })
    const id = await savedArticle(user.id)
    const { calls, fetch } = counting()
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('not_claimed')
    await raw`update user_books set summary_state = 'pending' where id = ${id}`
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('summarised')
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('not_claimed')
    expect(calls.count).toBe(1)
    expect(await audits(user.id)).toHaveLength(1)
  })

  it('calls once when two run at once', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    const { calls, fetch } = counting()
    const outcomes = await Promise.all([1, 2].map(() => runSummary(db(), user.id, id, { fetch })))
    expect(outcomes.sort()).toEqual(['not_claimed', 'summarised'])
    expect(calls.count).toBe(1)
  })

  it('leaves an article another run holds, and takes over once its lease has run out', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    const { calls, fetch } = counting()
    await raw`update user_books set summary_leased_until = now() + interval '1 minute' where id = ${id}`
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('not_claimed')
    await raw`update user_books set summary_leased_until = now() - interval '1 second' where id = ${id}`
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('summarised')
    expect(calls.count).toBe(1)
  })

  it('writes nothing over an article another run has taken over', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await raw`update user_books set summary_leased_until = now() + interval '1 hour' where id = ${id}`
      return anthropicStub(new Request(input, init))
    }) as typeof globalThis.fetch
    await runSummary(db(), user.id, id, { fetch })
    expect(await rowOf(id)).toMatchObject({ summary: null, summary_state: 'pending' })
  })

  it('holds the article for longer than its call may take', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    let held = 0
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const [row] = await raw<{ ms: number }[]>`
        select extract(epoch from summary_leased_until - now())::float8 * 1000 as ms from user_books where id = ${id}`
      held = row?.ms ?? 0
      return anthropicStub(new Request(input, init))
    }) as typeof globalThis.fetch
    await runSummary(db(), user.id, id, { fetch })
    const longest = Math.max(...timeout.mock.calls.map(([ms]) => ms))
    expect(longest).toBe(5 * 60_000)
    expect(held).toBeGreaterThan(longest)
  })

  it('says no_key for a reader with neither a key nor an endpoint, without taking a unit', async () => {
    const user = await reader({ key: null })
    const id = await savedArticle(user.id)
    expect(await runSummary(db(), user.id, id)).toBe('no_key')
    expect(await rowOf(id)).toEqual({ ...NOTHING_WRITTEN, summary_state: 'no_key' })
    expect(await audits(user.id)).toEqual([])
  })

  it('says limited past the hour’s summaries, without a call', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    await spend(db(), user.id, 'article-summary', ARTICLE_SUMMARY_LIMIT.max)
    const { calls, fetch } = counting()
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('limited')
    expect(await rowOf(id)).toEqual({ ...NOTHING_WRITTEN, summary_state: 'limited' })
    expect(calls.count).toBe(0)
  })

  it('says failed when the model does, and audits the error', async () => {
    const user = await reader({ key: anthropicKey(STUB_KEYS.rejected) })
    const id = await savedArticle(user.id)
    const { fetch } = counting()
    expect(await runSummary(db(), user.id, id, { fetch })).toBe('failed')
    expect(await rowOf(id)).toEqual({ ...NOTHING_WRITTEN, summary_state: 'failed' })
    expect((await audits(user.id))[0]?.detail).toMatchObject({ id, error: 'key_rejected', inputTokens: 0 })
  })

  it('says failed, and logs why, when something breaks on the way: an article with no text, or a key it can’t open', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = await reader()
    const empty = await savedArticle(user.id)
    await raw`update user_book_chapters set pages = '[]'::jsonb where book_id = ${empty}`
    expect(await runSummary(db(), user.id, empty)).toBe('failed')
    expect(logged.mock.calls.flat().join('\n')).toContain('The article has no text')

    const locked = await savedArticle(user.id)
    await raw`update api_keys set kek_id = 99 where user_id = ${user.id}`
    expect(await runSummary(db(), user.id, locked)).toBe('failed')
    expect((await audits(user.id)).map((row) => row.detail.error)).toEqual(['failed', 'failed'])
  })

  it('keeps a summary that was paid for when the audit can’t be written, so it isn’t asked for again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = await reader()
    const id = await savedArticle(user.id)
    const { fetch } = counting()
    await raw`alter table audit_events add constraint test_no_tokens check (not (detail ? 'inputTokens'))`
    try {
      expect(await runSummary(db(), user.id, id, { fetch })).toBe('summarised')
    } finally {
      await raw`alter table audit_events drop constraint test_no_tokens`
    }
    expect(await rowOf(id)).toMatchObject({ summary: 'Stub summary of “A long read”.', summary_state: null })
  })

  it('keeps the summary, the suggestions and the tokens of an article that can’t be filed, and logs why', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = await reader()
    await raw`update users set file_articles = true where id = ${user.id}`
    await createShelf(db(), user.id, { name: 'History', key: 'history' }, null)
    const id = await savedArticle(user.id)
    const { fetch } = counting()
    await raw`alter table shelf_books add constraint test_no_filing check (not filed_by_model)`
    try {
      expect(await runSummary(db(), user.id, id, { fetch })).toBe('summarised')
    } finally {
      await raw`alter table shelf_books drop constraint test_no_filing`
    }
    expect(logged.mock.calls.flat().join('\n')).toContain('article filing')
    expect(await rowOf(id)).toMatchObject({
      summary: 'Stub summary of “A long read”.',
      suggested_shelves: ['History', 'Stub shelf'],
      summary_state: null,
    })
    expect((await audits(user.id))[0]?.detail).toMatchObject({ inputTokens: 1_600, outputTokens: 20 })
  })

  it('summarises no book, and no other reader’s article', async () => {
    const user = await reader()
    const other = await reader()
    const theirs = await savedArticle(other.id)
    const { calls, fetch } = counting()
    expect(await runSummary(db(), user.id, theirs, { fetch })).toBe('not_claimed')
    await raw`update user_books set article_url = null where id = ${theirs}`
    expect(await runSummary(db(), other.id, theirs, { fetch })).toBe('not_claimed')
    expect(calls.count).toBe(0)
  })
})

describe('scheduleSummary', () => {
  it('writes the summary with the reader’s own endpoint, after the caller has gone on', async () => {
    config.aiEndpointPrivate = true
    const user = await reader({ key: null })
    await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 8_000 })
    await setAiModel(db(), user.id, 'compatible')
    const id = await savedArticle(user.id)
    scheduleSummary(user.id, id)
    expect(await rowOf(id)).toMatchObject({ summary: null })
    await summariesSettled()
    expect(await rowOf(id)).toMatchObject({ summary_model: 'stub-llama', suggested_shelves: ['Stub shelf'] })
  })
})

describe('scheduleSummary for several articles', () => {
  it('writes one reader’s one after another, each held only on its turn, past one that breaks', async () => {
    config.aiEndpointPrivate = true
    const user = await reader({ key: null })
    await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 8_000 })
    await setAiModel(db(), user.id, 'compatible')
    const ids = [
      await savedArticle(user.id, 'One'),
      await savedArticle(user.id, 'Two'),
      await savedArticle(user.id, 'Three'),
    ]
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await raw`update user_book_chapters set pages = '[]'::jsonb where book_id = ${ids[0] as string}`
    for (const id of ids) scheduleSummary(user.id, id)
    let most = 0
    let waiting = 3
    while (waiting > 0) {
      const [row] = await raw<{ held: number; waiting: number }[]>`
        select count(summary_leased_until)::int as held, count(*)::int as waiting
        from user_books where summary_state = 'pending'`
      most = Math.max(most, row?.held ?? 0)
      waiting = row?.waiting ?? 0
    }
    expect(most).toBe(1)
    await summariesSettled()
    const rows = await raw<{ summary: string | null }[]>`select summary from user_books order by created_at`
    expect(rows.map((row) => row.summary)).toEqual([null, 'Stub summary of “Two”.', 'Stub summary of “Three”.'])
  })
})

describe('the table', () => {
  it('checks the summary’s length, the shelves’ count and the state', async () => {
    const user = await reader()
    const id = await savedArticle(user.id)
    await expect(raw`update user_books set summary = '' where id = ${id}`).rejects.toThrow(/check/)
    await expect(raw`update user_books set summary = ${'x'.repeat(1_501)} where id = ${id}`).rejects.toThrow(/check/)
    await expect(raw`update user_books set summary_state = 'done' where id = ${id}`).rejects.toThrow(/check/)
    await expect(
      raw`update user_books set suggested_shelves = ${['1', '2', '3', '4', '5', '6']}::text[] where id = ${id}`,
    ).rejects.toThrow(/check/)
    await raw`update user_books set summary = ${'🙂'.repeat(1_500)} where id = ${id}`
  })
})
