import { afterAll, afterEach, beforeAll, describe, expect } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { type Config, getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { XRAY_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { setAiModel } from '~/server/users'
import { handleXray } from '~/server/xray/actions'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { XrayMentionsAnswer, XrayState } from '~/shared/xray/contract'
import { BUILD_CHAPTERS_PER_REQUEST, MENTIONS_MAX } from '~/shared/xray/limits'
import { anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { openAiKey, openAiStub } from '../../../stubs/openai-stub'
import { XRAY_JUNK } from '../../../stubs/prompt-stub'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const config: Config = getConfig()
const origin = config.appOrigin
const cookieName = config.cookieSecure ? '__Host-session' : 'session'
const claudeKey = (ending = '0000') => `sk-ant-test-valid-${'x'.repeat(16)}${ending}`

type Sent = { url: string; body: Record<string, unknown> }

/** A fetch to the Anthropic and OpenAI stubs that keeps each body it sends. */
function capturing() {
  const sent: Sent[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST')
      sent.push({ url: request.url, body: JSON.parse(await request.clone().text()) as Record<string, unknown> })
    return request.url.startsWith(config.openAiApiBase) ? openAiStub(request) : anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch, text: () => JSON.stringify(sent.map((s) => s.body)) }
}

let users = 0
async function reader({ withKey = claudeKey() as string | null } = {}) {
  const user = await testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  if (withKey) await saveKey(db(), user.id, 'anthropic', withKey)
  return { user, cookie: `${cookieName}=${token}` }
}

const TITLES = ['One', 'Two', 'Three', 'Four', 'Five']

/**
 * Imports a private book of five chapters, "One" to "Five", each of two pages. Page 1 of chapter N says "Text of
 * chapter N." and names Elizabeth; page 2 names Hope, and Darcy in chapters 1 and 3. `extra` adds to a chapter's
 * first page.
 */
async function importNovel(userId: number, extra: Record<number, string> = {}) {
  const start = await startImport(
    db(),
    userId,
    { title: 'Novel', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: TITLES.length },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  for (const [i, title] of TITLES.entries()) {
    const n = i + 1
    const pages = [
      `<p>Text of chapter ${n}. Elizabeth Bennet walked to Netherfield. ${extra[n] ?? ''}</p>`,
      `<p>Hope came on page two of chapter ${n}.${n % 2 ? ' Mr. Darcy bowed.' : ''}</p>`,
    ]
    await storeChapter(db(), userId, start.id, i, { title, pages }, DEFAULT_LIMITS)
  }
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return { id: start.id, slug: privateBookSlug(start.id) }
}

/** The reader on page `page` of chapter `chapter`, counted from 1. */
const at = (chapter: number, page = 1) => ({ chapter: (TITLES[chapter - 1] as string).toLowerCase(), page })

function post(slug: string, cookie: string | null, body: unknown, fetch?: typeof globalThis.fetch) {
  return handleXray(
    new Request(`${origin}/account/xray/${slug}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
    slug,
    { fetch },
  )
}

async function state(response: Response): Promise<XrayState> {
  expect(response.status).toBe(200)
  return (await response.json()) as XrayState
}

const names = (s: XrayState) => s.entries.map((e) => e.name)

describe('POST /account/xray/<book>', () => {
  it('builds the finished chapters on the reader’s key with Haiku, and never sends the chapter they are in', async () => {
    const { user, cookie } = await reader()
    await setAiModel(db(), user.id, 'claude-opus-5-5')
    const book = await importNovel(user.id)
    const before = await state(await post(book.slug, cookie, { position: at(3, 2), action: 'view' }))
    expect(before).toMatchObject({
      entries: [],
      built: [],
      missing: [0, 1],
      chapter: 2,
      canBuild: true,
      stopped: null,
      estimate: { chapters: 2, provider: 'anthropic', model: 'claude-haiku-5-5', modelName: 'Claude Haiku 5.5' },
    })
    expect(before.estimate.tokens).toBeGreaterThan(0)

    const { sent, fetch, text } = capturing()
    const built = await state(await post(book.slug, cookie, { position: at(3, 2), action: 'build' }, fetch))
    expect(built).toMatchObject({ built: [0, 1], missing: [], stopped: null })
    expect(sent).toHaveLength(2)
    expect(sent.every((s) => s.body.model === 'claude-haiku-5-5')).toBe(true)
    expect(text()).toContain('Text of chapter 1.')
    expect(text()).toContain('Text of chapter 2.')
    expect(text()).not.toContain('Text of chapter 3.')
    expect(names(built)).toEqual([
      'Elizabeth Bennet',
      'Person of chapter 1',
      'Person of chapter 2',
      'Netherfield',
      'entail',
    ])
    const elizabeth = built.entries.find((e) => e.name === 'Elizabeth Bennet')
    expect(elizabeth).toEqual({
      name: 'Elizabeth Bennet',
      kind: 'person',
      aliases: ['Lizzy'],
      firstChapter: 0,
      notes: [
        { chapter: 0, chapterTitle: 'One', note: 'Seen in chapter 1.' },
        { chapter: 1, chapterTitle: 'Two', note: 'Seen in chapter 2.' },
      ],
    })
  })

  it('sends the second chapter with the names the first one found', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    const { sent, fetch } = capturing()
    await post(book.slug, cookie, { position: at(3), action: 'build' }, fetch)
    const second = ((sent[1]?.body.messages ?? []) as { content: string }[])[0]?.content ?? ''
    expect(second).toContain('This is chapter 2')
    expect(second).toMatch(/<known-names>\n[\s\S]*Person of chapter 1/)
  })

  it('records each chapter built in the audit, with its book, chapter, model and tokens', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch)
    const rows = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.xray_built' and user_id = ${user.id}`
    expect(rows.map((r) => r.detail)).toEqual([
      { book: book.slug, chapter: 0, model: 'claude-haiku-5-5', inputTokens: 1_500, outputTokens: 300 },
    ])
  })

  it('builds at most BUILD_CHAPTERS_PER_REQUEST chapters a request, and the rest on the next', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    const { sent, fetch } = capturing()
    const first = await state(await post(book.slug, cookie, { position: at(5), action: 'build' }, fetch))
    expect(first.built).toEqual([0, 1, 2])
    expect(first.missing).toEqual([3])
    expect(sent).toHaveLength(BUILD_CHAPTERS_PER_REQUEST)
    const second = await state(await post(book.slug, cookie, { position: at(5), action: 'build' }, fetch))
    expect(second.built).toEqual([0, 1, 2, 3])
    expect(second.missing).toEqual([])
    expect(sent).toHaveLength(4)
  })

  it('builds only the new chapters after reading on, and never sends a built chapter again', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch)
    const later = capturing()
    const view = await state(await post(book.slug, cookie, { position: at(4), action: 'view' }))
    expect(view).toMatchObject({ built: [0], missing: [1, 2], estimate: { chapters: 2 } })
    await post(book.slug, cookie, { position: at(4), action: 'build' }, later.fetch)
    expect(later.text()).not.toContain('Text of chapter 1.')
    expect(later.sent).toHaveLength(2)
  })

  it('shows nothing from the chapter the reader is in, or later ones, after they go back', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(3), action: 'build' }, capturing().fetch)
    const back = await state(await post(book.slug, cookie, { position: at(2), action: 'view' }))
    expect(names(back)).toContain('Person of chapter 1')
    expect(names(back)).not.toContain('Person of chapter 2')
    expect(back.entries.find((e) => e.name === 'Elizabeth Bennet')?.notes.map((n) => n.chapter)).toEqual([0])
    expect(back).toMatchObject({ built: [0, 1], missing: [] })
  })

  it('makes a chapter missing again, and hides its entries, when the book’s text changed', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(3), action: 'build' }, capturing().fetch)
    await raw`update xray_chapters set text_hash = ${'0'.repeat(64)} where user_id = ${user.id} and chapter_index = 1`
    const view = await state(await post(book.slug, cookie, { position: at(3), action: 'view' }))
    expect(view).toMatchObject({ built: [0], missing: [1] })
    expect(names(view)).not.toContain('Person of chapter 2')
    const { sent, fetch } = capturing()
    await post(book.slug, cookie, { position: at(3), action: 'build' }, fetch)
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent[0]?.body)).toContain('Text of chapter 2.')
  })

  it('stops at the hourly limit, keeps what it built, and says when to try again', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await spend(db(), user.id, 'xray', XRAY_LIMIT.max - 1)
    const { sent, fetch } = capturing()
    const built = await state(await post(book.slug, cookie, { position: at(4), action: 'build' }, fetch))
    expect(sent).toHaveLength(1)
    expect(built).toMatchObject({ built: [0], missing: [1, 2], stopped: { error: 'rate' } })
    expect(Date.parse(built.stopped?.retryAt ?? '')).toBeGreaterThan(Date.now())
  })

  it.each([
    [STUB_KEYS.rejected, 'key_rejected'],
    [STUB_KEYS.billing, 'billing'],
    [STUB_KEYS.overloaded, 'busy'],
  ])('stops with the provider’s error for a key ending %s, showing nothing half-built', async (ending, code) => {
    const { user, cookie } = await reader({ withKey: claudeKey(ending) })
    const book = await importNovel(user.id)
    const built = await state(await post(book.slug, cookie, { position: at(3), action: 'build' }, capturing().fetch))
    expect(built).toMatchObject({ entries: [], built: [], missing: [0, 1], stopped: { error: code, retryAt: null } })
    const failed = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.xray_built' and user_id = ${user.id}`
    expect(failed.map((r) => r.detail.error)).toEqual([code])
  })

  it('stops with bad_format at a chapter the model can’t index, keeping the chapters before it', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id, { 2: XRAY_JUNK })
    const built = await state(await post(book.slug, cookie, { position: at(4), action: 'build' }, capturing().fetch))
    expect(built).toMatchObject({ built: [0], missing: [1, 2], stopped: { error: 'bad_format' } })
  })

  it('uses GPT-6 Luna for a reader whose model is GPT, whichever GPT they chose', async () => {
    const { user, cookie } = await reader({ withKey: null })
    await saveKey(db(), user.id, 'openai', openAiKey())
    await setAiModel(db(), user.id, 'gpt-6.2-astra')
    const book = await importNovel(user.id)
    const view = await state(await post(book.slug, cookie, { position: at(2), action: 'view' }))
    expect(view.estimate).toMatchObject({ provider: 'openai', model: 'gpt-6-luna', modelName: 'GPT-6 Luna' })
    const { sent, fetch } = capturing()
    const built = await state(await post(book.slug, cookie, { position: at(2), action: 'build' }, fetch))
    expect(built.built).toEqual([0])
    expect(sent.map((s) => s.body.model)).toEqual(['gpt-6-luna'])
  })

  describe('with the reader’s own endpoint', () => {
    let stub: CompatibleStub
    beforeAll(async () => {
      stub = await startCompatibleStub()
    })
    afterAll(async () => {
      await stub.close()
    })
    afterEach(() => {
      config.aiEndpointPrivate = false
    })

    it('builds with the endpoint’s model, which the estimate names', async () => {
      config.aiEndpointPrivate = true
      const { user, cookie } = await reader({ withKey: null })
      await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 32_000 })
      await setAiModel(db(), user.id, 'compatible')
      const book = await importNovel(user.id)
      const view = await state(await post(book.slug, cookie, { position: at(2), action: 'view' }))
      expect(view.estimate).toMatchObject({ provider: 'compatible', model: 'stub-llama', modelName: 'stub-llama' })
      const built = await state(await post(book.slug, cookie, { position: at(2), action: 'build' }))
      expect(built.built).toEqual([0])
      expect(stub.seen.at(-1)?.body).toMatchObject({ model: 'stub-llama' })
    })

    it('sends a small endpoint only the known names that fit a tenth of its context', async () => {
      config.aiEndpointPrivate = true
      const { user, cookie } = await reader({ withKey: null })
      await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 4_000 })
      await setAiModel(db(), user.id, 'compatible')
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(2), action: 'build' })
      const many = Array.from({ length: 300 }, (_, i) => ({ name: `Name ${i}`, kind: 'term', aliases: [], note: 'n' }))
      await raw`update xray_chapters set entries = ${raw.json(many)} where user_id = ${user.id}`
      await post(book.slug, cookie, { position: at(3), action: 'build' })
      const sent = stub.seen.at(-1)?.body as { messages: { role: string; content: string }[] }
      const known = /<known-names>\n([\s\S]*?)\n<\/known-names>/.exec(sent.messages[1]?.content ?? '')?.[1] ?? ''
      expect(known).toContain('Name 0')
      expect(known.length).toBeLessThanOrEqual(1_000)
    })

    it('asks an endpoint that can’t follow a schema for any JSON object instead', async () => {
      config.aiEndpointPrivate = true
      const { user, cookie } = await reader({ withKey: null })
      await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-object-only', contextTokens: 8_000 })
      await setAiModel(db(), user.id, 'compatible')
      const book = await importNovel(user.id)
      const built = await state(await post(book.slug, cookie, { position: at(2), action: 'build' }))
      expect(built).toMatchObject({ built: [0], stopped: null })
      expect(stub.seen.at(-1)?.body).toMatchObject({ response_format: { type: 'json_object' } })
    })
  })

  describe('the chapter the reader is in, up to their page', () => {
    it('estimates it, builds it up to the page only, and shows it at that page', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      const view = await state(await post(book.slug, cookie, { position: at(2, 1), action: 'view' }))
      expect(view.current).toEqual({ tokens: expect.any(Number), builtTo: null, upToDate: false, builtWhole: false })
      expect(view.current.tokens).toBeGreaterThan(0)
      const { sent, fetch, text } = capturing()
      const built = await state(
        await post(book.slug, cookie, { position: at(2, 1), action: 'build', scope: 'current' }, fetch),
      )
      expect(sent).toHaveLength(1)
      expect(text()).toContain('Text of chapter 2.')
      expect(text()).not.toContain('page two of chapter 2')
      expect(text()).not.toContain('Text of chapter 1.')
      expect(names(built)).toContain('Person of chapter 2')
      expect(built).toMatchObject({ built: [], missing: [0], current: { upToDate: true } })
      expect(built.current.builtTo).toEqual(expect.any(String))
      const [row] = await raw<{ chapter_index: number; to_page: number }[]>`
        select chapter_index, to_page from xray_chapters where user_id = ${user.id}`
      expect(row).toEqual({ chapter_index: 1, to_page: 2 })
      const later = await state(await post(book.slug, cookie, { position: at(2, 2), action: 'view' }))
      expect(names(later)).toContain('Person of chapter 2')
      expect(later.current).toMatchObject({ upToDate: false })
    })

    it('hides it after the reader goes back before the page it stopped at', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(2, 2), action: 'build', scope: 'current' }, capturing().fetch)
      const back = await state(await post(book.slug, cookie, { position: at(2, 1), action: 'view' }))
      expect(names(back)).not.toContain('Person of chapter 2')
      expect(back.current).toEqual(expect.objectContaining({ builtTo: null, upToDate: false }))
    })

    it('is replaced by a later build of the chapter up to a later page', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(2, 1), action: 'build', scope: 'current' }, capturing().fetch)
      const again = capturing()
      await post(book.slug, cookie, { position: at(2, 2), action: 'build', scope: 'current' }, again.fetch)
      expect(again.text()).toContain('page two of chapter 2')
      const rows = await raw<{ to_page: number }[]>`select to_page from xray_chapters where user_id = ${user.id}`
      expect(rows).toEqual([{ to_page: 3 }])
    })

    it('is replaced by the whole chapter once the reader moves on and builds it', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(2, 1), action: 'build', scope: 'current' }, capturing().fetch)
      const moved = await state(await post(book.slug, cookie, { position: at(3, 1), action: 'view' }))
      expect(moved).toMatchObject({ built: [], missing: [0, 1] })
      expect(names(moved)).toContain('Person of chapter 2')
      const { text, fetch } = capturing()
      const whole = await state(await post(book.slug, cookie, { position: at(3, 1), action: 'build' }, fetch))
      expect(whole).toMatchObject({ built: [0, 1], missing: [] })
      expect(text()).toContain('page two of chapter 2')
      const rows = await raw<{ chapter_index: number; to_page: number | null }[]>`
        select chapter_index, to_page from xray_chapters where user_id = ${user.id} order by chapter_index`
      expect(rows).toEqual([
        { chapter_index: 0, to_page: null },
        { chapter_index: 1, to_page: null },
      ])
    })

    it('never replaces a whole chapter the reader built before going back into it', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(4, 1), action: 'build' }, capturing().fetch)
      const back = await state(await post(book.slug, cookie, { position: at(2, 1), action: 'view' }))
      expect(back.current).toMatchObject({ builtWhole: true })
      const { sent, fetch } = capturing()
      await post(book.slug, cookie, { position: at(2, 1), action: 'build', scope: 'current' }, fetch)
      expect(sent).toHaveLength(0)
      const ahead = await state(await post(book.slug, cookie, { position: at(4, 1), action: 'view' }))
      expect(ahead).toMatchObject({ built: [0, 1, 2], missing: [] })
    })

    it('records the build with its page, and stops at the hourly limit', async () => {
      const { user, cookie } = await reader()
      const book = await importNovel(user.id)
      await post(book.slug, cookie, { position: at(2, 1), action: 'build', scope: 'current' }, capturing().fetch)
      const [audit] = await raw<{ detail: Record<string, unknown> }[]>`
        select detail from audit_events where event = 'book.xray_built' and user_id = ${user.id}`
      expect(audit?.detail).toMatchObject({ chapter: 1, toPage: 2, inputTokens: 1_500 })
      await spend(db(), user.id, 'xray', XRAY_LIMIT.max - 1)
      const limited = await state(
        await post(book.slug, cookie, { position: at(2, 2), action: 'build', scope: 'current' }, capturing().fetch),
      )
      expect(limited.stopped).toMatchObject({ error: 'rate' })
    })
  })

  it('makes no call when no chapter is missing', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    const { sent, fetch } = capturing()
    const built = await state(await post(book.slug, cookie, { position: at(1, 2), action: 'build' }, fetch))
    expect(built).toMatchObject({ built: [], missing: [], stopped: null })
    expect(sent).toHaveLength(0)
  })

  it('stops with failed when the model declines a chapter', async () => {
    const { user, cookie } = await reader({ withKey: claudeKey(STUB_KEYS.refusal) })
    const book = await importNovel(user.id)
    const built = await state(await post(book.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch))
    expect(built).toMatchObject({ built: [], stopped: { error: 'failed' } })
  })

  it('can’t build for a reader who chose their own endpoint and has none saved', async () => {
    const { user, cookie } = await reader()
    await setAiModel(db(), user.id, 'compatible')
    const book = await importNovel(user.id)
    const view = await state(await post(book.slug, cookie, { position: at(2), action: 'view' }))
    expect(view).toMatchObject({ canBuild: false, estimate: { provider: 'compatible', modelName: 'Your endpoint' } })
    const response = await post(book.slug, cookie, { position: at(2), action: 'build' })
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
  })

  it('can’t build without a key for the model’s provider', async () => {
    const { user, cookie } = await reader({ withKey: null })
    const book = await importNovel(user.id)
    const view = await state(await post(book.slug, cookie, { position: at(3), action: 'view' }))
    expect(view.canBuild).toBe(false)
    const response = await post(book.slug, cookie, { position: at(3), action: 'build' }, capturing().fetch)
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
  })

  it('lists an entry’s mentions only up to the reader’s page, each with its page', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(4), action: 'build' }, capturing().fetch)
    const mentions = async (name: string, chapter: number, page: number) => {
      const response = await post(book.slug, cookie, { position: at(chapter, page), action: 'mentions', name })
      expect(response.status).toBe(200)
      return ((await response.json()) as XrayMentionsAnswer).mentions
    }
    const elizabeth = await mentions('Elizabeth Bennet', 4, 1)
    expect(elizabeth.map((m) => m.href)).toEqual([
      `/read/${book.slug}/one`,
      `/read/${book.slug}/two`,
      `/read/${book.slug}/three`,
      `/read/${book.slug}/four`,
    ])
    expect(elizabeth[0]?.label).toEqual(expect.any(String))
    expect(elizabeth[0]?.snippet.filter((s) => s.hit).map((s) => s.text)).toEqual(['Elizabeth Bennet'])
    expect((await mentions('Elizabeth Bennet', 2, 1)).map((m) => m.href)).toEqual([
      `/read/${book.slug}/one`,
      `/read/${book.slug}/two`,
    ])
  })

  it('finds a person by an alias, but not a lower-case word, and caps the list at MENTIONS_MAX', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id, { 1: 'Lizzy laughed.', 2: 'There was hope.' })
    await post(book.slug, cookie, { position: at(4), action: 'build' }, capturing().fetch)
    await raw`
      update xray_chapters
      set entries = entries || ${raw.json([{ name: 'Hope', kind: 'person', aliases: [], note: 'A girl.' }])}
      where user_id = ${user.id} and chapter_index = 0`
    const response = await post(book.slug, cookie, { position: at(4, 2), action: 'mentions', name: 'Hope' })
    const hope = ((await response.json()) as XrayMentionsAnswer).mentions
    expect(hope.flatMap((m) => m.snippet.filter((s) => s.hit).map((s) => s.text))).toEqual([
      'Hope',
      'Hope',
      'Hope',
      'Hope',
    ])
    expect(hope.length).toBeLessThanOrEqual(MENTIONS_MAX)
    const lizzy = await post(book.slug, cookie, { position: at(4), action: 'mentions', name: 'lizzy' })
    expect(((await lizzy.json()) as XrayMentionsAnswer).mentions.map((m) => m.href)).toContain(`/read/${book.slug}/one`)
  })

  it('answers not_found for mentions of a name that isn’t in the index the reader can see', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(3), action: 'build' }, capturing().fetch)
    const response = await post(book.slug, cookie, { position: at(2), action: 'mentions', name: 'Person of chapter 2' })
    expect([response.status, await response.json()]).toEqual([404, { error: 'not_found' }])
  })

  it('deletes the book’s X-Ray, and only that book’s', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    const other = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch)
    await post(other.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch)
    const deleted = await state(await post(book.slug, cookie, { position: at(2), action: 'delete' }))
    expect(deleted).toMatchObject({ entries: [], built: [], missing: [0] })
    expect(await raw`select 1 from xray_chapters where user_book_id = ${other.id}`).toHaveLength(1)
  })

  it('goes when the reader deletes the book', async () => {
    const { user, cookie } = await reader()
    const book = await importNovel(user.id)
    await post(book.slug, cookie, { position: at(2), action: 'build' }, capturing().fetch)
    await deleteBook(db(), user.id, book.id)
    expect(await raw`select 1 from xray_chapters`).toHaveLength(0)
  })

  it('refuses a signed-out visitor, someone else’s private book, and a page the book doesn’t have', async () => {
    const { user } = await reader()
    const book = await importNovel(user.id)
    const signedOut = await post(book.slug, null, { position: at(2), action: 'view' })
    expect([signedOut.status, await signedOut.json()]).toEqual([401, { error: 'signed_out' }])
    const bob = await reader()
    const theirs = await post(book.slug, bob.cookie, { position: at(2), action: 'build' }, capturing().fetch)
    expect([theirs.status, await theirs.json()]).toEqual([404, { error: 'not_found' }])
    const mine = await reader()
    const own = await importNovel(mine.user.id)
    const nowhere = await post(own.slug, mine.cookie, { position: { chapter: 'nine', page: 1 }, action: 'view' })
    expect([nowhere.status, await nowhere.json()]).toEqual([400, { error: 'invalid' }])
    const junk = await post(own.slug, mine.cookie, { position: at(2), action: 'rebuild' })
    expect(junk.status).toBe(400)
  })
})
