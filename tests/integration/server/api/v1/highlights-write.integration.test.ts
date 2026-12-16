import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../../support/server/db-test'

/** Pushing to Readwise and sending webhooks are their schedules' own tests'; here, only that each write asks for them. */
vi.mock('~/server/readwise/schedule', () => ({ scheduleReadwisePush: vi.fn(), catchUpReadwise: vi.fn() }))
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

import {
  handleHighlight,
  handleHighlightChange,
  handleHighlightCreate,
  handleHighlightDelete,
} from '~/server/api/v1/highlights'
import { closeDb, getDb } from '~/server/db'
import { highlightsFor } from '~/server/highlights/resolve'
import { scheduleReadwisePush } from '~/server/readwise/schedule'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import { type ApiHighlight, apiHighlightChangeBodySchema, apiHighlightCreateBodySchema } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { apiReader, get, origin, send } from '../../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../../support/server/audiobooks'
import { parsed } from '../../../../support/server/openapi'
import { queuedEvents, webhookFor } from '../../../../support/server/webhooks'

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {
  vi.mocked(scheduleReadwisePush).mockClear()
  vi.mocked(nudgeWebhooks).mockClear()
})

const HIGHLIGHTS = '/api/v1/highlights'
const HIGHLIGHT = '/api/v1/highlights/{id}'
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

/** Two pages of a chapter: one sentence said twice, a paragraph break, curly quotes and a soft hyphen. */
const PAGES = [
  '<p>He sat down. “It’s ex\u00adcellent,” he said.</p><p>Then he left.</p>',
  '<p>She sat down. Nobody spoke.</p>',
]

/** Each endpoint called as a script calls it, its answer checked against the document: the status and the body. */
const calls = (bearer: string) => ({
  create: async (body: unknown) => {
    const response = await handleHighlightCreate(send('POST', HIGHLIGHTS, { bearer, body }))
    return [response.status, await parsed(HIGHLIGHTS, 'post', response)] as const
  },
  one: async (id: string) => {
    const response = await handleHighlight(get(`${HIGHLIGHTS}/${id}`, { bearer }), id)
    return [response.status, await parsed(HIGHLIGHT, 'get', response)] as const
  },
  change: async (id: string, body: unknown) => {
    const response = await handleHighlightChange(send('PATCH', `${HIGHLIGHTS}/${id}`, { bearer, body }), id)
    return [response.status, await parsed(HIGHLIGHT, 'patch', response)] as const
  },
  remove: async (id: string) => {
    const response = await handleHighlightDelete(send('DELETE', `${HIGHLIGHTS}/${id}`, { bearer }), id)
    return [response.status, await parsed(HIGHLIGHT, 'delete', response)] as const
  },
})

/** A reader with a write token, a webhook, and the two-page book above. */
async function writer() {
  const { user, token } = await apiReader('write')
  await webhookFor(user.id)
  const book = privateBookSlug(await readyEbook(raw, user.id, { pages: [PAGES] }))
  return { user, api: calls(token), book }
}

async function made(api: ReturnType<typeof calls>, body: unknown): Promise<ApiHighlight> {
  const [status, highlight] = await api.create(body)
  expect(status, JSON.stringify(highlight)).toBe(201)
  return highlight as ApiHighlight
}

const stored = async (userId: number) =>
  Number((await raw<{ n: string }[]>`select count(*) as n from highlights where user_id = ${userId}`)[0]?.n)

