import { describe, expect, it, vi } from 'vitest'
import { deleteWord, makeCard, saveWord } from '~/client/features/vocabulary/vocabulary-client'
import type { SaveWordRequest, WordView } from '~/shared/vocabulary/contract'

const WORD = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  term: 'proud',
  lemma: null,
  language: 'en',
  sentence: 'He was proud.',
  definition: 'Adjective: Feeling pride.',
  source: null,
  cardId: null,
  lookups: 1,
  createdAt: '2026-11-09T10:00:00Z',
} satisfies WordView
const request: SaveWordRequest = {
  book: 'pride-and-prejudice',
  term: 'proud',
  position: { chapter: 'chapter-3', page: 2 },
  sentence: 'He was proud.',
  language: 'en',
  definition: 'Adjective: Feeling pride.',
}

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('saveWord', () => {
  it('posts the word and says whether the book had it already', async () => {
    const fetch = answer(201, { word: WORD, existed: false })
    expect(await saveWord(request)).toEqual({ ok: true, value: { word: WORD, existed: false } })
    expect(fetch).toHaveBeenCalledWith('/account/vocabulary/new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    answer(200, { word: { ...WORD, lookups: 2 }, existed: true })
    expect(await saveWord(request)).toEqual({ ok: true, value: { word: { ...WORD, lookups: 2 }, existed: true } })
  })

  it('maps each refusal, a body without a word and a network failure to its problem', async () => {
    answer(409, { error: 'quota', scope: 'book', max: 2000 })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'quota-book' })
    answer(409, { error: 'quota', scope: 'user', max: 20000 })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'quota-user' })
    answer(409, { error: 'off' })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'failed' })
    answer(401, { error: 'signed_out' })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'signed_out' })
    answer(409, { error: 'stale' })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'failed' })
    answer(201, { existed: false })
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await saveWord(request)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('deleteWord', () => {
  it('posts a delete to the word’s address, and reads a missing word as not_found', async () => {
    const fetch = answer(200, { deleted: true })
    expect(await deleteWord('a/b')).toEqual({ ok: true, value: true })
    expect(fetch).toHaveBeenCalledWith(
      '/account/vocabulary/a%2Fb',
      expect.objectContaining({ body: '{"delete":true}' }),
    )
    answer(404, { error: 'not_found' })
    expect(await deleteWord(WORD.id)).toEqual({ ok: false, problem: 'not_found' })
    answer(200, {})
    expect(await deleteWord(WORD.id)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('makeCard', () => {
  it('asks for the word’s card and answers the word with it', async () => {
    const fetch = answer(201, { word: { ...WORD, cardId: 'c1' }, card: {}, existed: false })
    expect(await makeCard(WORD.id)).toEqual({ ok: true, value: { word: { ...WORD, cardId: 'c1' }, existed: false } })
    expect(fetch).toHaveBeenCalledWith(
      `/account/vocabulary/${WORD.id}`,
      expect.objectContaining({ body: '{"card":true}' }),
    )
    answer(409, { error: 'quota', scope: 'user', max: 10000 })
    expect(await makeCard(WORD.id)).toEqual({ ok: false, problem: 'quota-user' })
    answer(200, { word: 'not a word' })
    expect(await makeCard(WORD.id)).toEqual({ ok: false, problem: 'failed' })
  })
})
