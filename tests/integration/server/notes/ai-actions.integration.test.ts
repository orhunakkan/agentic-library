import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleNoteCreate } from '~/server/notes/actions'
import { handleNoteAi } from '~/server/notes/ai-actions'
import { pageImage } from '~/server/notes/page-image'
import { saveNotePage } from '~/server/notes/store'
import { NOTE_AI_LIMIT, NOTE_SAVE_LIMIT } from '~/server/rate-limit'
import { setAiModel } from '~/server/users'
import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'
import { anthropicKey, anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, STUB_ENDPOINT_BEHAVIOURS, startCompatibleStub } from '../../../stubs/compatible-stub'
import { openAiStub } from '../../../stubs/openai-stub'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { sessionCookie, testUser } from '../../../support/server/users'

/** The page renderer, spied on so a test can see a page isn't drawn for a request the quota refuses. */
vi.mock('~/server/notes/page-image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/notes/page-image')>()
  return { ...actual, pageImage: vi.fn(actual.pageImage) }
})

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {
  vi.mocked(pageImage).mockClear()
})

const config = getConfig()
const origin = config.appOrigin

/** A fetch to the Anthropic and OpenAI stubs that counts the calls it makes. */
function capturing() {
  const sent: Record<string, unknown>[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(JSON.parse(await request.clone().text()) as Record<string, unknown>)
    return request.url.startsWith(config.openAiApiBase) ? openAiStub(request) : anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

let users = 0
async function reader({ withKey = anthropicKey() as string | null } = {}) {
  const user = await testUser(db(), `scribe-${++users}`, null, 'member')
  if (withKey) await saveKey(db(), user.id, 'anthropic', withKey)
  return { user, cookie: await sessionCookie(db(), user.id) }
}

const inked = (x: number): NotePage => ({
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] }],
})

const ON_PAGE = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }

/** Makes a note of these pages, attached where `link` says, and answers its id, revision and page ids. */
async function note(cookie: string, pages: NotePage[], link?: unknown) {
  const entries = pages.map((page) => ({ id: crypto.randomUUID(), page }))
  const response = await handleNoteCreate(
    new Request(`${origin}/account/notes`, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id: crypto.randomUUID(), pages: entries, ...(link ? { link } : {}) }),
    }),
  )
  expect(response.status).toBe(201)
  const { id, revision } = (await response.json()) as { id: string; revision: number }
  return { id, revision, pageIds: entries.map((entry) => entry.id) }
}

