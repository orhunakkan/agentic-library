import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { handleAsk, openAskBook } from '~/server/ask/ask'
import { CONVERSATION_PART, describePosition, studyScope, TUTOR_PART } from '~/server/ask/context'
import { askSetup } from '~/server/ask/setup'
import { createPrompt } from '~/server/ask-prompts/store'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { getGuide, saveGuide } from '~/server/quizzes/guides'
import { saveResult } from '~/server/quizzes/store'
import { ASK_LIMIT } from '~/server/rate-limit'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { setAiModel } from '~/server/users'
import { citationMarker } from '~/shared/ask/events'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { anthropicKey, anthropicStub, STUB_KEYS, STUB_RIGHT_ANSWER } from '../../../stubs/anthropic-stub'
import {
  type CompatibleStub,
  STUB_ENDPOINT_BEHAVIOURS,
  STUB_ENDPOINT_KEY,
  startCompatibleStub,
} from '../../../stubs/compatible-stub'
import { geminiKey, geminiStub, STUB_GEMINI_KEYS } from '../../../stubs/gemini-stub'
import { openAiKey, openAiStub, STUB_OPENAI_KEYS } from '../../../stubs/openai-stub'
import { MIXED_ORDER } from '../../../stubs/prompt-stub'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { newReader, sessionCookie } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const stubFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  if (request.url.startsWith(getConfig().openAiApiBase)) return openAiStub(request)
  if (request.url.startsWith(getConfig().geminiApiBase)) return geminiStub(request)
  return anthropicStub(request)
}) as typeof fetch

/** A plain member: no grant and no subscription, so every case shows Ask works for any account with a key. */
async function reader({ withKey = anthropicKey() as string | null } = {}) {
  const user = await newReader(db())
  if (withKey) await saveKey(db(), user.id, 'anthropic', withKey)
  return { user, cookie: await sessionCookie(db(), user.id) }
}

const QUESTION = 'Why is Mr. Darcy so proud at the assembly?'
const body = (over: Record<string, unknown> = {}) => ({
  position: { chapter: 'chapter-3', page: 2 },
  wholeBook: false,
  question: QUESTION,
  quote: null,
  history: [],
  ...over,
})

function ask(
  slug: string,
  cookie: string | null,
  payload: unknown = body(),
  fetch: typeof globalThis.fetch = stubFetch,
) {
  return handleAsk(
    new Request(`${origin}/read/${slug}/ask`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    }),
    slug,
    { fetch },
  )
}

/** A fetch that keeps each body sent to Anthropic, so a test can read what of the book and the request went out. */
function capturing() {
  const sent: { system: unknown; messages: { content: unknown }[] }[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(JSON.parse(await request.clone().text()))
    return anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

/** Reads the streamed answer until `text` arrives, then hangs up, as a browser that goes away does. */
async function hangUpAfter(response: Response, text: string) {
  const bodyReader = response.body?.getReader()
  const decoder = new TextDecoder()
  let seen = ''
  while (!seen.includes(text)) seen += decoder.decode((await bodyReader?.read())?.value)
  await bodyReader?.cancel()
}

/** Imports a private book of one chapter, "Only", with these pages, and answers its slug. */
async function importBook(userId: number, title: string, pages: string[]) {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateBookSlug(start.id)
}

type Event = { type: string; [field: string]: unknown }
const events = async (response: Response): Promise<Event[]> =>
  (await response.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Event)

/** Waits until the latest question's reservation is settled with its outcome. */
async function askedEvents(userId: number) {
  let rows: { detail: Record<string, unknown> }[] = []
  for (let i = 0; i < 50; i++) {
    rows = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.asked' and user_id = ${userId} order by id`
    if (rows.length && 'servedBy' in (rows.at(-1)?.detail ?? {})) break
    await new Promise((r) => setTimeout(r, 20))
  }
  return rows.map((r) => r.detail)
}

describe('POST /read/<book>/ask', () => {
  it('still answers when the question can’t be settled in the audit log, and logs it', async () => {
    const { cookie } = await reader()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const auditGone = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await raw`alter table audit_events rename to audit_events_away`
      return stubFetch(input, init)
    }) as typeof fetch
    try {
      const response = await ask('pride-and-prejudice', cookie, body(), auditGone)
      expect((await events(response)).at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
      await vi.waitFor(() =>
        expect(error.mock.calls.map((call) => String(call[0]))).toContainEqual(
          expect.stringMatching(/^\[ask audit\] /),
        ),
      )
    } finally {
      await raw`alter table if exists audit_events_away rename to audit_events`
      error.mockRestore()
    }
  })

  it('streams an answer with a citation that links to the page it came from', async () => {
    const { user, cookie } = await reader()
    const response = await ask('pride-and-prejudice', cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const out = await events(response)
    expect(out.filter((e) => e.type === 'text').map((e) => e.text)).toEqual([
      expect.stringMatching(/^I can see \d+ pages of the book\. $/),
      'Your page says so',
      '.\n\nFor example:\n\n```js\nconst answer = 42\n```',
    ])
    expect(out.find((e) => e.type === 'citation')).toEqual({
      type: 'citation',
      pageHref: '/read/pride-and-prejudice/chapter-3/2',
      label: 'Ch. 3 · p. 2',
      citedText: expect.any(String),
    })
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const types = out.map((e) => (e.type === 'text' ? e.text : e.type))
    expect(types.indexOf('citation')).toBe(types.indexOf('Your page says so') + 1)

    const [audit] = await askedEvents(user.id)
    expect(audit).toEqual({
      book: 'pride-and-prejudice',
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      servedBy: 'claude-opus-5-5',
      inputTokens: 120,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 64,
      wholeBook: false,
      highlights: 0,
      action: null,
      items: null,
      stop: 'end_turn',
    })
    expect(JSON.stringify(await raw`select * from audit_events`)).not.toContain('proud')
    const [row] = await raw<{ last_used_at: Date | null }[]>`select last_used_at from api_keys`
    expect(row?.last_used_at).not.toBeNull()
  })

  it('sends the pages up to the reader, or the whole book with the switch on', async () => {
    const { cookie } = await reader()
    const pages = async (payload: unknown) =>
      Number(
        /I can see (\d+) pages/.exec(
          String((await events(await ask('pride-and-prejudice', cookie, payload)))[0]?.text),
        )?.[1],
      )
    const early = await pages(body({ position: { chapter: 'chapter-1', page: 1 } }))
    const later = await pages(body())
    const whole = await pages(body({ wholeBook: true }))
    expect(early).toBe(1)
    expect(later).toBeGreaterThan(early)
    expect(whole).toBeGreaterThan(later)
    expect(whole).toBe(216)
  })

  it('uses the model the reader chose', async () => {
    const { user, cookie } = await reader()
    await setAiModel(db(), user.id, 'claude-haiku-5-5')
    await events(await ask('pride-and-prejudice', cookie))
    expect((await askedEvents(user.id))[0]).toMatchObject({ model: 'claude-haiku-5-5', servedBy: 'claude-haiku-5-5' })
  })

  it('answers for a paged book by printed page', async () => {
    const { cookie } = await reader()
    const response = await ask('pride-and-prejudice', cookie, body({ position: { printedPage: 12 } }))
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid' }])
  })

  describe('refuses before calling Anthropic', () => {
    it('without a session (401)', async () => {
      const signedOut = await ask('pride-and-prejudice', null)
      expect([signedOut.status, await signedOut.json()]).toEqual([401, { error: 'signed_out' }])
    })

    it('for a book that does not exist (404)', async () => {
      const { cookie } = await reader()
      const response = await ask('no-such-book', cookie)
      expect([response.status, await response.json()]).toEqual([404, { error: 'not_found' }])
    })

    it('for a bad body or a page the book does not have (400), or a body over its 128 KB cap (413)', async () => {
      const { cookie } = await reader()
      for (const payload of [
        'not json',
        body({ question: '' }),
        body({ extra: true }),
        body({ position: { chapter: 'chapter-3', page: 999 } }),
        body({ position: { chapter: 'nope', page: 1 } }),
      ]) {
        const response = await ask('pride-and-prejudice', cookie, payload)
        expect([response.status, await response.json()], JSON.stringify(payload)).toEqual([400, { error: 'invalid' }])
      }
      const huge = await ask('pride-and-prejudice', cookie, body({ question: 'x'.repeat(200_000) }))
      expect([huge.status, await huge.json()]).toEqual([413, { error: 'invalid' }])
    })

    it('without a saved key (409)', async () => {
      const { cookie } = await reader({ withKey: null })
      const response = await ask('pride-and-prejudice', cookie)
      expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
    })

    it('over 60 questions an hour, counted from book.asked events, saying when to try again (429)', async () => {
      const { user, cookie } = await reader()
      await spend(db(), user.id, 'ask', ASK_LIMIT.max - 1)
      expect((await ask('pride-and-prejudice', cookie)).status).toBe(200)
      await askedEvents(user.id)
      await new Promise((r) => setTimeout(r, 50))
      const limited = await ask('pride-and-prejudice', cookie)
      const json = (await limited.json()) as { error: string; retryAt: string }
      expect([limited.status, json.error]).toEqual([429, 'limit'])
      const wait = new Date(json.retryAt).getTime() - Date.now()
      expect(wait).toBeGreaterThan(59 * 60_000)
      expect(wait).toBeLessThanOrEqual(60 * 60_000)
    })
  })

  describe('a private book', () => {
    async function withBook() {
      const owner = await reader()
      const slug = await importBook(owner.user.id, 'My Notes', ['<p>First page.</p>', '<p>Second page.</p>'])
      return { owner, slug }
    }

    it('can be asked about by its owner', async () => {
      const { owner, slug } = await withBook()
      const out = await events(await ask(slug, owner.cookie, body({ position: { chapter: 'only', page: 2 } })))
      expect(out.find((e) => e.type === 'citation')).toMatchObject({
        pageHref: `/read/${slug}/only/2`,
        label: 'Ch. 1 · p. 2',
        citedText: 'Second page.',
      })
      expect((await askedEvents(owner.user.id))[0]).toMatchObject({ book: slug })
    })

    it('is a 404 for anyone else, signed in with a key or not', async () => {
      const { slug } = await withBook()
      const other = await reader()
      const response = await ask(slug, other.cookie, body({ position: { chapter: 'only', page: 1 } }))
      expect([response.status, await response.json()]).toEqual([404, { error: 'not_found' }])
      expect((await ask(slug, null)).status).toBe(401)
    })
  })

  describe('maps every Anthropic failure to its code', () => {
    const cases: [string, string][] = [
      [STUB_KEYS.rejected, 'key_rejected'],
      [STUB_KEYS.billing, 'billing'],
      [STUB_KEYS.overloaded, 'busy'],
      [STUB_KEYS.rateLimited, 'busy'],
      [STUB_KEYS.tooLong, 'too_long'],
      [STUB_KEYS.midStreamError, 'busy'],
    ]
    for (const [ending, code] of cases) {
      it(`${ending} → ${code}`, async () => {
        const { user, cookie } = await reader({ withKey: anthropicKey(ending) })
        const out = await events(await ask('pride-and-prejudice', cookie))
        expect(out.at(-1)).toEqual({ type: 'error', code })
        expect((await askedEvents(user.id))[0]).toMatchObject({ error: code })
      })
    }

    it('a refusal ends with stop "refusal"', async () => {
      const { user, cookie } = await reader({ withKey: anthropicKey(STUB_KEYS.refusal) })
      const out = await events(await ask('pride-and-prejudice', cookie))
      expect(out).toEqual([{ type: 'done', stop: 'refusal' }])
      expect((await askedEvents(user.id))[0]).toMatchObject({ stop: 'refusal' })
    })
  })

  it('aborts the upstream call when the browser goes away, and audits it as stopped', async () => {
    const { user, cookie } = await reader({ withKey: anthropicKey(STUB_KEYS.slow) })
    const stats = async () =>
      ((await (await anthropicStub(new Request('http://stub/stats'))).json()) as { aborted: number }).aborted
    const before = await stats()
    await hangUpAfter(await ask('pride-and-prejudice', cookie), 'word2')
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ error: 'stopped' })
    expect(await stats()).toBe(before + 1)
  })
})

