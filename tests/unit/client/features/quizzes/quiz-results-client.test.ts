import { describe, expect, it, vi } from 'vitest'
import {
  deleteQuizResults,
  deleteStudyGuide,
  listQuizResults,
  markAnswer,
  saveQuizResult,
} from '~/client/features/quizzes/quiz-results-client'
import type { QuizResultToSave } from '~/client/features/quizzes/quiz-saves'
import type { QuizChapterView } from '~/shared/quizzes/contract'
import { answer, sent } from '../../../../support/client/answers'

const ID = '00000000-0000-4000-8000-000000000001'
const AT = '2026-12-08T10:00:00.000Z'
const HERE = { chapter: 'chapter-3', page: 2 }

const RESULT: QuizResultToSave = {
  id: ID,
  upTo: HERE,
  span: 'chapter',
  questions: [{ question: 'Who?', choices: ['a', 'b', 'c', 'd'], answer: 1, picked: 2, why: 'Because.' }],
  followUpOf: null,
}

const CHAPTER: QuizChapterView = {
  chapterIndex: 2,
  chapterTitle: 'Chapter 3',
  attempts: 2,
  latest: { id: ID, correct: 2, total: 5, missed: 3, createdAt: AT, label: 'Ch. 3 · p. 2' },
  canFollowUp: true,
}

describe('the quiz results client', () => {
  it('saves a finished quiz', async () => {
    const fetch = answer(200, { id: ID })
    expect(await saveQuizResult('emma', RESULT)).toEqual({ ok: true, value: { id: ID } })
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'save', ...RESULT }])
  })

  it('lists a book’s results at the reader’s page', async () => {
    const fetch = answer(200, { state: 'ready', chapters: [CHAPTER] })
    expect(await listQuizResults('emma', HERE)).toEqual({ state: 'ready', chapters: [CHAPTER], guide: null })
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'list', position: HERE }])
  })

  it('lists the book’s study guide, and leaves out one that doesn’t check out', async () => {
    const guide = {
      text: 'Look again.',
      citations: [{ pageHref: '/read/emma/one', label: 'p. 1', citedText: 'Emma' }],
      label: 'p. 41',
      createdAt: AT,
      outdated: true,
    }
    const listed = async (value: unknown) => {
      answer(200, { state: 'ready', chapters: [], guide: value })
      const state = await listQuizResults('emma', HERE)
      return state?.state === 'ready' ? state.guide : state
    }
    expect(await listed(guide)).toEqual(guide)
    expect(await listed({ ...guide, label: null })).toEqual({ ...guide, label: null })
    for (const bad of [null, 'guide', { ...guide, text: 1 }, { ...guide, label: 2 }, { ...guide, citations: [{}] }])
      expect(await listed(bad), JSON.stringify(bad)).toBeNull()
  })

  it('deletes a book’s study guide', async () => {
    const fetch = answer(200, { deleted: 1 })
    expect(await deleteStudyGuide('emma')).toEqual({ ok: true, value: { deleted: 1 } })
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'delete_guide' }])
  })

  it('reads a list refused as signed out or not found as that state, and anything else as null', async () => {
    answer(401, { error: 'signed_out' })
    expect(await listQuizResults('emma', HERE)).toEqual({ state: 'signed_out' })
    answer(404, { error: 'not_found' })
    expect(await listQuizResults('emma', HERE)).toEqual({ state: 'not_found' })
    answer(400, { error: 'invalid' })
    expect(await listQuizResults('emma', HERE)).toBeNull()
    answer(500, { error: 'failed' })
    expect(await listQuizResults('emma', HERE)).toBeNull()
  })

  it('deletes a book’s results', async () => {
    const fetch = answer(200, { deleted: 4 })
    expect(await deleteQuizResults('emma')).toEqual({ ok: true, value: { deleted: 4 } })
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'delete' }])
  })

  it('has a short answer marked, and reads why one wasn’t', async () => {
    const short = { question: 'Why?', expected: 'To help.', points: ['Help'], position: HERE, given: 'To help her' }
    const fetch = answer(200, { right: true, feedback: 'Yes.' })
    expect(await markAnswer('emma', short)).toEqual({ ok: true, value: { right: true, feedback: 'Yes.' } })
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'mark', ...short }])

    answer(429, { error: 'limit', retryAt: AT })
    expect(await markAnswer('emma', short)).toEqual({ ok: false, problem: 'limit', retryAt: AT })
    for (const problem of ['no_key', 'refusal', 'key_rejected', 'bad_format', 'unreachable', 'signed_out']) {
      answer(502, { error: problem })
      expect(await markAnswer('emma', short)).toEqual({ ok: false, problem })
    }
    for (const body of [{ error: 'mystery' }, null]) {
      answer(500, body)
      expect(await markAnswer('emma', short)).toEqual({ ok: false, problem: 'failed' })
    }
    for (const body of [{ right: 'yes', feedback: 'Yes.' }, { right: true }, null]) {
      answer(200, body)
      expect(await markAnswer('emma', short), JSON.stringify(body)).toEqual({ ok: false, problem: 'failed' })
    }
  })

  it('reads each refusal as its code, and anything else as failed', async () => {
    const cases: [number, unknown, string][] = [
      [401, { error: 'signed_out' }, 'signed_out'],
      [404, { error: 'not_found' }, 'not_found'],
      [400, { error: 'invalid' }, 'invalid'],
      [500, { error: 'mystery' }, 'failed'],
    ]
    for (const [status, body, problem] of cases) {
      answer(status, body)
      expect(await saveQuizResult('emma', RESULT), JSON.stringify(body)).toEqual({ ok: false, problem })
    }
  })

  it('checks every answer’s shape, as it is unknown until then', async () => {
    const malformed = [
      { state: 'ready' },
      { state: 'ready', chapters: [{ ...CHAPTER, attempts: '2' }] },
      { state: 'ready', chapters: [{ ...CHAPTER, latest: { ...CHAPTER.latest, label: 3 } }] },
      { state: 'ready', chapters: [{ ...CHAPTER, latest: null }] },
      { state: 'ready', chapters: [{ ...CHAPTER, canFollowUp: 'yes' }] },
      { state: 'loading', chapters: [] },
      null,
    ]
    for (const body of malformed) {
      answer(200, body)
      expect(await listQuizResults('emma', HERE), JSON.stringify(body)).toBeNull()
    }
    answer(200, { id: 5 })
    expect(await saveQuizResult('emma', RESULT)).toEqual({ ok: false, problem: 'failed' })
    answer(200, { deleted: 'all' })
    expect(await deleteQuizResults('emma')).toEqual({ ok: false, problem: 'failed' })
  })

  it('answers failed, or null for a list, when the request never arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline')
      }),
    )
    expect(await saveQuizResult('emma', RESULT)).toEqual({ ok: false, problem: 'failed' })
    expect(await listQuizResults('emma', HERE)).toBeNull()
    expect(await deleteQuizResults('emma')).toEqual({ ok: false, problem: 'failed' })
    const short = { question: 'Why?', expected: 'To help.', points: ['Help'], position: HERE, given: 'To help her' }
    expect(await markAnswer('emma', short)).toEqual({ ok: false, problem: 'failed' })
  })
})
