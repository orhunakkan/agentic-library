import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import {
  askNote,
  correctPageText,
  dropOwnText,
  noteCards,
  readPageText,
  summariseNote,
} from '~/client/features/notes/notes-ai-client'
import { json } from '../../../../support/client/answers'

const ID = '6f1c0000-0000-4000-8000-000000000000'
const PAGE = '6f1c0000-0000-4000-8000-000000000001'
const TEXT = {
  pageId: PAGE,
  text: 'Supply and demand\n- price',
  model: 'claude-haiku-5-5',
  readAt: '2026-12-08T10:00:00.000Z',
  current: true,
  own: null,
}
const OWN = { ...TEXT, text: 'Mine', model: null, own: { text: 'Mine', at: '2026-12-16T10:00:00.000Z' } }

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('No answer was set up'))
})

/** The path and parsed body of the one request sent, and the signal it carried. */
function sent() {
  const [path, init] = fetchSpy.mock.calls[0] ?? []
  return { path, body: init?.body ? JSON.parse(String(init.body)) : undefined, signal: init?.signal }
}

const signal = () => new AbortController().signal

describe('readPageText', () => {
  it('posts a read of one page and answers its text', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'read', text: TEXT }))
    const aborts = signal()
    expect(await readPageText(ID, PAGE, aborts)).toEqual({ ok: true, value: TEXT })
    expect(sent()).toEqual({ path: `/account/notes/${ID}/ai`, body: { action: 'read', pageId: PAGE }, signal: aborts })
  })

  it.each([
    ['without its text', { action: 'read' }],
    ['with text that isn’t text', { action: 'read', text: { ...TEXT, text: 3 } }],
    ['with no model', { action: 'read', text: { ...TEXT, model: undefined } }],
    ['with no read time', { action: 'read', text: { ...TEXT, readAt: null } }],
    ['with no current flag', { action: 'read', text: { ...TEXT, current: 'yes' } }],
    ['without saying if the reader typed one', { action: 'read', text: { ...TEXT, own: undefined } }],
    ['with a reader’s text that isn’t one', { action: 'read', text: { ...TEXT, own: { text: 'Mine' } } }],
    ['with no page id', { action: 'read', text: { ...TEXT, pageId: 1 } }],
    ['as another action', { action: 'summary', summary: 'x', model: 'm' }],
    ['as nothing', null],
  ])('answers failed for a success %s', async (_, body) => {
    fetchSpy.mockResolvedValueOnce(json(200, body))
    expect(await readPageText(ID, PAGE, signal())).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('correctPageText and dropOwnText', () => {
  const correction = { pageId: PAGE, text: 'Mine', basedOn: TEXT.text, revision: 3 }

  it('posts the reader’s text with what it is based on, and answers the text kept, or none once removed', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'correct', text: OWN }))
    const aborts = signal()
    expect(await correctPageText(ID, correction, aborts)).toEqual({ ok: true, value: OWN })
    expect(sent()).toEqual({
      path: `/account/notes/${ID}/ai`,
      body: { action: 'correct', ...correction },
      signal: aborts,
    })
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'correct', text: null }))
    expect(await correctPageText(ID, { ...correction, text: '' }, signal())).toEqual({ ok: true, value: null })
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'correct' }))
    expect(await correctPageText(ID, correction, signal())).toEqual({ ok: false, problem: 'failed' })
  })

  it('drops the reader’s text, answering the model’s', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'drop-own', text: TEXT }))
    expect(await dropOwnText(ID, PAGE, signal())).toEqual({ ok: true, value: TEXT })
    expect(sent().body).toEqual({ action: 'drop-own', pageId: PAGE })
  })

  it('reads a text changed elsewhere with the one there now, or none', async () => {
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'changed', text: TEXT }))
    expect(await correctPageText(ID, correction, signal())).toEqual({ ok: false, problem: 'changed', text: TEXT })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'changed', text: null }))
    expect(await correctPageText(ID, correction, signal())).toEqual({ ok: false, problem: 'changed', text: null })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'changed' }))
    expect(await correctPageText(ID, correction, signal())).toEqual({ ok: false, problem: 'failed' })
  })

  it('reads too many saves with when the next is allowed, apart from the hour’s limit on AI', async () => {
    const retryAt = '2026-12-16T11:00:00.000Z'
    fetchSpy.mockResolvedValueOnce(json(429, { error: 'limited', retryAt }))
    expect(await correctPageText(ID, correction, signal())).toEqual({ ok: false, problem: 'limited', retryAt })
  })
})