describe('Ask with the reader’s highlights', () => {
  const pride = bookPages(
    JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook,
  )
  const book = refFor('pride-and-prejudice')

  async function mark(userId: number, chapter: string, page: number, note: string | null = null) {
    const p = pride.find((x) => x.chapterSlug === chapter && x.page === page)
    if (!p) throw new Error('no such page')
    const exact = p.text.slice(0, 40)
    await raw`
      insert into highlights
        (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, note)
      values (${userId}, ${book.slug}, null, ${chapter}, ${page}, 0, 40, ${exact}, '', ${p.text.slice(40, 72)},
        'yellow', ${note})`
    return exact
  }

  it('sends the chapter’s highlights up to the reader’s page, never a later one or another user’s', async () => {
    const { user, cookie } = await reader()
    const other = await reader()
    const before = await mark(user.id, 'chapter-3', 1, 'My own note.')
    const here = await mark(user.id, 'chapter-3', 2)
    const later = await mark(user.id, 'chapter-3', 3)
    const elsewhere = await mark(user.id, 'chapter-4', 1)
    await mark(other.user.id, 'chapter-3', 1, 'Someone else’s note.')

    const sent: string[] = []
    const capture = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (request.method === 'POST') sent.push(await request.clone().text())
      return anthropicStub(request)
    }) as typeof fetch
    const askWith = (payload: unknown) => ask('pride-and-prejudice', cookie, payload, capture)

    const first = await events(await askWith(body({ highlights: true })))
    expect(String(first[0]?.text)).toMatch(/^I can see \d+ pages of the book and 2 of your highlights\. $/)
    const question = JSON.parse(sent[0] ?? '{}').messages.at(-1).content as string
    expect(question.match(/<highlight /g)).toHaveLength(2)
    expect(question).toContain(before)
    expect(question).toContain(here)
    expect(question).toContain('My own note.')
    expect(question).toContain('<highlight page="Ch. 3 · p. 2">')
    expect(question).not.toContain(later)
    expect(question).not.toContain(elsewhere)
    expect(question).not.toContain('Someone else')

    const whole = await events(await askWith(body({ highlights: true, wholeBook: true })))
    expect(String(whole[0]?.text)).toContain('and 3 of your highlights')
    const plain = await events(await askWith(body()))
    expect(String(plain[0]?.text)).not.toContain('highlights')
    let audits = await askedEvents(user.id)
    for (let i = 0; i < 50 && audits.length < 3; i++) {
      await new Promise((r) => setTimeout(r, 20))
      audits = await askedEvents(user.id)
    }
    expect(audits.map((a) => a.highlights)).toEqual([2, 3, 0])
    expect(JSON.stringify(audits)).not.toContain('My own note')
  })
})

