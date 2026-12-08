import { describe, expect, it } from 'vitest'
import { markSaved, resultToSave, unsavedResults } from '~/client/features/quizzes/quiz-saves'
import { citationMarker } from '~/shared/ask/events'
import type { Thread, ThreadQuiz, ThreadTurn } from '~/shared/ask/thread'

const ID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const upTo = { chapter: 'chapter-3', page: 2 }
const source = { position: upTo, label: 'Ch. 3 · p. 2' }

const asked = (n: number, picked: 0 | 1 | 2 | 3 | null) => ({
  question: `Question ${n}?`,
  choices: [`a${n}`, `b${n}`, `c${n}`, `d${n}`] as [string, string, string, string],
  answer: 1 as const,
  why: `Because ${n}.${citationMarker(0)}`,
  citations: [{ pageHref: '/read/b/chapter-3/2', label: 'Ch. 3 · p. 2', citedText: 'x' }],
  source,
  picked,
})

const quiz = (extra: Partial<ThreadQuiz> = {}): ThreadQuiz => ({
  kind: 'quiz',
  span: 'chapter',
  questions: [asked(1, 1), asked(2, 3)],
  upTo,
  resultId: ID,
  ...extra,
})

const turnOf = (study: ThreadQuiz, at = 2): ThreadTurn => ({
  role: 'assistant',
  text: 'Quiz',
  citations: [],
  at,
  study,
})
const threadOf = (...turns: ThreadTurn[]): Thread => ({ v: 1, wholeBook: false, turns })

describe('resultToSave', () => {
  it('turns a finished quiz into the result to save, without citations or markers', () => {
    expect(resultToSave(quiz({ followUpOf: OTHER }))).toEqual({
      id: ID,
      upTo,
      span: 'chapter',
      followUpOf: OTHER,
      questions: [
        { question: 'Question 1?', choices: ['a1', 'b1', 'c1', 'd1'], answer: 1, picked: 1, why: 'Because 1.' },
        { question: 'Question 2?', choices: ['a2', 'b2', 'c2', 'd2'], answer: 1, picked: 3, why: 'Because 2.' },
      ],
    })
    expect(resultToSave(quiz())?.followUpOf).toBeNull()
  })

  it('saves nothing for a quiz not finished, already saved, or from before results were kept', () => {
    expect(resultToSave(quiz({ questions: [asked(1, 1), asked(2, null)] }))).toBeNull()
    expect(resultToSave(quiz({ saved: true }))).toBeNull()
    const { upTo: _, ...noPlace } = quiz()
    expect(resultToSave(noPlace)).toBeNull()
    const { resultId: __, ...noId } = quiz()
    expect(resultToSave(noId)).toBeNull()
  })

  it('saves nothing the account would refuse, such as a question past its limit', () => {
    expect(resultToSave(quiz({ questions: [{ ...asked(1, 1), question: 'q'.repeat(501) }] }))).toBeNull()
  })
})

describe('unsavedResults', () => {
  it('lists each finished quiz in the thread that the account doesn’t hold yet', () => {
    const second = quiz({ resultId: OTHER })
    const thread = threadOf(
      { role: 'user', text: 'Quiz me.', citations: [], at: 1 },
      turnOf(quiz({ saved: true })),
      turnOf(quiz({ questions: [asked(1, null), asked(2, 1)], resultId: OTHER })),
      turnOf(second, 3),
      { role: 'assistant', text: 'An answer', citations: [], at: 4 },
    )
    expect(unsavedResults(thread).map((r) => r.id)).toEqual([OTHER])
  })
})

describe('markSaved', () => {
  it('marks the quiz saved under that id, and leaves the rest alone', () => {
    const thread = threadOf(turnOf(quiz()), turnOf(quiz({ resultId: OTHER }), 3))
    const marked = markSaved(thread, OTHER)
    expect(marked.turns.map((t) => (t.study?.kind === 'quiz' ? t.study.saved : null))).toEqual([undefined, true])
    expect(marked.turns[0]).toBe(thread.turns[0])
  })

  it('answers the same thread when no quiz has that id, as after Clear', () => {
    const thread = threadOf(turnOf(quiz()))
    expect(markSaved(thread, OTHER)).toBe(thread)
  })
})