describe('summariseNote', () => {
  it('posts a summary and answers it with its model', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'summary', summary: 'A note.', model: 'gpt-6-luna' }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: true, value: { summary: 'A note.', model: 'gpt-6-luna' } })
    expect(sent().body).toEqual({ action: 'summary' })
  })

  it('answers failed for a summary that isn’t text', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { action: 'summary', summary: 4, model: 'm' }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('askNote', () => {
  const answer = { action: 'ask', answer: 'Because.', pages: [1, 3], model: 'm' }
  const turns = [{ question: 'Who?', answer: 'Keynes.' }]

  it('posts the question with the turns before it, and answers with the pages used', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, answer))
    const { action: _, ...value } = answer
    expect(await askNote(ID, { question: 'Why?', turns }, signal())).toEqual({ ok: true, value })
    expect(sent().body).toEqual({ action: 'ask', question: 'Why?', turns })
  })

  it.each([
    ['no answer', { ...answer, answer: null }],
    ['pages that aren’t numbers', { ...answer, pages: ['1'] }],
    ['no pages', { ...answer, pages: undefined }],
    ['no model', { ...answer, model: 3 }],
  ])('answers failed for %s', async (_, body) => {
    fetchSpy.mockResolvedValueOnce(json(200, body))
    expect(await askNote(ID, { question: 'Why?', turns }, signal())).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('noteCards', () => {
  const answer = {
    action: 'cards',
    cards: [{ front: 'What is supply?', back: 'What sellers offer.' }],
    book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
    position: { chapter: 'chapter-6', page: 2 },
    model: 'claude-opus-5-5',
  }

  it('posts cards and answers them with the book and the place', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, answer))
    const { action: _, ...value } = answer
    expect(await noteCards(ID, signal())).toEqual({ ok: true, value })
    expect(sent().body).toEqual({ action: 'cards' })
  })

  it('reads a place by printed page too', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { ...answer, position: { printedPage: 12 } }))
    expect(await noteCards(ID, signal())).toMatchObject({ ok: true, value: { position: { printedPage: 12 } } })
  })

  it.each([
    ['cards that aren’t a list', { ...answer, cards: 'none' }],
    ['a card without a back', { ...answer, cards: [{ front: 'Q' }] }],
    ['a card that isn’t one', { ...answer, cards: ['Q'] }],
    ['no book', { ...answer, book: null }],
    ['a book without a title', { ...answer, book: { slug: 'walden' } }],
    ['no place', { ...answer, position: { chapter: 'one' } }],
    ['no model', { ...answer, model: null }],
  ])('answers failed for %s', async (_, body) => {
    fetchSpy.mockResolvedValueOnce(json(200, body))
    expect(await noteCards(ID, signal())).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('refusals', () => {
  it.each([
    'signed_out',
    'not_found',
    'invalid',
    'no_key',
    'empty',
    'no_book',
    'no_vision',
    'conflict',
    'key_rejected',
    'billing',
    'busy',
    'too_long',
    'bad_format',
    'unreachable',
    'failed',
  ])('reads %s by its code', async (code) => {
    fetchSpy.mockResolvedValueOnce(json(400, { error: code }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: code })
  })

  it('reads the hour’s limit with when the next use is allowed', async () => {
    fetchSpy.mockResolvedValueOnce(json(429, { error: 'rate', retryAt: '2026-12-08T11:00:00.000Z' }))
    expect(await summariseNote(ID, signal())).toEqual({
      ok: false,
      problem: 'rate',
      retryAt: '2026-12-08T11:00:00.000Z',
    })
    fetchSpy.mockResolvedValueOnce(json(429, { error: 'rate' }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'failed' })
  })

  it('reads unread pages with their ids', async () => {
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'unread', pageIds: [PAGE] }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'unread', pageIds: [PAGE] })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'unread', pageIds: [1] }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'failed' })
  })

  it('answers failed for a code it doesn’t know, or a body that isn’t JSON', async () => {
    fetchSpy.mockResolvedValueOnce(json(400, { error: 'mystery' }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(new Response('<html>', { status: 502 }))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'failed' })
  })

  it('answers offline when the request never arrived, and stopped when it was aborted', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await summariseNote(ID, signal())).toEqual({ ok: false, problem: 'offline' })
    const controller = new AbortController()
    controller.abort()
    fetchSpy.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    expect(await summariseNote(ID, controller.signal)).toEqual({ ok: false, problem: 'stopped' })
  })
})