describe('Ask with a button’s action', () => {
  const PASSAGE = 'It is a truth universally acknowledged.'

  it('streams a question asked by voice as a typed one, and audits spoken: true without its text', async () => {
    const { user, cookie } = await reader()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ spoken: true })))
    expect(String(out[0]?.text)).toMatch(/^I can see \d+ pages of the book\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ spoken: true, action: null, stop: 'end_turn' })
    expect(JSON.stringify(await raw`select * from audit_events`)).not.toContain('proud')
  })

  it('asks for a short answer to listen to in a conversation, and audits conversation: true', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    await events(await ask('pride-and-prejudice', cookie, body({ spoken: true, conversation: true }), fetch))
    expect(String(sent[0]?.messages.at(-1)?.content)).toContain(CONVERSATION_PART)
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ spoken: true, conversation: true })
  })

  it('refuses spoken with an action, a saved prompt or the highlights, and any value but true (400)', async () => {
    const { cookie } = await reader()
    const refused = [
      body({ spoken: true, action: 'summary', question: 'Summarise this chapter so far.' }),
      body({ spoken: true, prompt: '0193a6f0-7c2e-7000-8000-000000000001' }),
      body({ spoken: true, highlights: true }),
      body({ spoken: false }),
      body({ spoken: 'yes' }),
      body({ conversation: true }),
    ]
    for (const payload of refused) {
      const response = await ask('pride-and-prejudice', cookie, payload)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'invalid' })
    }
  })

  it('explains a passage, and audits the action as a code', async () => {
    const { user, cookie } = await reader()
    const out = await events(
      await ask(
        'pride-and-prejudice',
        cookie,
        body({ question: 'Explain this passage in plain words.', quote: PASSAGE, action: 'explain' }),
      ),
    )
    expect(String(out[0]?.text)).toMatch(/the passage you selected\. Request: explain\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ action: 'explain', stop: 'end_turn' })
    expect(JSON.stringify(audit)).not.toContain('truth')
  })

  it('asks what a looked-up word means in its sentence (define), and audits it', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    const out = await events(
      await ask(
        'pride-and-prejudice',
        cookie,
        body({ question: 'What does “universally” mean here?', quote: PASSAGE, action: 'define' }),
        fetch,
      ),
    )
    expect(String(out[0]?.text)).toContain('Request: define.')
    const question = sent[0]?.messages.at(-1)?.content as string
    expect(question).toContain('<request kind="define">')
    expect(question).toContain('<passage>')
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ action: 'define' })
  })

  it('summarises the whole chapter with the whole book, with the same first message as a plain question', async () => {
    const { cookie } = await reader()
    const { sent, fetch } = capturing()
    const summary = await events(
      await ask(
        'pride-and-prejudice',
        cookie,
        body({ question: 'Summarise this chapter.', wholeBook: true, action: 'summary' }),
        fetch,
      ),
    )
    expect(String(summary[0]?.text)).toContain('Request: summary.')
    await events(await ask('pride-and-prejudice', cookie, body({ wholeBook: true }), fetch))
    const [withAction, plain] = sent
    const question = withAction?.messages.at(-1)?.content as string
    expect(question).toContain('<request kind="summary">')
    expect(question).toContain('Summarise the whole of the current chapter, from its start to its end')
    expect(question).not.toContain("up to the reader's page:")
    expect(withAction?.messages[0]).toEqual(plain?.messages[0])
    expect(plain?.messages.at(-1)?.content).not.toContain('<request')
  })

  it('audits a recap as recap and a typed question as null', async () => {
    const { user, cookie } = await reader()
    const recap = await events(
      await ask('pride-and-prejudice', cookie, body({ question: 'Recap the book so far.', action: 'recap' })),
    )
    expect(String(recap[0]?.text)).toContain('Request: recap.')
    await askedEvents(user.id)
    await events(await ask('pride-and-prejudice', cookie))
    let audits = await askedEvents(user.id)
    for (let i = 0; i < 50 && audits.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 20))
      audits = await askedEvents(user.id)
    }
    expect(audits.map((a) => a.action)).toEqual(['recap', null])
  })

  it('refuses an action that does not fit the body (400) before calling Anthropic or auditing', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    for (const payload of [
      body({ action: 'explain' }),
      body({ action: 'define' }),
      body({ action: 'summary', quote: PASSAGE }),
      body({ action: 'recap', highlights: true }),
    ]) {
      const response = await ask('pride-and-prejudice', cookie, payload, fetch)
      expect([response.status, await response.json()], JSON.stringify(payload)).toEqual([400, { error: 'invalid' }])
    }
    expect(sent).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(await raw`select 1 from audit_events where event = 'book.asked' and user_id = ${user.id}`).toHaveLength(0)
  })
})

describe('Ask with a saved prompt', () => {
  const PASSAGE = 'It is a truth universally acknowledged.'
  const INSTRUCTION = 'List the people who have come up so far, one line each.\nUse only the pages I have read.'

  async function saved(userId: number, name: string, appliesTo: 'pages' | 'passage', instruction = INSTRUCTION) {
    const row = await createPrompt(db(), userId, { name, appliesTo, instruction })
    if (typeof row === 'string') throw new Error(row)
    return row.id
  }
  const run = (prompt: string, over: Record<string, unknown> = {}) => body({ question: 'Who’s who', prompt, ...over })

  it('sends the instruction in the reader’s own frame, with the stored name as the question', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'Who is who so far', 'pages')
    const { sent, fetch } = capturing()
    const out = await events(await ask('pride-and-prejudice', cookie, run(id), fetch))
    expect(String(out[0]?.text)).toMatch(
      /^I can see \d+ pages of the book\. Prompt: List the people who have come up so far,\. $/,
    )
    expect(out.find((e) => e.type === 'citation')).toMatchObject({ pageHref: '/read/pride-and-prejudice/chapter-3/2' })
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    await events(await ask('pride-and-prejudice', cookie, body(), fetch))
    const [prompted, typed] = sent
    const question = prompted?.messages.at(-1)?.content as string
    expect(question).toContain(`<reader-prompt>\n${INSTRUCTION}\n</reader-prompt>`)
    expect(question).toMatch(/<\/reader-prompt>\n\nTheir question:\nWho is who so far$/)
    expect(question).not.toContain('Who’s who')
    expect(question).not.toContain('<request')
    expect(prompted?.system).toEqual(typed?.system)
    expect(prompted?.messages[0]).toEqual(typed?.messages[0])
    expect(JSON.stringify(prompted?.system)).not.toContain('reader-prompt')
  })

  it('runs a passage prompt on the quoted passage, and runs it as edited', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'Explain like I’m new', 'passage', 'Explain it simply.')
    const { sent, fetch } = capturing()
    const out = await events(await ask('pride-and-prejudice', cookie, run(id, { quote: PASSAGE }), fetch))
    expect(String(out[0]?.text)).toContain('the passage you selected. Prompt: Explain it simply..')
    await raw`update ask_prompts set instruction = 'Explain it in one line.' where id = ${id}`
    await events(await ask('pride-and-prejudice', cookie, run(id, { quote: PASSAGE }), fetch))
    const question = sent[1]?.messages.at(-1)?.content as string
    expect(question.indexOf('</passage>')).toBeLessThan(question.indexOf('<reader-prompt>'))
    expect(question).toContain('<reader-prompt>\nExplain it in one line.\n</reader-prompt>')
  })

  it('refuses a prompt that doesn’t fit the passage, or with an action or the highlights (400), before any call', async () => {
    const { user, cookie } = await reader()
    const pages = await saved(user.id, 'Pages', 'pages')
    const passage = await saved(user.id, 'Passage', 'passage')
    const { sent, fetch } = capturing()
    for (const payload of [
      run(passage),
      run(pages, { quote: PASSAGE }),
      run(pages, { action: 'summary' }),
      run(passage, { quote: PASSAGE, action: 'explain' }),
      run(pages, { highlights: true }),
      run('not-a-uuid'),
      run(pages, { prompt: null }),
    ]) {
      const response = await ask('pride-and-prejudice', cookie, payload, fetch)
      expect([response.status, await response.json()], JSON.stringify(payload)).toEqual([400, { error: 'invalid' }])
    }
    expect(sent).toHaveLength(0)
  })

  it('is 404 no_prompt for a deleted prompt or another reader’s, before the limit, the key or any call', async () => {
    const { user, cookie } = await reader({ withKey: null })
    const other = await reader()
    const mine = await saved(user.id, 'Mine', 'pages')
    const theirs = await saved(other.user.id, 'Theirs', 'pages')
    await raw`delete from ask_prompts where id = ${mine}`
    const { sent, fetch } = capturing()
    for (const id of [mine, theirs]) {
      const response = await ask('pride-and-prejudice', cookie, run(id), fetch)
      expect([response.status, await response.json()]).toEqual([404, { error: 'no_prompt' }])
    }
    expect(sent).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(await raw`select 1 from audit_events where event = 'book.asked'`).toHaveLength(0)
  })

  it('audits the run as action prompt, without its name or text, and counts it toward the hourly limit', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'Secret name', 'pages', 'Secret instruction.')
    await events(await ask('pride-and-prejudice', cookie, run(id)))
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ action: 'prompt', stop: 'end_turn', highlights: 0 })
    const detail = JSON.stringify(audit)
    for (const secret of ['Secret', id, 'Who’s who']) expect(detail).not.toContain(secret)
    await spend(db(), user.id, 'ask', ASK_LIMIT.max - 1)
    const limited = await ask('pride-and-prejudice', cookie, run(id))
    expect([limited.status, ((await limited.json()) as { error: string }).error]).toEqual([429, 'limit'])
  })
})

