import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkResult } from '~/client/features/quizzes/quiz-results-client'
import { type Marking, quizMarker } from '~/client/features/quizzes/use-quiz-marks'
import type { Thread, ThreadWritten } from '~/shared/ask/thread'
import { answer, answering, sent } from '../../../../support/client/answers'

const ID = '00000000-0000-4000-8000-000000000001'
const position = { chapter: 'one', page: 2 }
const unanswered = { given: null, right: null, markedBy: null, feedback: null }
const common = { why: 'Because.', citations: [], source: { position, label: 'p. 2' }, ...unanswered }
const blank: ThreadWritten = { ...common, kind: 'blank', question: 'She lives at ____.', accepted: ['Hartfield'] }
const short: ThreadWritten = { ...common, kind: 'short', question: 'Why?', expected: 'To help.', points: ['Help'] }

/** A marker over a conversation with one quiz of these questions, and what it has said of its marks. */
function markerOn(...questions: ThreadWritten[]) {
  let thread: Thread = {
    v: 1,
    wholeBook: false,
    turns: [
      {
        role: 'assistant',
        text: 'Quiz',
        citations: [],
        at: 1,
        study: { kind: 'quiz', span: 'chapter', resultId: ID, questions },
      },
    ],
  }
  let frozen = false
  const said: (Marking | null)[] = []
  const marker = quizMarker('emma', {
    current: () => thread,
    store: (next) => {
      if (!frozen) thread = next
    },
    onMarking: (_key, marking) => said.push(marking),
  })
  const question = (index = 0) => {
    const study = thread.turns[0]?.study
    return study?.kind === 'quiz' ? study.questions[index] : undefined
  }
  const leave = () => {
    thread = { ...thread, turns: [] }
  }
  /** Lets nothing be stored until the answer is called, as after the conversation is handed over. */
  const freeze = () => {
    frozen = true
    return () => {
      frozen = false
    }
  }
  return { marker, said, question, leave, freeze }
}

const MARK: MarkResult & { ok: true } = { ok: true, value: { right: true, feedback: 'Yes.' } }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('quizMarker', () => {
  it('marks a blank at once, with no request', () => {
    const fetch = answer(500, {})
    const { marker, said, question } = markerOn(blank)
    marker.check(ID, 0, 'hartfield')
    expect(question()).toMatchObject({ given: 'hartfield', right: true, markedBy: 'match' })
    expect(said).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends a short answer with its page, and takes the model’s mark', async () => {
    const fetch = answer(200, MARK.value)
    const { marker, said, question } = markerOn(blank, short)
    marker.check(ID, 1, ' To help her ')
    expect(question(1)).toMatchObject({ given: 'To help her', right: null })
    expect(said).toEqual(['marking'])
    await vi.waitFor(() => expect(question(1)).toMatchObject({ right: true, markedBy: 'model', feedback: 'Yes.' }))
    expect(said).toEqual(['marking', null])
    const body = { question: 'Why?', expected: 'To help.', points: ['Help'], position, given: 'To help her' }
    expect(sent(fetch)).toEqual(['/account/quizzes/emma', 'POST', { action: 'mark', ...body }])
  })

  it('says why there is no mark, sends it again when asked to, and once at a time', async () => {
    const retryAt = '2026-12-16T10:00:00.000Z'
    answer(429, { error: 'limit', retryAt })
    const { marker, said, question } = markerOn(short)
    marker.check(ID, 0, 'To help')
    await vi.waitFor(() => expect(said).toEqual(['marking', { problem: 'limit', retryAt }]))
    expect(question()).toMatchObject({ given: 'To help', right: null })
    const fetch = answer(200, MARK.value)
    marker.retry(ID, 0)
    marker.retry(ID, 0)
    await vi.waitFor(() => expect(question()).toMatchObject({ right: true }))
    expect(fetch).toHaveBeenCalledTimes(1)
    marker.retry(ID, 0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('says it is offline when the request never left, and failed when the server is gone', async () => {
    answering(new TypeError('Failed to fetch'))
    for (const [onLine, problem] of [
      [false, 'offline'],
      [true, 'failed'],
    ] as const) {
      vi.stubGlobal('navigator', { onLine })
      const { marker, said } = markerOn(short)
      marker.check(ID, 0, 'To help')
      await vi.waitFor(() => expect(said).toEqual(['marking', { problem }]))
    }
  })

  it('takes the reader’s own mark, and “I don’t know”', () => {
    const { marker, said, question } = markerOn({ ...short, given: 'To help' }, blank)
    marker.markAs(ID, 0, true)
    expect(question(0)).toMatchObject({ right: true, markedBy: 'reader' })
    expect(said).toEqual([null])
    marker.dontKnow(ID, 1)
    expect(question(1)).toMatchObject({ given: '', right: false, markedBy: 'reader' })
  })

  it('holds a mark that can’t be stored, as while the player has the conversation, until it can', async () => {
    answer(200, MARK.value)
    const { marker, said, question, freeze } = markerOn(short)
    marker.check(ID, 0, 'To help')
    const thaw = freeze()
    await vi.waitFor(() => expect(said).toEqual(['marking', null]))
    expect(question()).toMatchObject({ given: 'To help', right: null })
    marker.settle()
    expect(question()).toMatchObject({ right: null })
    thaw()
    marker.settle()
    expect(question()).toMatchObject({ right: true, markedBy: 'model' })
    marker.markAs(ID, 0, false)
    marker.settle()
    expect(question()).toMatchObject({ right: false, markedBy: 'reader' })
  })

  it('drops a mark for a conversation left meanwhile, and gives up its requests when closed', async () => {
    answer(200, MARK.value)
    const left = markerOn(short)
    left.marker.check(ID, 0, 'To help')
    left.leave()
    await vi.waitFor(() => expect(left.said).toEqual(['marking', null]))
    expect(left.question()).toBeUndefined()

    const closed = markerOn(short)
    closed.marker.check(ID, 0, 'To help')
    closed.marker.close()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(closed.said).toEqual(['marking'])
    expect(closed.question()).toMatchObject({ right: null })
  })
})