function ask(id: string, cookie: string | null, body: unknown, fetch?: typeof globalThis.fetch) {
  return handleNoteAi(
    new Request(`${origin}/account/notes/${id}/ai`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    id,
    { fetch },
  )
}

const json = async (response: Response) => [response.status, await response.json()]

const audits = (userId: number) => raw<{ detail: Record<string, unknown> }[]>`
  select detail from audit_events where event = 'note.ai_used' and user_id = ${userId} order by at, id`

describe('POST /account/notes/<id>/ai', () => {
  it('reads a page with the reader’s Ask model and key, keeps its text, and audits one use', async () => {
    const { user, cookie } = await reader()
    await setAiModel(db(), user.id, 'claude-sonnet-5-5')
    const made = await note(cookie, [inked(1), inked(2)])
    const pageId = made.pageIds[1] ?? ''
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, cookie, { action: 'read', pageId }, fetch))).toEqual([
      200,
      {
        action: 'read',
        text: {
          pageId,
          text: 'Stub handwriting',
          model: 'claude-sonnet-5-5',
          readAt: expect.any(String),
          current: true,
          own: null,
        },
      },
    ])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ model: 'claude-sonnet-5-5' })
    expect(JSON.stringify(sent[0])).toContain('"media_type":"image/png"')
    expect((await audits(user.id)).map((a) => a.detail)).toEqual([
      { note: made.id, action: 'read', model: 'claude-sonnet-5-5', inputTokens: 1_600, outputTokens: 20 },
    ])
    expect(await raw`select text from note_page_texts where page_id = ${pageId}`).toEqual([
      { text: 'Stub handwriting' },
    ])
  })

  it('answers a page read again unchanged without a call or quota, and calls again once the page is saved', async () => {
    const { user, cookie } = await reader()
    const made = await note(cookie, [inked(1)])
    const pageId = made.pageIds[0] ?? ''
    await ask(made.id, cookie, { action: 'read', pageId }, capturing().fetch)
    const again = capturing()
    const [status, answer] = await json(await ask(made.id, cookie, { action: 'read', pageId }, again.fetch))
    expect([status, answer.text.current]).toEqual([200, true])
    expect(again.sent).toHaveLength(0)
    expect(await audits(user.id)).toHaveLength(1)

    await saveNotePage(db(), user.id, made.id, pageId, inked(7), made.revision)
    const changed = capturing()
    expect((await ask(made.id, cookie, { action: 'read', pageId }, changed.fetch)).status).toBe(200)
    expect(changed.sent).toHaveLength(1)
    expect(await audits(user.id)).toHaveLength(2)
  })

  it('settles the use with the error when the model fails, and keeps no text', async () => {
    const { user, cookie } = await reader({ withKey: anthropicKey(STUB_KEYS.rejected) })
    const made = await note(cookie, [inked(1)])
    expect(
      await json(await ask(made.id, cookie, { action: 'read', pageId: made.pageIds[0] }, capturing().fetch)),
    ).toEqual([502, { error: 'key_rejected' }])
    expect((await audits(user.id)).map((a) => a.detail)).toEqual([
      {
        note: made.id,
        action: 'read',
        model: 'claude-opus-5-5',
        error: 'key_rejected',
        inputTokens: 0,
        outputTokens: 0,
      },
    ])
    expect(await raw`select 1 from note_page_texts`).toHaveLength(0)
  })

  it('sends a reader with no key for their model’s provider, or no endpoint, to set one up', async () => {
    const noKey = await reader({ withKey: null })
    const made = await note(noKey.cookie, [inked(1)])
    const body = { action: 'read', pageId: made.pageIds[0] }
    expect(await json(await ask(made.id, noKey.cookie, body))).toEqual([409, { error: 'no_key' }])
    await setAiModel(db(), noKey.user.id, 'gpt-6-luna')
    expect(await json(await ask(made.id, noKey.cookie, body))).toEqual([409, { error: 'no_key' }])
    await setAiModel(db(), noKey.user.id, 'compatible')
    expect(await json(await ask(made.id, noKey.cookie, body))).toEqual([409, { error: 'no_key' }])
  })

  it('refuses someone else’s note, a page the note doesn’t have, and an empty page', async () => {
    const owner = await reader()
    const stranger = await reader()
    const made = await note(owner.cookie, [inked(1), EMPTY_PAGE])
    const [inkedPage = '', emptyPage = ''] = made.pageIds
    expect(await json(await ask(made.id, stranger.cookie, { action: 'read', pageId: inkedPage }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await json(await ask(made.id, owner.cookie, { action: 'read', pageId: crypto.randomUUID() }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await json(await ask('not-a-note', owner.cookie, { action: 'summary' }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await json(await ask(made.id, owner.cookie, { action: 'read', pageId: emptyPage }))).toEqual([
      400,
      { error: 'empty' },
    ])
    expect(await audits(owner.user.id)).toHaveLength(0)
  })

  it('refuses a reader who isn’t signed in, and a body that isn’t one it takes', async () => {
    const { cookie } = await reader()
    const made = await note(cookie, [inked(1)])
    expect(await json(await ask(made.id, null, { action: 'summary' }))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await ask(made.id, cookie, { action: 'read' }))).toEqual([400, { error: 'invalid' }])
    expect(await json(await ask(made.id, cookie, `{"action":"summary","x":"${'x'.repeat(262_144)}"}`))).toEqual([
      413,
      { error: 'invalid' },
    ])
  })

  it('summarises only once every inked page is read, naming those that aren’t', async () => {
    const { user, cookie } = await reader()
    const made = await note(cookie, [inked(1), EMPTY_PAGE, inked(3)])
    const [first = '', , third = ''] = made.pageIds
    expect(await json(await ask(made.id, cookie, { action: 'summary' }))).toEqual([
      409,
      { error: 'unread', pageIds: [first, third] },
    ])
    await ask(made.id, cookie, { action: 'read', pageId: third }, capturing().fetch)
    expect(await json(await ask(made.id, cookie, { action: 'summary' }))).toEqual([
      409,
      { error: 'unread', pageIds: [first] },
    ])
    await ask(made.id, cookie, { action: 'read', pageId: first }, capturing().fetch)
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, cookie, { action: 'summary' }, fetch))).toEqual([
      200,
      { action: 'summary', summary: 'Stub summary of 2 pages.\n\n- Stub point', model: 'claude-opus-5-5' },
    ])
    expect(sent).toHaveLength(1)
    expect((await audits(user.id)).map((a) => a.detail.action)).toEqual(['read', 'read', 'summary'])
  })

  it('answers a question from the pages’ text, by their numbers in the note, auditing the use without the question', async () => {
    const { user, cookie } = await reader()
    const made = await note(cookie, [inked(1), EMPTY_PAGE, inked(3)])
    const [first = '', , third = ''] = made.pageIds
    const question = { action: 'ask', question: 'Why does it rise?', turns: [] as unknown[] }
    expect(await json(await ask(made.id, cookie, question))).toEqual([
      409,
      { error: 'unread', pageIds: [first, third] },
    ])
    for (const pageId of [first, third]) await ask(made.id, cookie, { action: 'read', pageId }, capturing().fetch)
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, cookie, question, fetch))).toEqual([
      200,
      {
        action: 'ask',
        answer: 'Stub answer to “Why does it rise?” after 0 turns.',
        pages: [1, 3],
        model: 'claude-opus-5-5',
      },
    ])
    expect(sent).toHaveLength(1)
    const turns = [{ question: 'Earlier?', answer: 'Yes.' }]
    expect(await json(await ask(made.id, cookie, { ...question, turns }, fetch))).toMatchObject([
      200,
      { answer: 'Stub answer to “Why does it rise?” after 1 turns.' },
    ])
    const uses = (await audits(user.id)).map((audit) => audit.detail)
    expect(uses.at(-1)).toEqual({
      note: made.id,
      action: 'ask',
      model: 'claude-opus-5-5',
      inputTokens: 1_600,
      outputTokens: 20,
    })
    expect(JSON.stringify(uses)).not.toContain('rise')
  })

  it('refuses a question about someone else’s note, one with no ink, or one past the hour’s limit', async () => {
    const owner = await reader()
    const stranger = await reader()
    const question = { action: 'ask', question: 'Why?', turns: [] }
    const made = await note(owner.cookie, [inked(1)])
    expect(await json(await ask(made.id, stranger.cookie, question))).toEqual([404, { error: 'not_found' }])
    const empty = await note(owner.cookie, [EMPTY_PAGE])
    expect(await json(await ask(empty.id, owner.cookie, question))).toEqual([400, { error: 'empty' }])
    const correct = { action: 'correct', pageId: made.pageIds[0], text: 'Mine', basedOn: null, revision: made.revision }
    await ask(made.id, owner.cookie, correct)
    await spend(db(), owner.user.id, 'note-ai', NOTE_AI_LIMIT.max)
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, owner.cookie, question, fetch))).toEqual([
      429,
      { error: 'rate', retryAt: expect.any(String) },
    ])
    expect(sent).toHaveLength(0)
  })

  it('refuses a summary of a note with no ink', async () => {
    const { cookie } = await reader()
    const made = await note(cookie, [EMPTY_PAGE])
    expect(await json(await ask(made.id, cookie, { action: 'summary' }))).toEqual([400, { error: 'empty' }])
  })

  it('makes cards only for a note attached to a book, with the book and the note’s place', async () => {
    const { cookie } = await reader()
    const loose = await note(cookie, [inked(1)])
    await ask(loose.id, cookie, { action: 'read', pageId: loose.pageIds[0] }, capturing().fetch)
    expect(await json(await ask(loose.id, cookie, { action: 'cards' }))).toEqual([409, { error: 'no_book' }])

    const attached = await note(cookie, [inked(1)], ON_PAGE)
    await ask(attached.id, cookie, { action: 'read', pageId: attached.pageIds[0] }, capturing().fetch)
    const { sent, fetch } = capturing()
    const [status, answer] = await json(await ask(attached.id, cookie, { action: 'cards' }, fetch))
    expect(status).toBe(200)
    expect(answer).toMatchObject({
      action: 'cards',
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      position: { chapter: 'chapter-6', page: 2 },
      model: 'claude-opus-5-5',
    })
    expect(answer.cards).toHaveLength(3)
    expect(JSON.stringify(sent[0])).toContain('Pride and Prejudice')
  })

  it('refuses a use past the hourly limit, saying when the next is allowed', async () => {
    const { user, cookie } = await reader()
    const made = await note(cookie, [inked(1)])
    await spend(db(), user.id, 'note-ai', NOTE_AI_LIMIT.max)
    const { sent, fetch } = capturing()
    const [status, answer] = await json(await ask(made.id, cookie, { action: 'read', pageId: made.pageIds[0] }, fetch))
    expect([status, answer.error, typeof answer.retryAt]).toEqual([429, 'rate', 'string'])
    expect(sent).toHaveLength(0)
    /** Drawing a page is the server's own work, so a refused request doesn't do it. */
    expect(pageImage).not.toHaveBeenCalled()
  })

  it('keeps a text the reader typed, with no key, no call and no AI use, and removes it when it is emptied', async () => {
    const { user, cookie } = await reader({ withKey: null })
    const made = await note(cookie, [inked(1)])
    const correct = { action: 'correct', pageId: made.pageIds[0], revision: made.revision }
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, cookie, { ...correct, text: ' By hand\n', basedOn: null }, fetch))).toEqual([
      200,
      {
        action: 'correct',
        text: {
          pageId: made.pageIds[0],
          text: 'By hand',
          model: null,
          readAt: expect.any(String),
          current: true,
          own: { text: 'By hand', at: expect.any(String) },
        },
      },
    ])
    expect(await json(await ask(made.id, cookie, { ...correct, text: '', basedOn: 'By hand' }, fetch))).toEqual([
      200,
      { action: 'correct', text: null },
    ])
    expect(sent).toHaveLength(0)
    expect(await audits(user.id)).toHaveLength(0)
  })

  it('refuses a text based on another, answering the one there, and one for a note saved since', async () => {
    const { user, cookie } = await reader({ withKey: null })
    const made = await note(cookie, [inked(1)])
    const [pageId = ''] = made.pageIds
    const correct = { action: 'correct', pageId, text: 'Mine', basedOn: 'Not there', revision: made.revision }
    expect(await json(await ask(made.id, cookie, correct))).toEqual([409, { error: 'changed', text: null }])
    await ask(made.id, cookie, { ...correct, text: 'From another tab', basedOn: null })
    expect(await json(await ask(made.id, cookie, correct))).toMatchObject([
      409,
      { error: 'changed', text: { pageId, text: 'From another tab', own: { text: 'From another tab' } } },
    ])
    await saveNotePage(db(), user.id, made.id, pageId, inked(2), made.revision)
    expect(await json(await ask(made.id, cookie, { ...correct, basedOn: 'From another tab' }))).toEqual([
      409,
      { error: 'conflict' },
    ])
  })

  it('refuses a text too long, for a page with no ink, or for a page that isn’t the reader’s', async () => {
    const owner = await reader({ withKey: null })
    const stranger = await reader({ withKey: null })
    const made = await note(owner.cookie, [inked(1), EMPTY_PAGE])
    const [pageId, emptyPage] = made.pageIds
    const correct = { action: 'correct', pageId, text: 'Mine', basedOn: null, revision: made.revision }
    expect(await json(await ask(made.id, owner.cookie, { ...correct, text: 'x'.repeat(5_001) }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await json(await ask(made.id, owner.cookie, { ...correct, pageId: emptyPage }))).toEqual([
      400,
      { error: 'empty' },
    ])
    for (const body of [correct, { action: 'drop-own', pageId }]) {
      expect(await json(await ask(made.id, stranger.cookie, body))).toEqual([404, { error: 'not_found' }])
    }
    expect(await json(await ask(made.id, owner.cookie, { action: 'drop-own', pageId }))).toEqual([
      404,
      { error: 'not_found' },
    ])
  })

  it('reads a changed page with the reader’s text in the message, and keeps it until they drop it', async () => {
    const { user, cookie } = await reader()
    const made = await note(cookie, [inked(1)])
    const [pageId = ''] = made.pageIds
    const correct = { action: 'correct', pageId, text: 'Keynes', basedOn: null, revision: made.revision }
    await ask(made.id, cookie, correct)
    const unchanged = capturing()
    expect(await json(await ask(made.id, cookie, { action: 'read', pageId }, unchanged.fetch))).toMatchObject([
      200,
      { text: { text: 'Keynes' } },
    ])
    expect(unchanged.sent).toHaveLength(0)

    await saveNotePage(db(), user.id, made.id, pageId, inked(7), made.revision)
    const { sent, fetch } = capturing()
    expect(await json(await ask(made.id, cookie, { action: 'read', pageId }, fetch))).toMatchObject([
      200,
      { text: { text: 'Stub handwriting', current: true, own: { text: 'Keynes' } } },
    ])
    expect(JSON.stringify(sent[0])).toContain('<earlier>\\nKeynes\\n</earlier>')
    expect(await json(await ask(made.id, cookie, { action: 'drop-own', pageId }))).toMatchObject([
      200,
      { action: 'drop-own', text: { text: 'Stub handwriting', own: null } },
    ])
  })

  it('counts a text saved or dropped as a note save, refusing one past the minute’s limit', async () => {
    const { user, cookie } = await reader({ withKey: null })
    const made = await note(cookie, [inked(1)])
    const [pageId = ''] = made.pageIds
    await raw`
      insert into pace_events (pacer, key, at)
      select 'note-save', ${String(user.id)}, now() from generate_series(1, ${NOTE_SAVE_LIMIT.max})`
    const correct = { action: 'correct', pageId, text: 'Mine', basedOn: null, revision: made.revision }
    for (const body of [correct, { action: 'drop-own', pageId }]) {
      expect(await json(await ask(made.id, cookie, body))).toEqual([
        429,
        { error: 'limited', retryAt: expect.any(String) },
      ])
    }
    expect(await raw`select 1 from note_page_texts`).toHaveLength(0)
  })

  it('summarises from the reader’s text, not the model’s', async () => {
    const { cookie } = await reader()
    const made = await note(cookie, [inked(1)])
    const [pageId = ''] = made.pageIds
    await ask(made.id, cookie, { action: 'read', pageId }, capturing().fetch)
    const correct = {
      action: 'correct',
      pageId,
      text: 'Corrected',
      basedOn: 'Stub handwriting',
      revision: made.revision,
    }
    await ask(made.id, cookie, correct)
    const { sent, fetch } = capturing()
    expect((await ask(made.id, cookie, { action: 'summary' }, fetch)).status).toBe(200)
    expect(JSON.stringify(sent[0])).toContain('Corrected')
    expect(JSON.stringify(sent[0])).not.toContain('Stub handwriting')
  })

  describe('on the reader’s own endpoint', () => {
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

    it('reads a page on an endpoint with no key, naming its model', async () => {
      config.aiEndpointPrivate = true
      const { user, cookie } = await reader({ withKey: null })
      await setAiModel(db(), user.id, 'compatible')
      await saveEndpoint(db(), user.id, { baseUrl: stub.base, model: 'stub-llama', contextTokens: 32_000 })
      const made = await note(cookie, [inked(1)])
      expect(await json(await ask(made.id, cookie, { action: 'read', pageId: made.pageIds[0] }))).toMatchObject([
        200,
        { text: { text: 'Stub handwriting', model: 'stub-llama' } },
      ])
    })

    it('answers no_vision from a model that can’t read images', async () => {
      config.aiEndpointPrivate = true
      const { user, cookie } = await reader({ withKey: null })
      await setAiModel(db(), user.id, 'compatible')
      await saveEndpoint(db(), user.id, {
        baseUrl: stub.base,
        model: STUB_ENDPOINT_BEHAVIOURS.noImages,
        contextTokens: 32_000,
      })
      const made = await note(cookie, [inked(1)])
      expect(await json(await ask(made.id, cookie, { action: 'read', pageId: made.pageIds[0] }))).toEqual([
        502,
        { error: 'no_vision' },
      ])
    })
  })
})