describe('Ask in tutor mode', () => {
  it('sends the tutor part in the last message, with the system prompt and the book as a plain question has them', async () => {
    const { cookie } = await reader()
    const { sent, fetch } = capturing()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ tutor: true }), fetch))
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    await events(await ask('pride-and-prejudice', cookie, body(), fetch))
    const [tutored, typed] = sent
    const question = tutored?.messages.at(-1)?.content as string
    expect(question).toContain(`${TUTOR_PART}\n\nTheir question:\n${QUESTION}`)
    expect(typed?.messages.at(-1)?.content).not.toContain(TUTOR_PART)
    expect(tutored?.system).toEqual(typed?.system)
    expect(tutored?.messages[0]).toEqual(typed?.messages[0])
  })

  it('audits tutor: true for a tutor question, and leaves it out for a plain one', async () => {
    const { user, cookie } = await reader()
    await events(await ask('pride-and-prejudice', cookie, body({ tutor: true })))
    await events(await ask('pride-and-prejudice', cookie, body()))
    let audits = await askedEvents(user.id)
    for (let i = 0; i < 50 && audits.filter((a) => 'servedBy' in a).length < 2; i++) {
      await new Promise((r) => setTimeout(r, 20))
      audits = await askedEvents(user.id)
    }
    expect(audits[0]).toMatchObject({ tutor: true, action: null, stop: 'end_turn' })
    expect(audits[1]).not.toHaveProperty('tutor')
  })

  it('refuses tutor with a button’s action (400 invalid) before calling Anthropic or auditing', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    for (const payload of [
      body({ tutor: true, action: 'summary', question: 'Summarise this chapter so far.' }),
      body({ tutor: true, action: 'quiz', question: 'Quiz me on this chapter so far.' }),
      body({ tutor: true, action: 'explain', quote: 'It is a truth universally acknowledged.' }),
      body({ tutor: false }),
    ]) {
      const response = await ask('pride-and-prejudice', cookie, payload, fetch)
      expect([response.status, await response.json()]).toEqual([400, { error: 'invalid' }])
    }
    expect(sent).toHaveLength(0)
    expect(await raw`select 1 from audit_events where event = 'book.asked' and user_id = ${user.id}`).toHaveLength(0)
  })
})

