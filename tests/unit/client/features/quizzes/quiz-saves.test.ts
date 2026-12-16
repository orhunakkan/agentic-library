import { describe, expect, it } from 'vitest'
import {
  answerWith,
  changeWritten,
  markAs,
  markSaved,
  resultToSave,
  takeMark,
  unknownAnswer,
  unsavedResults,
  writtenAt,
} from '~/client/features/quizzes/quiz-saves'
import { citationMarker } from '~/shared/ask/events'
import type { Thread, ThreadQuiz, ThreadTurn, ThreadWritten } from '~/shared/ask/thread'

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

const { choices: _choices, answer: _answer, picked: _picked, ...common } = asked(1, null)
const unanswered = { given: null, right: null, markedBy: null, feedback: null }
const blank: ThreadWritten = {
  ...common,
  ...unanswered,
  kind: 'blank',
  question: 'She lives at ____.',
  accepted: ['Hartfield'],
}
const short: ThreadWritten = { ...common, ...unanswered, kind: 'short', expected: 'To help.', points: ['Help'] }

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

/** A quiz's result as it was sent. */
const sent = (study: ThreadQuiz) => {
  const result = resultToSave(study)
  if (!result) throw new Error('nothing to send')
  return result
}

describe('a written answer', () => {
  it('marks a blank as it is answered, counting a close answer as right', () => {
    expect(answerWith(blank, ' hartfeild ')).toEqual({ ...blank, given: 'hartfeild', right: true, markedBy: 'match' })
    expect(answerWith(blank, 'Randalls')).toEqual({ ...blank, given: 'Randalls', right: false, markedBy: 'match' })
  })

  it('leaves a short answer to be marked, and takes the mark for the answer that was sent', () => {
    const waiting = answerWith(short, 'To help')
    expect(waiting).toEqual({ ...short, given: 'To help' })
    const mark = { right: false, feedback: 'Say how.' }
    const marked = { ...short, given: 'To help', right: false, markedBy: 'model', feedback: 'Say how.' }
    expect(waiting && takeMark(waiting, 'To help', mark)).toEqual(marked)
    expect(waiting && takeMark(waiting, 'To help', { right: true, feedback: '' })).toMatchObject({ feedback: null })
    expect(waiting && takeMark(waiting, 'Something else', mark)).toBeNull()
    expect(takeMark({ ...short, given: 'To help', right: true, markedBy: 'reader' }, 'To help', mark)).toBeNull()
  })

  it('takes one answer, never an empty one, without what the account can’t keep', () => {
    expect(answerWith({ ...short, given: 'First' }, 'Second')).toBeNull()
    expect(answerWith(blank, '  ')).toBeNull()
    expect(answerWith(short, 'To\u0000 help\ud800')?.given).toBe('To help\ufffd')
  })

  it('is wrong when the reader doesn’t know, marked by the reader', () => {
    const unknown = { given: '', right: false, markedBy: 'reader', feedback: null }
    expect(unknownAnswer(blank)).toEqual({ ...blank, ...unknown })
    expect(unknownAnswer({ ...short, given: 'Something' })).toBeNull()
  })

  it('takes the reader’s own mark over any other, keeping the feedback, but not for no answer', () => {
    const marked: ThreadWritten = { ...short, given: 'x', right: false, markedBy: 'model', feedback: 'No.' }
    expect(markAs(marked, true)).toEqual({ ...marked, right: true, markedBy: 'reader' })
    expect(markAs({ ...short, given: 'x' }, true)).toMatchObject({ right: true, markedBy: 'reader' })
    expect(markAs(short, true)).toBeNull()
    expect(markAs({ ...short, given: '', right: false, markedBy: 'reader' }, true)).toBeNull()
  })

  it('is changed in the quiz with that result, which is then no longer saved', () => {
    const other = turnOf(quiz({ resultId: OTHER, questions: [blank] }), 3)
    const thread = threadOf(turnOf(quiz({ questions: [asked(1, 1), blank], saved: true })), other)
    const changed = changeWritten(thread, ID, 1, (question) => answerWith(question, 'Hartfield'))
    expect(changed.turns[0]?.study).toEqual(
      quiz({ questions: [asked(1, 1), { ...blank, given: 'Hartfield', right: true, markedBy: 'match' as const }] }),
    )
    expect(changed.turns[1]).toBe(other)
    expect(writtenAt(changed, ID, 1)?.given).toBe('Hartfield')
    expect(writtenAt(thread, ID, 0)).toBeNull()
  })

  it('changes nothing for a quiz no longer in the conversation, another type, or a change that doesn’t apply', () => {
    const thread = threadOf(turnOf(quiz({ questions: [asked(1, 1), blank] })))
    expect(changeWritten(thread, OTHER, 1, unknownAnswer)).toBe(thread)
    expect(changeWritten(thread, ID, 0, unknownAnswer)).toBe(thread)
    expect(changeWritten(thread, ID, 7, unknownAnswer)).toBe(thread)
    expect(changeWritten(thread, ID, 1, () => null)).toBe(thread)
  })

  it('is saved with its mark once every question has one', () => {
    const unfinished = quiz({ questions: [asked(1, 1), { ...short, given: 'To help' }] })
    expect(resultToSave(unfinished)).toBeNull()
    const marked = { given: 'To help', right: true, markedBy: 'model' as const, feedback: 'Yes.' }
    expect(resultToSave(quiz({ questions: [{ ...short, ...marked }] }))?.questions).toEqual([
      { kind: 'short', question: 'Question 1?', expected: 'To help.', points: ['Help'], why: 'Because 1.', ...marked },
    ])
  })
})

describe('markSaved', () => {
  it('marks the quiz saved under that id, and leaves the rest alone', () => {
    const thread = threadOf(turnOf(quiz()), turnOf(quiz({ resultId: OTHER }), 3))
    const marked = markSaved(thread, sent(quiz({ resultId: OTHER })))
    expect(marked.turns.map((t) => (t.study?.kind === 'quiz' ? t.study.saved : null))).toEqual([undefined, true])
    expect(marked.turns[0]).toBe(thread.turns[0])
  })

  it('answers the same thread when no quiz has that id, as after Clear', () => {
    const thread = threadOf(turnOf(quiz()))
    expect(markSaved(thread, sent(quiz({ resultId: OTHER })))).toBe(thread)
  })

  it('leaves a quiz unsaved that changed while its save was on the way, so it is sent again', () => {
    const marked = { ...blank, given: 'Hartfeild', right: true, markedBy: 'match' as const }
    const before = quiz({ questions: [marked] })
    const overruled = threadOf(turnOf(quiz({ questions: [{ ...marked, right: false, markedBy: 'reader' as const }] })))
    expect(markSaved(overruled, sent(before))).toBe(overruled)
    expect(unsavedResults(overruled)).toHaveLength(1)
  })
})