describe('POST /api/v1/highlights', () => {
  it('makes a highlight from a book and its words, where the reader shows it, with the book’s own wording', async () => {
    const { api, user, book } = await writer()
    const highlight = await made(api, { book, text: '"It\'s excellent," he said. Then he left.' })
    expect(highlight).toEqual({
      id: expect.any(String),
      book,
      bookTitle: 'Read',
      text: '“It’s ex\u00adcellent,” he said.Then he left.',
      note: null,
      tags: [],
      color: 'yellow',
      style: 'fill',
      chapterTitle: 'Chapter one',
      label: 'Ch. 1 · p. 1',
      url: `${origin}/read/${book}/one#highlight-${highlight.id}`,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    const list = await highlightsFor(getDb(), user.id, book)
    expect(list?.highlights).toEqual([
      expect.objectContaining({ id: highlight.id, status: 'ok', place: expect.objectContaining({ page: 1 }) }),
    ])
    expect(await api.one(highlight.id)).toEqual([200, highlight])
    expect(await queuedEvents(user.id)).toEqual([{ event: 'highlight.created', subject: highlight.id }])
    expect(scheduleReadwisePush).toHaveBeenCalledExactlyOnceWith(user.id)
    expect(nudgeWebhooks).toHaveBeenCalledOnce()
  })

  it('highlights a catalogue book, with the colour, style, note, tags and id given', async () => {
    const { api } = await writer()
    const id = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
    const highlight = await made(api, {
      id,
      book: 'pride-and-prejudice',
      text: 'a single man in possession of a good fortune',
      color: 'blue',
      style: 'underline',
      note: '  First line\u0000 ',
      tags: ['#Openings', 'austen', 'Austen'],
    })
    expect(highlight).toMatchObject({
      id,
      color: 'blue',
      style: 'underline',
      note: 'First line',
      tags: ['openings', 'austen'],
      chapterTitle: 'Chapter 1',
    })
  })

  it('answers the highlight already there, unchanged, when the same place is sent again without an id', async () => {
    const { api, user, book } = await writer()
    const first = await made(api, { book, text: 'Nobody spoke.', note: 'Mine' })
    expect(await api.create({ book, text: 'Nobody  spoke.', note: 'Other', color: 'blue' })).toEqual([200, first])
    expect(await stored(user.id)).toBe(1)
    expect(await queuedEvents(user.id)).toHaveLength(1)
    expect(scheduleReadwisePush).toHaveBeenCalledOnce()
    const wider = await made(api, { book, text: 'She sat down. Nobody spoke.' })
    expect(wider.id).not.toBe(first.id)
  })

  it('makes one of the same highlight sent twice at once', async () => {
    const { api, user, book } = await writer()
    const answers = await Promise.all(Array.from({ length: 4 }, () => api.create({ book, text: 'Nobody spoke.' })))
    expect(answers.map(([status]) => status).sort()).toEqual([200, 200, 200, 201])
    expect(new Set(answers.map(([, highlight]) => (highlight as ApiHighlight).id)).size).toBe(1)
    expect(await stored(user.id)).toBe(1)
  })

  it('answers an id the reader already has in that book as it stands, whatever the text now says', async () => {
    const { api, book, user } = await writer()
    const id = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
    const first = await made(api, { id, book, text: 'Nobody spoke.' })
    expect(await api.create({ id, book, text: 'words the book lacks' })).toEqual([200, first])
    const conflict = [409, { error: 'conflict' }]
    expect(await api.create({ id, book: 'pride-and-prejudice', text: 'a single man' })).toEqual(conflict)
    const other = await writer()
    expect(await other.api.create({ id, book: other.book, text: 'Nobody spoke.' })).toEqual(conflict)
    expect(await stored(other.user.id)).toBe(0)
    expect(await stored(user.id)).toBe(1)
  })

  it('refuses a passage found twice with each place, and makes it when sent again with one’s context', async () => {
    const { api, book } = await writer()
    const [status, refusal] = await api.create({ book, text: 'sat down' })
    expect(status).toBe(409)
    expect(refusal).toEqual({
      error: 'passage_ambiguous',
      matches: [
        {
          before: 'He ',
          after: '. “It’s ex\u00adcellent,” he said.Then he left.',
          chapterTitle: 'Chapter one',
          label: 'Ch. 1 · p. 1',
          url: `${origin}/read/${book}/one`,
        },
        {
          before: 'She ',
          after: '. Nobody spoke.',
          chapterTitle: 'Chapter one',
          label: 'Ch. 1 · p. 2',
          url: `${origin}/read/${book}/one/2`,
        },
      ],
    })
    const { before, after } = (refusal as { matches: { before: string; after: string }[] }).matches[1] ?? {}
    const highlight = await made(api, { book, text: 'sat down', before, after })
    expect(highlight).toMatchObject({ text: 'sat down', label: 'Ch. 1 · p. 2' })
  })

  it('refuses words the book lacks, and a book that isn’t the reader’s, has no text or isn’t there', async () => {
    const { api, user, book } = await writer()
    expect(await api.create({ book, text: 'a whale' })).toEqual([422, { error: 'passage_not_found' }])
    expect(await api.create({ book, text: 'spoke', before: 'Somebody' })).toEqual([422, { error: 'passage_not_found' }])
    const other = await writer()
    const audiobook = privateBookSlug(await readyAudiobook(raw, user.id))
    for (const missing of [other.book, audiobook, 'no-such-book', privateBookSlug(NOWHERE)])
      expect(await api.create({ book: missing, text: 'spoke' }), missing).toEqual([404, { error: 'not_found' }])
    expect(await stored(user.id)).toBe(0)
    expect(nudgeWebhooks).not.toHaveBeenCalled()
  })

  it('refuses a highlight past the most a book, or an account, may have', async () => {
    const { api, user, book } = await writer()
    const fill = (slug: string, count: number) => raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
      select ${user.id}, ${slug}, 'one', 1, n, n + 1, 'x', '', '', 'yellow' from generate_series(1, ${count}) n`
    await fill('pride-and-prejudice', MAX_HIGHLIGHTS_PER_BOOK)
    expect(await api.create({ book: 'pride-and-prejudice', text: 'a single man in possession' })).toEqual([
      409,
      { error: 'quota', scope: 'book', max: MAX_HIGHLIGHTS_PER_BOOK },
    ])
    await fill('gone-book', MAX_HIGHLIGHTS_PER_USER - MAX_HIGHLIGHTS_PER_BOOK)
    expect(await api.create({ book, text: 'Nobody spoke.' })).toEqual([
      409,
      { error: 'quota', scope: 'user', max: MAX_HIGHLIGHTS_PER_USER },
    ])
  })

  it('refuses a body that isn’t the documented one', async () => {
    const { api, book } = await writer()
    const good = { book, text: 'Nobody spoke.' }
    const bad: unknown[] = [
      null,
      {},
      { book },
      { ...good, text: ' \n ' },
      { ...good, text: 'x'.repeat(4_001) },
      { ...good, text: '\ud800' },
      { ...good, text: 5 },
      { ...good, book: 'Bad Slug' },
      { ...good, before: 'x'.repeat(201) },
      { ...good, after: 5 },
      { ...good, color: 'mauve' },
      { ...good, style: 'wavy' },
      { ...good, note: 5 },
      { ...good, tags: ['two words'] },
      { ...good, id: 'not-an-id' },
      { ...good, start: 1 },
    ]
    for (const body of bad) expect(await api.create(body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    expect(apiHighlightCreateBodySchema.safeParse({ ...good, before: 'a', tags: ['b'] }).success).toBe(true)
    expect(apiHighlightCreateBodySchema.safeParse({ ...good, start: 1 }).success).toBe(false)
  })

  it('refuses a passage whose own wording is longer than a highlight may be', async () => {
    const { api, user } = await writer()
    const gappy = privateBookSlug(
      await readyEbook(raw, user.id, { title: 'Gappy', pages: [[`<p>a${' '.repeat(4_000)}b</p>`]] }),
    )
    expect(await api.create({ book: gappy, text: 'a b' })).toEqual([400, { error: 'invalid' }])
  })
})

describe('/api/v1/highlights/{id}', () => {
  it('changes a highlight’s colour, style, note and tags, leaving out what isn’t given', async () => {
    const { api, user, book } = await writer()
    const first = await made(api, { book, text: 'Nobody spoke.', note: 'Mine', tags: ['quiet'] })
    const [status, changed] = await api.change(first.id, { color: 'green', style: 'strikethrough' })
    expect(status).toBe(200)
    expect(changed).toEqual({ ...first, color: 'green', style: 'strikethrough', updatedAt: expect.any(String) })
    const [, cleared] = await api.change(first.id, { note: null, tags: ['#Loud'] })
    expect(cleared).toMatchObject({ color: 'green', note: null, tags: ['loud'] })
    /** A second change made while the first still waits to be sent is sent with it, as one event. */
    expect(await queuedEvents(user.id)).toEqual([
      { event: 'highlight.created', subject: first.id },
      { event: 'highlight.updated', subject: first.id },
    ])
    expect(scheduleReadwisePush).toHaveBeenCalledTimes(3)
    for (const body of [
      {},
      { intent: 'delete' },
      { intent: 'update', color: 'blue' },
      { color: 'mauve' },
      { text: 'x' },
    ])
      expect(await api.change(first.id, body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    expect(apiHighlightChangeBodySchema.safeParse({ note: null }).success).toBe(true)
  })

  it('deletes a highlight', async () => {
    const { api, user, book } = await writer()
    const { id } = await made(api, { book, text: 'Nobody spoke.' })
    expect(await api.remove(id)).toEqual([200, { deleted: true }])
    expect(await api.one(id)).toEqual([404, { error: 'not_found' }])
    expect(await api.remove(id)).toEqual([404, { error: 'not_found' }])
    expect(await queuedEvents(user.id)).toEqual([
      { event: 'highlight.created', subject: id },
      { event: 'highlight.deleted', subject: id },
    ])
    expect(nudgeWebhooks).toHaveBeenCalledTimes(2)
  })

  it('answers another reader’s highlight, and an id that isn’t one, as 404', async () => {
    const { api } = await writer()
    const other = await writer()
    const theirs = await made(other.api, { book: other.book, text: 'Nobody spoke.' })
    for (const id of [theirs.id, NOWHERE, 'not-an-id']) {
      const missing = [404, { error: 'not_found' }]
      expect(await api.one(id), id).toEqual(missing)
      expect(await api.change(id, { color: 'blue' }), id).toEqual(missing)
      expect(await api.remove(id), id).toEqual(missing)
    }
    expect(await other.api.one(theirs.id)).toEqual([200, theirs])
  })

  it('refuses a read token each write', async () => {
    const { token, user } = await apiReader('read')
    const book = privateBookSlug(await readyEbook(raw, user.id))
    const api = calls(token)
    const refused = [403, { error: 'insufficient_scope' }]
    expect(await api.create({ book, text: 'Once.' })).toEqual(refused)
    expect(await api.change(NOWHERE, { color: 'blue' })).toEqual(refused)
    expect(await api.remove(NOWHERE)).toEqual(refused)
  })
})
