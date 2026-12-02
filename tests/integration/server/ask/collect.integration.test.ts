import { afterAll, describe, expect } from 'vitest'
import { saveKey } from '~/server/api-keys'
import { askForAgent } from '~/server/ask/collect'
import { openTextBook } from '~/server/books/book'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { ASK_LIMIT } from '~/server/rate-limit'
import { saveBatch } from '~/server/sync/store'
import { setAiModel } from '~/server/users'
import { privateBookSlug } from '~/shared/content/book-slug'
import { anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { openAiKey, openAiStub } from '../../../stubs/openai-stub'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const origin = getConfig().appOrigin
const TOKEN_ID = '00000000-0000-4000-8000-000000000041'
const QUESTION = 'Why is Mr. Darcy so proud at the assembly?'
const key = (ending = '0000') => `sk-ant-test-valid-${'x'.repeat(16)}${ending}`

/** The bodies sent to the provider, so a test can check what of the book went out. */
function stubbed() {
  const sent: string[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    sent.push(await request.clone().text())
    return request.url.startsWith(getConfig().openAiApiBase) ? openAiStub(request) : anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

let readers = 0
async function reader({ withKey = key() as string | null } = {}) {
  const user = await testUser(db(), `agent-reader-${++readers}`, PASSWORD_HASH, 'member')
  if (withKey) await saveKey(db(), user.id, 'anthropic', withKey)
  return user
}

async function placeAt(userId: number, book: string, chapter: string, page: number) {
  await saveBatch(db(), userId, 'Phone', {
    reading: [{ ref: refFor(book), chapter, page, at: Date.now() }],
    listening: [],
    settings: null,
  })
}

const ask = (userId: number, slug: string, fetch: typeof globalThis.fetch, over: { question?: string } = {}) =>
  askForAgent(db(), userId, {
    slug,
    question: over.question ?? QUESTION,
    signal: new AbortController().signal,
    ip: null,
    tokenId: TOKEN_ID,
    fetch,
  })

const asked = (userId: number) =>
  raw<{ detail: Record<string, unknown> }[]>`
    select detail from audit_events where event = 'book.asked' and user_id = ${userId} order by id`

describe('askForAgent', () => {
  it('answers on the reader’s key with the book only up to their saved place, and cites pages with absolute links', async () => {
    const user = await reader()
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-3', 2)
    const { sent, fetch } = stubbed()
    const answer = await ask(user.id, 'pride-and-prejudice', fetch)
    expect(answer).toEqual({
      ok: true,
      text: expect.stringMatching(/^I can see \d+ pages of the book\. Your page says so\.\n\nFor example:/),
      citations: [
        {
          label: 'Ch. 3 · p. 2',
          url: `${origin}/read/pride-and-prejudice/chapter-3/2`,
          citedText: expect.any(String),
        },
      ],
    })
    const pages = (await (await openTextBook(null, null, 'pride-and-prejudice'))?.pages()) ?? []
    const atPlace = pages.find((page) => page.chapterSlug === 'chapter-3' && page.page === 2)
    const nextPage = pages.find((page) => page.chapterSlug === 'chapter-3' && page.page === 3)
    const nextChapter = pages.find((page) => page.chapterSlug === 'chapter-4' && page.page === 1)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain(JSON.stringify(atPlace?.text.slice(0, 60)).slice(1, -1))
    expect(nextPage).toBeDefined()
    for (const later of [nextPage, nextChapter])
      expect(sent[0]).not.toContain(JSON.stringify(later?.text.slice(0, 60)).slice(1, -1))
    expect(Number(/I can see (\d+) pages/.exec(answer.ok ? answer.text : '')?.[1])).toBeLessThan(216)
  })

  it('records book.asked with via: mcp and the token’s id, never the whole book, and settles it', async () => {
    const user = await reader()
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    await ask(user.id, 'pride-and-prejudice', stubbed().fetch)
    const [row] = await asked(user.id)
    expect(row?.detail).toMatchObject({
      book: 'pride-and-prejudice',
      via: 'mcp',
      tokenId: TOKEN_ID,
      wholeBook: false,
      highlights: 0,
      action: null,
      model: 'claude-opus-5-5',
      stop: 'end_turn',
    })
    expect(JSON.stringify(row?.detail)).not.toContain('proud')
  })

  it('refuses with no_place when the reader has no saved place in the book, before any call or quota', async () => {
    const user = await reader()
    await placeAt(user.id, 'the-prophet', 'chapter-1', 1)
    const { sent, fetch } = stubbed()
    expect(await ask(user.id, 'pride-and-prejudice', fetch)).toEqual({ ok: false, refusal: 'no_place', provider: null })
    expect(sent).toEqual([])
    expect(await asked(user.id)).toEqual([])
  })

  it('refuses with no_place when the saved place is no page the book has', async () => {
    const user = await reader()
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-999', 1)
    expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch)).toMatchObject({ ok: false, refusal: 'no_place' })
  })

  it('refuses with no_key, naming the provider the chosen model needs', async () => {
    const user = await reader({ withKey: null })
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch)).toEqual({
      ok: false,
      refusal: 'no_key',
      provider: 'anthropic',
    })
    await setAiModel(db(), user.id, 'gpt-6-luna')
    expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch)).toMatchObject({ provider: 'openai' })
  })

  it('refuses with limit and when to try again once the hour’s 60 questions are spent', async () => {
    const user = await reader()
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    await spend(db(), user.id, 'ask', ASK_LIMIT.max)
    const answer = await ask(user.id, 'pride-and-prejudice', stubbed().fetch)
    expect(answer).toMatchObject({ ok: false, refusal: 'limit', provider: 'anthropic' })
    const wait = (answer.ok === false && answer.retryAt ? answer.retryAt.getTime() : 0) - Date.now()
    expect(wait).toBeGreaterThan(59 * 60_000)
  })

  it('answers through GPT on the reader’s OpenAI key, with no citations', async () => {
    const user = await reader({ withKey: null })
    await saveKey(db(), user.id, 'openai', openAiKey())
    await setAiModel(db(), user.id, 'gpt-6-luna')
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch)).toEqual({
      ok: true,
      text: expect.stringMatching(/^GPT can see 1 pages of the book\./),
      citations: [],
    })
  })

  it('answers the provider’s failure as its code, and the quota is still spent', async () => {
    const user = await reader({ withKey: key(STUB_KEYS.rejected) })
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch)).toEqual({
      ok: false,
      refusal: 'key_rejected',
      provider: 'anthropic',
    })
    expect((await asked(user.id))[0]?.detail).toMatchObject({ error: 'key_rejected', via: 'mcp' })
  })

  it('refuses a blank question or one over 2,000 characters as invalid', async () => {
    const user = await reader()
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    for (const question of ['   ', 'x'.repeat(2_001)])
      expect(await ask(user.id, 'pride-and-prejudice', stubbed().fetch, { question })).toMatchObject({
        ok: false,
        refusal: 'invalid',
      })
  })

  it('refuses with not_found for another reader’s book, and for an audiobook', async () => {
    const user = await reader()
    const other = await reader()
    const theirs = privateBookSlug(await readyEbook(raw, other.id))
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    for (const slug of [theirs, audio])
      expect(await ask(user.id, slug, stubbed().fetch)).toEqual({ ok: false, refusal: 'not_found', provider: null })
  })

  it('stops the upstream call when the signal aborts', async () => {
    const user = await reader({ withKey: key(STUB_KEYS.slow) })
    await placeAt(user.id, 'pride-and-prejudice', 'chapter-1', 1)
    const stop = new AbortController()
    const answer = askForAgent(db(), user.id, {
      slug: 'pride-and-prejudice',
      question: QUESTION,
      signal: stop.signal,
      ip: null,
      tokenId: TOKEN_ID,
      fetch: stubbed().fetch,
    })
    setTimeout(() => stop.abort(), 100)
    expect(await answer).toEqual({ ok: false, refusal: 'failed', provider: 'anthropic' })
    expect((await asked(user.id))[0]?.detail).toMatchObject({ error: 'stopped' })
  })
})