describe('Ask for a quiz or flashcards', () => {
  const QUIZ = { question: 'Quiz me on this chapter so far.', action: 'quiz' }
  const CARDS = { question: 'Make flashcards from this chapter so far.', action: 'flashcards' }

  it('answers a quiz event with five questions, then done, and audits it with its items', async () => {
    const { user, cookie } = await reader()
    const out = await events(await ask('pride-and-prejudice', cookie, body(QUIZ)))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    const quiz = out[0] as unknown as {
      span: string
      questions: {
        question: string
        choices: string[]
        answer: number
        why: string
        citations: unknown[]
        source: unknown
      }[]
    }
    expect(quiz.questions).toHaveLength(5)
    for (const q of quiz.questions) {
      expect(q.choices).toHaveLength(4)
      expect(q.choices[q.answer]).toBe(STUB_RIGHT_ANSWER)
      expect(q.citations).toEqual([
        { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2', citedText: expect.any(String) },
      ])
      expect(q.source).toEqual({ position: { chapter: 'chapter-3', page: 2 }, label: 'Ch. 3 · p. 2' })
    }
    expect(quiz.questions[0]?.why).toMatch(/^The page says so \(1\)\.\u{e000}0\u{e001}$/u)
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({ action: 'quiz', items: 5, stop: 'end_turn' })
  })

  it('asks for multiple choice alone without mixed, and for three types with it', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    const kindsOf = async (over: object) => {
      const [quiz] = await events(await ask('pride-and-prejudice', cookie, body({ ...QUIZ, ...over }), fetch))
      return (quiz as unknown as { questions: { kind?: string }[] }).questions.map((q) => q.kind ?? 'choice')
    }
    expect(await kindsOf({})).toEqual(Array(5).fill('choice'))
    expect(await kindsOf({ mixed: true })).toEqual([...MIXED_ORDER])
    expect(String(sent[1]?.messages.at(-1)?.content)).toContain('<request kind="mixed_quiz">')
    expect((await askedEvents(user.id))[1]).toMatchObject({ action: 'quiz', items: 5 })
  })

  it('answers flashcards with eight cards', async () => {
    const { user, cookie } = await reader()
    const out = await events(await ask('pride-and-prejudice', cookie, body(CARDS)))
    expect(out.map((e) => e.type)).toEqual(['cards', 'done'])
    const cards = (out[0] as unknown as { cards: { front: string }[] }).cards
    expect(cards.map((c) => c.front)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Stub card ${i + 1}: what does the page say?`),
    )
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'flashcards', items: 8 })
  })

  it('sends the same request as a typed question, apart from the last message', async () => {
    const { cookie } = await reader()
    const { sent, fetch } = capturing()
    await events(await ask('pride-and-prejudice', cookie, body(QUIZ), fetch))
    await events(await ask('pride-and-prejudice', cookie, body(), fetch))
    const [quiz, typed] = sent
    const last = (b: Record<string, unknown> | undefined) => ((b?.messages ?? []) as unknown[]).at(-1)
    const rest = (b: Record<string, unknown> | undefined) => ({
      ...b,
      messages: ((b?.messages ?? []) as unknown[]).slice(0, -1),
    })
    expect(rest(quiz)).toEqual(rest(typed))
    expect(String((last(quiz) as { content: string }).content)).toContain('<request kind="quiz">')
    expect(quiz).not.toHaveProperty('tools')
    expect(quiz).not.toHaveProperty('output_config.format')
  })

  it('refuses with too_little on a first chapter’s short page, before calling Anthropic or auditing (422)', async () => {
    const { user, cookie } = await reader()
    const slug = await importBook(user.id, 'Short', ['<p>A title page.</p>', `<p>${'Plenty of text. '.repeat(40)}</p>`])
    const { sent, fetch } = capturing()
    const quizAt = (page: number) => ask(slug, cookie, body({ ...QUIZ, position: { chapter: 'only', page } }), fetch)
    const response = await quizAt(1)
    expect([response.status, await response.json()]).toEqual([422, { error: 'too_little' }])
    expect(sent).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(await raw`select 1 from audit_events where event = 'book.asked' and user_id = ${user.id}`).toHaveLength(0)
    expect((await events(await quizAt(2))).map((e) => e.type)).toEqual(['quiz', 'done'])
  })

  it('ends with bad_format when the answer is no quiz, and audits it', async () => {
    const { user, cookie } = await reader({ withKey: anthropicKey(STUB_KEYS.badFormat) })
    const out = await events(await ask('pride-and-prejudice', cookie, body(QUIZ)))
    expect(out).toEqual([{ type: 'error', code: 'bad_format' }])
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'quiz', items: null, error: 'bad_format' })
  })
})

describe('Ask for a quiz on what the reader missed', () => {
  const FOLLOW_UP = { question: 'Quiz me again on what I missed.', action: 'quiz' }
  const PRIDE = refFor('pride-and-prejudice')
  let results = 0

  /** Keeps a result of two questions, the first missed unless `allRight`, at a place in the book. */
  async function result(
    userId: number,
    place = { chapter: 'chapter-2', page: 1 },
    { allRight = false, book = PRIDE } = {},
  ) {
    const id = `00000000-0000-4000-8000-${String(++results).padStart(12, '0')}`
    const saved = await saveResult(db(), userId, book, {
      id,
      ...place,
      chapterIndex: 1,
      span: 'chapter',
      questions: [
        {
          question: 'Who <dances> with Elizabeth?',
          choices: ['Mr. Darcy', 'Mr. Bingley', 'Mr. Collins', 'Mr. Wickham'],
          answer: 2,
          picked: allRight ? 2 : 0,
          why: 'Collins asks her & she accepts.',
        },
        {
          question: 'Where is the ball held?',
          choices: ['Netherfield', 'Longbourn', 'Pemberley', 'Rosings'],
          answer: 0,
          picked: 0,
          why: 'Bingley gives it.',
        },
      ],
      followUpOf: null,
    })
    if (typeof saved === 'string') throw new Error(`not saved: ${saved}`)
    return id
  }

  it('sends the missed questions, escaped, and draws the quiz from the first quiz’s pages', async () => {
    const { user, cookie } = await reader()
    const followUp = await result(user.id)
    const { sent, fetch } = capturing()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ ...FOLLOW_UP, followUp }), fetch))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    const last = String(sent[0]?.messages.at(-1)?.content)
    expect(last).toContain(
      '<missed>\n<question>Who &lt;dances&gt; with Elizabeth?</question> <right-answer>Mr. Collins</right-answer> <why>Collins asks her &amp; she accepts.</why>\n</missed>',
    )
    expect(last).not.toContain('Where is the ball held?')
    const opened = await openAskBook(db(), user.id, 'pride-and-prejudice')
    if (!opened) throw new Error('no book')
    const firstPage = opened.text.chapters[1]?.firstPage ?? -1
    expect(last).toContain(`That quiz was asked on ${describePosition(opened.text, firstPage)}.`)
    expect(last.indexOf('<request kind="quiz">')).toBeLessThan(last.indexOf('<missed>'))
    expect(out[0]?.span).toBe(studyScope(opened.text, firstPage).span)
    /** The book still goes up to the reader's page, as for any quiz. */
    expect(JSON.stringify(sent[0]?.messages[0])).toContain('Chapter 3: Chapter 3, page 2')
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'quiz', followUp, items: 5 })
  })

  it('refuses someone else’s result, one in another book, one with nothing missed and one past the reader’s page', async () => {
    const { user, cookie } = await reader()
    const other = await reader()
    const cases = [
      await result(other.user.id),
      await result(user.id, { chapter: 'chapter-1', page: 1 }, { book: refFor('emma') }),
      await result(user.id, { chapter: 'chapter-2', page: 1 }, { allRight: true }),
      await result(user.id, { chapter: 'chapter-4', page: 1 }),
      '00000000-0000-4000-8000-0000000fffff',
    ]
    const { sent, fetch } = capturing()
    for (const followUp of cases) {
      const response = await ask('pride-and-prejudice', cookie, body({ ...FOLLOW_UP, followUp }), fetch)
      expect([response.status, await response.json()], followUp).toEqual([400, { error: 'invalid' }])
    }
    expect(sent).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(await raw`select 1 from audit_events where event = 'book.asked' and user_id = ${user.id}`).toHaveLength(0)
  })

  it('refuses a result whose page a re-import took away', async () => {
    const { user, cookie } = await reader()
    const slug = await importBook(user.id, 'Short', [`<p>${'Plenty of text. '.repeat(40)}</p>`, '<p>Two.</p>'])
    const book = refFor(slug)
    const followUp = await result(user.id, { chapter: 'only', page: 2 }, { book })
    await raw`update user_book_chapters set pages = ${raw.json([`<p>${'Plenty of text. '.repeat(40)}</p>`])}`
    const response = await ask(slug, cookie, body({ ...FOLLOW_UP, followUp, position: { chapter: 'only', page: 1 } }))
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid' }])
  })
})

describe('Ask for a study guide', () => {
  const GUIDE = { question: 'Write a study guide from what I missed.', action: 'guide' }
  const PRIDE = refFor('pride-and-prejudice')

  /** Keeps a result of one missed question in a chapter. */
  async function miss(userId: number, n: number, chapter: number) {
    const saved = await saveResult(db(), userId, PRIDE, {
      id: `00000000-0000-4000-8000-00000000a${String(n).padStart(3, '0')}`,
      chapter: `chapter-${chapter}`,
      page: 1,
      chapterIndex: chapter - 1,
      span: 'chapter',
      questions: [
        { question: `Missed <${chapter}>?`, choices: ['a', 'b', 'c', 'd'], answer: 0, picked: 1, why: 'It says.' },
      ],
      followUpOf: null,
    })
    if (typeof saved === 'string') throw new Error(`not saved: ${saved}`)
  }

  it('writes from what is missed up to the reader’s page, and keeps the answer with its citations', async () => {
    const { user, cookie } = await reader()
    await miss(user.id, 1, 2)
    await miss(user.id, 2, 4)
    const { sent, fetch } = capturing()
    const out = await events(await ask('pride-and-prejudice', cookie, body(GUIDE), fetch))
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const last = String(sent[0]?.messages.at(-1)?.content)
    expect(last).toContain('<request kind="guide">')
    expect(last).toContain('<question>Missed &lt;2&gt;?</question> <reader-answer>b</reader-answer>')
    /** Chapter 4 is past the reader's page, so neither it nor what was missed there is sent. */
    expect(last).not.toContain('Missed &lt;4&gt;')
    expect(JSON.stringify(sent[0]?.messages[0])).toContain('Chapter 3: Chapter 3, page 2')
    expect(JSON.stringify(sent[0]?.messages[0])).not.toMatch(/Chapter 3: Chapter 3, page 3|Chapter 4: /)

    const kept = await getGuide(db(), user.id, PRIDE)
    expect(kept).toMatchObject({ position: { chapter: 'chapter-3', page: 2 } })
    const text = out.reduce(
      (all, e) => all + (e.type === 'text' ? String(e.text) : e.type === 'citation' ? citationMarker(0) : ''),
      '',
    )
    expect(kept?.text).toBe(text.trim())
    expect(kept?.citations).toMatchObject([{ pageHref: '/read/pride-and-prejudice/chapter-3/2' }])
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'guide', stop: 'end_turn' })
  })

  it('is refused with nothing missed, or with the whole book, before any call', async () => {
    const { user, cookie } = await reader()
    const { sent, fetch } = capturing()
    const refused = async (over: object) => {
      const response = await ask('pride-and-prejudice', cookie, body({ ...GUIDE, ...over }), fetch)
      return [response.status, await response.json()]
    }
    expect(await refused({})).toEqual([400, { error: 'invalid' }])
    await miss(user.id, 3, 1)
    expect(await refused({ wholeBook: true })).toEqual([400, { error: 'invalid' }])
    expect(sent).toHaveLength(0)
  })

  it('keeps nothing from an answer that was stopped, refused or failed, and leaves the last guide', async () => {
    const endings: [string, boolean][] = [
      [STUB_KEYS.slow, true],
      [STUB_KEYS.refusal, false],
      [STUB_KEYS.midStreamError, false],
    ]
    for (const [i, [ending, hangsUp]] of endings.entries()) {
      const { user, cookie } = await reader({ withKey: anthropicKey(ending) })
      await miss(user.id, 10 + i, 1)
      const last = {
        position: { chapter: 'chapter-1', page: 1 },
        text: 'Before.',
        citations: [],
        writtenAt: new Date(),
      }
      await saveGuide(db(), user.id, PRIDE, last)
      const response = await ask('pride-and-prejudice', cookie, body(GUIDE))
      if (hangsUp) await hangUpAfter(response, 'word2')
      else await events(response)
      await askedEvents(user.id)
      expect(await getGuide(db(), user.id, PRIDE), ending).toMatchObject({ text: 'Before.' })
    }
  })

  it('still ends the answer well when the guide can’t be kept, and logs it', async () => {
    const { user, cookie } = await reader()
    await miss(user.id, 20, 1)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const tableGone = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await raw`alter table study_guides rename to study_guides_away`
      return stubFetch(input, init)
    }) as typeof fetch
    try {
      const out = await events(await ask('pride-and-prejudice', cookie, body(GUIDE), tableGone))
      expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
      expect(error.mock.calls.map((call) => String(call[0]))).toContainEqual(expect.stringMatching(/^\[study guide\] /))
    } finally {
      await raw`alter table study_guides_away rename to study_guides`
      error.mockRestore()
    }
  })

  it('keeps nothing from an answer cut off at its longest', async () => {
    const { user, cookie } = await reader()
    await miss(user.id, 40, 1)
    const cutOff = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await stubFetch(input, init)
      const text = (await response.text()).replace('"stop_reason":"end_turn"', '"stop_reason":"max_tokens"')
      return new Response(text, { status: response.status, headers: response.headers })
    }) as typeof fetch
    const out = await events(await ask('pride-and-prejudice', cookie, body(GUIDE), cutOff))
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'max_tokens' })
    expect(await getGuide(db(), user.id, PRIDE)).toBeNull()
  })

  it('is written by a GPT model too, and kept without links', async () => {
    const { user, cookie } = await reader({ withKey: null })
    await saveKey(db(), user.id, 'openai', openAiKey())
    await setAiModel(db(), user.id, 'gpt-6-luna')
    await miss(user.id, 30, 1)
    await events(await ask('pride-and-prejudice', cookie, body(GUIDE)))
    expect(await getGuide(db(), user.id, PRIDE)).toMatchObject({
      text: expect.stringContaining('GPT can see'),
      citations: [],
    })
  })
})

/** Questions whose quote the stub copied, word for word or with its case and spacing changed, or ten words of, link to
 * the reader's page; the one whose quote is invented has no citation, and its source is the reader's page too. */
function expectQuizFromJson(event: Event | undefined) {
  const quiz = event as unknown as {
    questions: { question: string; choices: string[]; answer: number; citations: unknown[]; source: unknown }[]
  }
  expect(quiz.questions.map((q) => q.question)).toEqual([1, 2, 3, 4, 5].map((n) => `Stub question ${n}?`))
  const page = {
    pageHref: '/read/pride-and-prejudice/chapter-3/2',
    label: 'Ch. 3 · p. 2',
    citedText: expect.any(String),
  }
  expect(quiz.questions.map((q) => q.citations)).toEqual([[page], [page], [page], [], [page]])
  for (const [i, q] of quiz.questions.entries()) {
    expect(q.choices[q.answer]).toBe(`Right ${i + 1}`)
    expect(q.source).toEqual({ position: { chapter: 'chapter-3', page: 2 }, label: 'Ch. 3 · p. 2' })
  }
}

describe('Ask on a GPT model', () => {
  async function gptReader({ model = 'gpt-6-luna', openai = openAiKey() as string | null, anthropic = false } = {}) {
    const found = await reader({ withKey: anthropic ? anthropicKey() : null })
    if (openai) await saveKey(db(), found.user.id, 'openai', openai)
    await setAiModel(db(), found.user.id, model as Parameters<typeof setAiModel>[2])
    return found
  }

  it('tells the panel which keys are saved and which provider the chosen model needs', async () => {
    const { user, cookie } = await gptReader()
    const setup = () => askSetup(new Request(`${origin}/read/pride-and-prejudice`, { headers: { cookie } }))
    expect(await setup()).toMatchObject({
      signedIn: true,
      hasKey: true,
      keys: { anthropic: false, openai: true },
      model: 'gpt-6-luna',
      provider: 'openai',
    })
    await setAiModel(db(), user.id, 'claude-sonnet-5-5')
    expect(await setup()).toMatchObject({ hasKey: false, provider: 'anthropic', model: 'claude-sonnet-5-5' })
    await saveKey(db(), user.id, 'anthropic', anthropicKey())
    expect(await setup()).toMatchObject({ hasKey: true, keys: { anthropic: true, openai: true } })
  })
})

describe('Ask on a Gemini model', () => {
  async function geminiReader({ model = 'gemini-helium', gemini = geminiKey() as string | null } = {}) {
    const found = await reader({ withKey: null })
    if (gemini) await saveKey(db(), found.user.id, 'gemini', gemini)
    await setAiModel(db(), found.user.id, model as Parameters<typeof setAiModel>[2])
    return found
  }

  it('streams the answer through Gemini on the reader’s key, with no citation events', async () => {
    const { user, cookie } = await geminiReader()
    const setup = await askSetup(new Request(`${origin}/read/pride-and-prejudice`, { headers: { cookie } }))
    expect(setup).toMatchObject({
      signedIn: true,
      hasKey: true,
      keys: { anthropic: false, openai: false, gemini: true },
      model: 'gemini-helium',
      provider: 'gemini',
    })
    const response = await ask('pride-and-prejudice', cookie)
    expect(response.status).toBe(200)
    const out = await events(response)
    expect(out.map((e) => e.type)).toEqual(['text', 'text', 'done'])
    expect(out[0]?.text).toMatch(/^Gemini can see \d+ pages of the book\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const [audit] = await askedEvents(user.id)
    expect(audit).toMatchObject({
      model: 'gemini-helium',
      provider: 'gemini',
      servedBy: 'gemini-helium',
      inputTokens: 200,
      cacheReadTokens: 1_000,
      outputTokens: 64,
      stop: 'end_turn',
    })
  })

  it('returns structured quiz output and maps Gemini errors', async () => {
    const { cookie } = await geminiReader()
    const quizResponse = await ask(
      'pride-and-prejudice',
      cookie,
      body({ question: 'Quiz me on what I’ve read so far.', action: 'quiz' }),
    )
    const quizEvents = await events(quizResponse)
    expect(quizEvents.some((e) => e.type === 'quiz')).toBe(true)
    expect(quizEvents.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })

    const { cookie: badCookie } = await geminiReader({ gemini: geminiKey(STUB_GEMINI_KEYS.billing) })
    const badEvents = await events(await ask('pride-and-prejudice', badCookie))
    expect(badEvents).toEqual([{ type: 'error', code: 'billing' }])

    const { cookie: refusedCookie } = await geminiReader({ gemini: geminiKey(STUB_GEMINI_KEYS.refusal) })
    const refusedEvents = await events(await ask('pride-and-prejudice', refusedCookie))
    expect(refusedEvents).toEqual([{ type: 'done', stop: 'refusal' }])
  })
})

describe('Ask on a GPT model (continued)', () => {
  async function gptReader({ model = 'gpt-6-luna', openai = openAiKey() as string | null, anthropic = false } = {}) {
    const found = await reader({ withKey: anthropic ? anthropicKey() : null })
    if (openai) await saveKey(db(), found.user.id, 'openai', openai)
    await setAiModel(db(), found.user.id, model as Parameters<typeof setAiModel>[2])
    return found
  }

  it('streams the answer through OpenAI on the reader’s key, with no citation events', async () => {
    const { user, cookie } = await gptReader()
    const response = await ask('pride-and-prejudice', cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8')
    const out = await events(response)
    expect(out.map((e) => e.type)).toEqual(['text', 'text', 'done'])
    expect(out[0]?.text).toMatch(/^GPT can see \d+ pages of the book\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })

    const [audit] = await askedEvents(user.id)
    expect(audit).toEqual({
      book: 'pride-and-prejudice',
      model: 'gpt-6-luna',
      provider: 'openai',
      servedBy: 'gpt-6-luna-2026-10-01',
      inputTokens: 200,
      cacheReadTokens: 1_000,
      cacheWriteTokens: 0,
      outputTokens: 64,
      wholeBook: false,
      highlights: 0,
      action: null,
      items: null,
      stop: 'end_turn',
    })
    expect(JSON.stringify(await raw`select * from audit_events`)).not.toContain('proud')
    const [row] = await raw<
      { last_used_at: Date | null }[]
    >`select last_used_at from api_keys where provider = 'openai'`
    expect(row?.last_used_at).not.toBeNull()
  })

  it('sends GPT the same pages Claude gets, the quote and a saved prompt', async () => {
    const claude = await reader()
    const gpt = await gptReader()
    const pages = async (cookie: string, payload: unknown) =>
      Number(
        /can see (\d+) pages/.exec(
          String((await events(await ask('pride-and-prejudice', cookie, payload)))[0]?.text),
        )?.[1],
      )
    for (const payload of [body(), body({ wholeBook: true })]) {
      expect(await pages(gpt.cookie, payload)).toBe(await pages(claude.cookie, payload))
    }
    const quoted = await events(await ask('pride-and-prejudice', gpt.cookie, body({ quote: 'He was the proudest' })))
    expect(quoted[0]?.text).toContain('and the passage you selected')
    const prompt = await createPrompt(db(), gpt.user.id, {
      name: 'Who',
      instruction: 'List the people',
      appliesTo: 'pages',
    })
    if (typeof prompt === 'string') throw new Error(prompt)
    const ran = await events(await ask('pride-and-prejudice', gpt.cookie, body({ question: 'Who', prompt: prompt.id })))
    expect(ran[0]?.text).toContain('Prompt: List the people.')
  })

  it('uses the OpenAI key for a GPT model and the Anthropic key for a Claude one', async () => {
    const both = await gptReader({ anthropic: true })
    expect((await events(await ask('pride-and-prejudice', both.cookie)))[0]?.text).toMatch(/^GPT can see/)
    await setAiModel(db(), both.user.id, 'claude-haiku-5-5')
    expect((await events(await ask('pride-and-prejudice', both.cookie)))[0]?.text).toMatch(/^I can see/)
    expect((await askedEvents(both.user.id)).map((a) => a.provider)).toEqual(['openai', 'anthropic'])
  })

  it('is 409 no_key with a GPT model and only an Anthropic key, and never falls back to Claude', async () => {
    const { user, cookie } = await gptReader({ openai: null, anthropic: true })
    const response = await ask('pride-and-prejudice', cookie)
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
    const claudeOnly = await reader()
    await setAiModel(db(), claudeOnly.user.id, 'claude-haiku-5-5')
    await raw`delete from api_keys where user_id = ${claudeOnly.user.id}`
    await saveKey(db(), claudeOnly.user.id, 'openai', openAiKey())
    const noAnthropic = await ask('pride-and-prejudice', claudeOnly.cookie)
    expect([noAnthropic.status, await noAnthropic.json()]).toEqual([409, { error: 'no_key' }])
    expect(await askedEvents(user.id)).toEqual([])
  })

  it('makes a quiz in JSON, linking each question whose quote it finds to its page, and the rest to the reader’s', async () => {
    const { user, cookie } = await gptReader()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Quiz me', action: 'quiz' })))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    expectQuizFromJson(out[0])
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'quiz', items: 5, provider: 'openai' })
  })

  it('makes a mixed quiz in JSON', async () => {
    const { cookie } = await gptReader()
    const asked = body({ question: 'Quiz me', action: 'quiz', mixed: true })
    const out = await events(await ask('pride-and-prejudice', cookie, asked))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    expect(out[0]?.questions).toMatchObject(MIXED_ORDER.map((kind) => (kind === 'choice' ? {} : { kind })))
  })

  it('makes flashcards in JSON', async () => {
    const { user, cookie } = await gptReader()
    const out = await events(
      await ask('pride-and-prejudice', cookie, body({ question: 'Cards', action: 'flashcards' })),
    )
    expect(out.map((e) => e.type)).toEqual(['cards', 'done'])
    expect(out[0]?.cards).toHaveLength(8)
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'flashcards', items: 8 })
  })

  it('runs the other actions on GPT', async () => {
    const { user, cookie } = await gptReader()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Recap', action: 'recap' })))
    expect(out[0]?.text).toContain('Request: recap.')
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'recap', provider: 'openai' })
  })

  describe('maps every OpenAI failure to its code', () => {
    const cases: [string, string][] = [
      [STUB_OPENAI_KEYS.rejected, 'key_rejected'],
      [STUB_OPENAI_KEYS.billing, 'billing'],
      [STUB_OPENAI_KEYS.rateLimited, 'busy'],
      [STUB_OPENAI_KEYS.down, 'busy'],
      [STUB_OPENAI_KEYS.tooLong, 'too_long'],
      [STUB_OPENAI_KEYS.midStreamError, 'busy'],
      [STUB_OPENAI_KEYS.failedResponse, 'failed'],
    ]
    for (const [ending, code] of cases) {
      it(`${ending} → ${code}`, async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
          const { user, cookie } = await gptReader({ openai: openAiKey(ending) })
          const out = await events(await ask('pride-and-prejudice', cookie))
          expect(out.at(-1)).toEqual({ type: 'error', code })
          expect(out.some((e) => e.type === 'citation')).toBe(false)
          expect((await askedEvents(user.id))[0]).toMatchObject({ error: code, provider: 'openai' })
          expect(errors.mock.calls.join(' ')).not.toContain(openAiKey(ending))
        } finally {
          errors.mockRestore()
        }
      })
    }

    it('a refusal ends with stop "refusal"', async () => {
      const { user, cookie } = await gptReader({ openai: openAiKey(STUB_OPENAI_KEYS.refusal) })
      const out = await events(await ask('pride-and-prejudice', cookie))
      expect(out).toEqual([{ type: 'done', stop: 'refusal' }])
      expect((await askedEvents(user.id))[0]).toMatchObject({ stop: 'refusal' })
    })
  })

  it('aborts the upstream call when the browser goes away, and audits it as stopped', async () => {
    const { user, cookie } = await gptReader({ openai: openAiKey(STUB_OPENAI_KEYS.slow) })
    const stats = async () =>
      ((await (await openAiStub(new Request('http://stub/stats'))).json()) as { aborted: number }).aborted
    const before = await stats()
    await hangUpAfter(await ask('pride-and-prejudice', cookie), 'word2')
    expect((await askedEvents(user.id))[0]).toMatchObject({ error: 'stopped', provider: 'openai' })
    expect(await stats()).toBe(before + 1)
  })
})

describe('Ask on the reader’s own endpoint', () => {
  const config = getConfig()
  let stub: CompatibleStub
  beforeAll(async () => {
    stub = await startCompatibleStub()
  })
  afterAll(() => stub.close())
  beforeEach(() => {
    config.aiEndpointPrivate = true
    stub.seen.length = 0
  })
  afterEach(() => {
    config.aiEndpointPrivate = false
  })

  async function endpointReader({ model = 'stub-llama', contextTokens = 32_000, keyed = false, baseUrl = '' } = {}) {
    const found = await reader({ withKey: null })
    await saveEndpoint(db(), found.user.id, {
      baseUrl: baseUrl || (keyed ? stub.keyed : stub.base),
      model,
      contextTokens,
    })
    if (keyed) await saveKey(db(), found.user.id, 'compatible', STUB_ENDPOINT_KEY)
    await setAiModel(db(), found.user.id, 'compatible')
    return found
  }

  const chatRequests = () =>
    stub.seen.filter((r) => r.path.endsWith('/chat/completions')).map((r) => r.body as Record<string, unknown>)

  it('tells the panel the endpoint is ready without a key', async () => {
    const { cookie } = await endpointReader()
    const setup = await askSetup(new Request(`${origin}/read/pride-and-prejudice`, { headers: { cookie } }))
    expect(setup).toMatchObject({
      hasKey: true,
      keys: { anthropic: false, openai: false, compatible: true },
      model: 'compatible',
      provider: 'compatible',
    })
  })

  it('streams the answer from the endpoint with no key, and audits its usage', async () => {
    const { user, cookie } = await endpointReader()
    const response = await ask('pride-and-prejudice', cookie)
    expect(response.status).toBe(200)
    const out = await events(response)
    expect(out.map((e) => e.type)).toEqual(['text', 'text', 'done'])
    expect(out[0]?.text).toMatch(/^Your model can see \d+ pages of the book\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    const [sent] = chatRequests()
    expect(sent).toMatchObject({
      model: 'stub-llama',
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8_000,
    })
    const messages = sent?.messages as { role: string; content: string }[]
    expect(messages[0]?.role).toBe('system')
    expect(messages[0]?.content).toMatch(/^You answer a reader/)
    expect(messages[1]?.content).toMatch(/^<document title="Pride and Prejudice: /)
    expect(stub.seen.at(-1)?.authorization).toBeNull()
    expect((await askedEvents(user.id))[0]).toEqual({
      book: 'pride-and-prejudice',
      model: 'stub-llama',
      provider: 'compatible',
      servedBy: 'stub-llama',
      inputTokens: 900,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 40,
      wholeBook: false,
      highlights: 0,
      action: null,
      items: null,
      stop: 'end_turn',
    })
  })

  it('sends a saved key as a bearer token', async () => {
    const { cookie } = await endpointReader({ keyed: true })
    const out = await events(await ask('pride-and-prejudice', cookie))
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(stub.seen.at(-1)?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
    const [row] = await raw<{ last_used_at: Date | null }[]>`
      select last_used_at from api_keys where provider = 'compatible'`
    expect(row?.last_used_at).not.toBeNull()
  })

  it('fits the book to the model’s context, the nearest pages first, and still answers', async () => {
    const { cookie } = await endpointReader({ contextTokens: 8_000 })
    const late = body({ position: { chapter: 'chapter-40', page: 1 } })
    const out = await events(await ask('pride-and-prejudice', cookie, late))
    expect(out[0]?.text).toMatch(/^Your model can see \d+ pages of the book\. Earlier pages left out\. $/)
    expect(out.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(chatRequests()[0]?.max_tokens).toBe(2_000)
    const whole = await ask('pride-and-prejudice', cookie, body({ wholeBook: true }))
    expect([whole.status, await whole.json()]).toEqual([413, { error: 'too_long' }])
  })

  it('leaves room in the context for the history, the passage and the highlights, sending fewer pages', async () => {
    const { cookie } = await endpointReader({ contextTokens: 16_000 })
    const late = { position: { chapter: 'chapter-40', page: 1 } }
    const pages = async (payload: unknown) =>
      Number(
        /can see (\d+) pages/.exec(
          String((await events(await ask('pride-and-prejudice', cookie, payload)))[0]?.text),
        )?.[1],
      )
    const alone = await pages(body(late))
    const history = [
      { role: 'user', text: 'Tell me about the ball.' },
      { role: 'assistant', text: 'y '.repeat(5_000) },
    ]
    const withHistory = await pages(body({ ...late, history }))
    expect(alone).toBeGreaterThan(0)
    expect(withHistory).toBeLessThan(alone)
    const tiny = await endpointReader({ contextTokens: 4_000 })
    const crowded = body({ ...late, history: [{ role: 'assistant', text: 'z '.repeat(7_000) }] })
    const over = await ask('pride-and-prejudice', tiny.cookie, crowded)
    expect([over.status, await over.json()]).toEqual([413, { error: 'too_long' }])
  })

  it('sends the endpoint the tutor part in the last message, with the system prompt unchanged', async () => {
    const { cookie } = await endpointReader()
    await events(await ask('pride-and-prejudice', cookie, body({ tutor: true })))
    await events(await ask('pride-and-prejudice', cookie, body()))
    const [tutored, typed] = chatRequests().map((r) => r.messages as { role: string; content: string }[])
    expect(tutored?.at(-1)?.content).toContain(`${TUTOR_PART}\n\nTheir question:\n${QUESTION}`)
    expect(typed?.at(-1)?.content).not.toContain(TUTOR_PART)
    expect(tutored?.[0]).toEqual(typed?.[0])
  })

  it('runs Explain, recaps and saved prompts on the endpoint', async () => {
    const { user, cookie } = await endpointReader()
    const explained = await events(
      await ask('pride-and-prejudice', cookie, body({ question: 'Explain', action: 'explain', quote: 'proud' })),
    )
    expect(explained[0]?.text).toContain('and the passage you selected')
    const recap = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Recap', action: 'recap' })))
    expect(recap[0]?.text).toContain('Request: recap.')
    const prompt = await createPrompt(db(), user.id, {
      name: 'Who',
      instruction: 'List the people',
      appliesTo: 'pages',
    })
    if (typeof prompt === 'string') throw new Error(prompt)
    const ran = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Who', prompt: prompt.id })))
    expect(ran[0]?.text).toContain('Prompt: List the people.')
  })

  it('maps the endpoint’s stops to Claude’s words, and audits zeros when it sends no usage', async () => {
    const cases: [string, string][] = [
      [STUB_ENDPOINT_BEHAVIOURS.long, 'max_tokens'],
      [STUB_ENDPOINT_BEHAVIOURS.filtered, 'refusal'],
      [STUB_ENDPOINT_BEHAVIOURS.quiet, 'end_turn'],
    ]
    for (const [model, stop] of cases) {
      const { user, cookie } = await endpointReader({ model })
      const out = await events(await ask('pride-and-prejudice', cookie))
      expect(out.at(-1), model).toEqual({ type: 'done', stop })
      if (model === STUB_ENDPOINT_BEHAVIOURS.quiet)
        expect((await askedEvents(user.id))[0]).toMatchObject({ inputTokens: 0, outputTokens: 0 })
    }
  })

  it('says a stream that ends without a stop failed, and a server error is busy', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cut = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.cut })
    expect((await events(await ask('pride-and-prejudice', cut.cookie))).at(-1)).toEqual({
      type: 'error',
      code: 'failed',
    })
    const down = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.down })
    expect((await events(await ask('pride-and-prejudice', down.cookie))).at(-1)).toEqual({
      type: 'error',
      code: 'busy',
    })
    expect((await askedEvents(down.user.id))[0]).toMatchObject({ error: 'busy', provider: 'compatible' })
    errors.mockRestore()
  })

  it('makes a quiz to the JSON schema, without streaming its text', async () => {
    const { user, cookie } = await endpointReader()
    const out = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Quiz me', action: 'quiz' })))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    expectQuizFromJson(out[0])
    expect(chatRequests()[0]?.response_format).toEqual({
      type: 'json_schema',
      json_schema: expect.objectContaining({ name: 'quiz', strict: true }),
    })
    expect((await askedEvents(user.id))[0]).toMatchObject({ action: 'quiz', items: 5, provider: 'compatible' })
  })

  it('makes a mixed quiz to its schema, or to any JSON object', async () => {
    for (const model of [undefined, STUB_ENDPOINT_BEHAVIOURS.objectOnly]) {
      const { cookie } = await endpointReader(model ? { model } : {})
      const asked = body({ question: 'Quiz me', action: 'quiz', mixed: true })
      const out = await events(await ask('pride-and-prejudice', cookie, asked))
      expect(out[0]?.questions, model).toMatchObject(MIXED_ORDER.map((kind) => (kind === 'choice' ? {} : { kind })))
    }
  })

  it('makes flashcards to the JSON schema', async () => {
    const { cookie } = await endpointReader()
    const out = await events(
      await ask('pride-and-prejudice', cookie, body({ question: 'Cards', action: 'flashcards' })),
    )
    expect(out.map((e) => e.type)).toEqual(['cards', 'done'])
    expect(out[0]?.cards).toHaveLength(8)
  })

  it('asks once more for any JSON object, with the schema in the prompt, when the endpoint refuses a schema', async () => {
    const { cookie } = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.objectOnly })
    const out = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Quiz me', action: 'quiz' })))
    expect(out.map((e) => e.type)).toEqual(['quiz', 'done'])
    expectQuizFromJson(out[0])
    const [refused, retried] = chatRequests()
    expect(refused?.response_format).toMatchObject({ type: 'json_schema' })
    expect(retried?.response_format).toEqual({ type: 'json_object' })
    expect(chatRequests()).toHaveLength(2)
  })

  it('stops collecting a quiz past 256 KB of text, and says it came back in the wrong format', async () => {
    const { user, cookie } = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.padded })
    const out = await events(await ask('pride-and-prejudice', cookie, body({ question: 'Quiz me', action: 'quiz' })))
    expect(out).toEqual([{ type: 'error', code: 'bad_format' }])
    expect((await askedEvents(user.id))[0]).toMatchObject({ error: 'bad_format', items: null })
  })

  it('logs an endpoint’s failure by its status only, never the body it answered with', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cookie } = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.echo })
    const out = await events(await ask('pride-and-prejudice', cookie))
    expect(out).toEqual([{ type: 'error', code: 'failed' }])
    const logged = errors.mock.calls.flat().join('\n')
    expect(logged).toContain('[ask] ')
    expect(logged).toContain('422')
    expect(logged).not.toContain('truth universally acknowledged')
    expect(logged).not.toContain('You answer a reader')
    errors.mockRestore()
  })

  it('says an endpoint that is down is unreachable', async () => {
    const stopped = await startCompatibleStub()
    await stopped.close()
    const { user, cookie } = await endpointReader({ baseUrl: stopped.base })
    const out = await events(await ask('pride-and-prejudice', cookie))
    expect(out).toEqual([{ type: 'error', code: 'unreachable' }])
    expect((await askedEvents(user.id))[0]).toMatchObject({ error: 'unreachable', provider: 'compatible' })
  })

  it('refuses a private address on every call once the setting is off, as unreachable', async () => {
    const { cookie } = await endpointReader()
    config.aiEndpointPrivate = false
    const out = await events(await ask('pride-and-prejudice', cookie))
    expect(out).toEqual([{ type: 'error', code: 'unreachable' }])
    expect(stub.seen).toEqual([])
  })

  it('is 409 no_key with the endpoint chosen but none saved', async () => {
    const { user, cookie } = await reader({ withKey: anthropicKey() })
    await setAiModel(db(), user.id, 'compatible')
    const response = await ask('pride-and-prejudice', cookie)
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
  })

  it('aborts the upstream call when the browser goes away, and audits it as stopped', async () => {
    const { user, cookie } = await endpointReader({ model: STUB_ENDPOINT_BEHAVIOURS.slow })
    await hangUpAfter(await ask('pride-and-prejudice', cookie), 'word2')
    expect((await askedEvents(user.id))[0]).toMatchObject({ error: 'stopped', provider: 'compatible' })
  })
})

describe('the setup the lookup card reads', () => {
  it('says whether the reader’s lookups are saved to their words: on until they turn it off', async () => {
    const { user, cookie } = await reader()
    const setup = () => askSetup(new Request(`${origin}/read/pride-and-prejudice`, { headers: { cookie } }))
    expect(await setup()).toMatchObject({ signedIn: true, saveWords: true })
    await raw`update users set save_words = false where id = ${user.id}`
    expect(await setup()).toMatchObject({ signedIn: true, saveWords: false })
  })
})
