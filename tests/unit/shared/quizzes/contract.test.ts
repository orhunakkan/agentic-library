import { describe, expect, it } from 'vitest'
import { citationMarker } from '~/shared/ask/events'
import {
  isRightResult,
  parseQuizResultsBody,
  parseResultQuestions,
  quizResultsEndpoint,
  RESULT_CHOICE_MAX,
  RESULT_QUESTION_MAX,
  RESULT_QUESTIONS_MAX,
  RESULT_WHY_MAX,
  rightAnswerOf,
} from '~/shared/quizzes/contract'

const question = (extra: Record<string, unknown> = {}) => ({
  question: 'Why does Emma take up Harriet?',
  choices: ['To improve her', 'For money', 'Her father asks', 'To spite Mr Knightley'],
  answer: 0,
  picked: 2,
  why: 'She sees a project in her.',
  ...extra,
})

describe('parseResultQuestions', () => {
  it('reads a quiz’s questions with the reader’s picks', () => {
    expect(parseResultQuestions([question(), question({ picked: 0 })])).toEqual([question(), question({ picked: 0 })])
  })

  it('takes the citation markers out of why', () => {
    const [read] = parseResultQuestions([question({ why: `She sees a project${citationMarker(0)} in her.` })]) ?? []
    expect(read?.why).toBe('She sees a project in her.')
  })

  it('takes NUL characters out, as the account can’t store them', () => {
    const [read] =
      parseResultQuestions([
        question({ question: 'Why\u0000?', choices: ['A\u0000', 'B', 'C', 'D'], why: 'Be\u0000cause.' }),
      ]) ?? []
    expect(read).toMatchObject({ question: 'Why?', choices: ['A', 'B', 'C', 'D'], why: 'Because.' })
    expect(parseResultQuestions([question({ choices: ['A', 'A\u0000', 'C', 'D'] })])).toBeNull()
    expect(parseResultQuestions([question({ question: '\u0000' })])).toBeNull()
  })

  it('takes 1 to RESULT_QUESTIONS_MAX questions', () => {
    expect(RESULT_QUESTIONS_MAX).toBe(10)
    expect(parseResultQuestions([])).toBeNull()
    expect(parseResultQuestions(Array.from({ length: 10 }, () => question()))).toHaveLength(10)
    expect(parseResultQuestions(Array.from({ length: 11 }, () => question()))).toBeNull()
    expect(parseResultQuestions('questions')).toBeNull()
    expect(parseResultQuestions(null)).toBeNull()
  })

  it('holds each text to its limit, counted in characters', () => {
    expect([RESULT_QUESTION_MAX, RESULT_CHOICE_MAX, RESULT_WHY_MAX]).toEqual([500, 300, 1_000])
    expect(parseResultQuestions([question({ question: '😀'.repeat(500) })])).not.toBeNull()
    expect(parseResultQuestions([question({ question: 'q'.repeat(501) })])).toBeNull()
    const long = (text: string) => ['A', 'B', 'C', text]
    expect(parseResultQuestions([question({ choices: long('c'.repeat(300)) })])).not.toBeNull()
    expect(parseResultQuestions([question({ choices: long('c'.repeat(301)) })])).toBeNull()
    expect(parseResultQuestions([question({ why: 'w'.repeat(1_000) })])).not.toBeNull()
    expect(parseResultQuestions([question({ why: 'w'.repeat(1_001) })])).toBeNull()
  })

  it('refuses an empty question or choice', () => {
    expect(parseResultQuestions([question({ question: '  ' })])).toBeNull()
    expect(parseResultQuestions([question({ choices: ['A', 'B', 'C', ''] })])).toBeNull()
  })

  it('refuses repeated choices, and anything but four', () => {
    expect(parseResultQuestions([question({ choices: ['A', 'B', 'A', 'D'] })])).toBeNull()
    expect(parseResultQuestions([question({ choices: ['A', 'B', 'C'] })])).toBeNull()
    expect(parseResultQuestions([question({ choices: ['A', 'B', 'C', 'D', 'E'] })])).toBeNull()
    expect(parseResultQuestions([question({ choices: ['A', 'B', 'C', 4] })])).toBeNull()
  })

  it('refuses an answer or a pick out of range, or a missing pick', () => {
    expect(parseResultQuestions([question({ picked: 4 })])).toBeNull()
    expect(parseResultQuestions([question({ picked: -1 })])).toBeNull()
    expect(parseResultQuestions([question({ picked: null })])).toBeNull()
    expect(parseResultQuestions([question({ picked: 1.5 })])).toBeNull()
    expect(parseResultQuestions([question({ answer: 4 })])).toBeNull()
    const { picked: _, ...unpicked } = question()
    expect(parseResultQuestions([unpicked])).toBeNull()
  })

  it('refuses a field it doesn’t know, such as citations', () => {
    expect(parseResultQuestions([question({ citations: [] })])).toBeNull()
  })
})

const blank = (extra: Record<string, unknown> = {}) => ({
  kind: 'blank',
  question: 'Emma lives at ____ with her father.',
  accepted: ['Hartfield', 'Hartfield House'],
  given: 'hartfield',
  right: true,
  markedBy: 'match',
  feedback: null,
  why: 'The first page names the house.',
  ...extra,
})

const short = (extra: Record<string, unknown> = {}) => ({
  kind: 'short',
  question: 'Why does Emma take up Harriet?',
  expected: 'She wants to improve her and find her a husband.',
  points: ['She wants to improve her', 'She means to find her a husband'],
  given: 'To improve her.',
  right: false,
  markedBy: 'model',
  feedback: 'You left out the husband.',
  why: 'She sees a project in her.',
  ...extra,
})

describe('a written answer', () => {
  it('is read beside multiple choice, each with exactly its own fields', () => {
    const mixed = [question(), blank(), short()]
    expect(parseResultQuestions(mixed)).toEqual(mixed)
    expect(parseResultQuestions([blank({ choices: [] })])).toBeNull()
    expect(parseResultQuestions([short({ accepted: ['x'] })])).toBeNull()
    expect(parseResultQuestions([question({ kind: 'choice' })])).toBeNull()
    expect(parseResultQuestions([blank({ kind: 'essay' })])).toBeNull()
    const { feedback: _, ...withoutFeedback } = short()
    expect(parseResultQuestions([withoutFeedback])).toBeNull()
  })

  it('needs one gap and one to four accepted answers in a blank', () => {
    expect(parseResultQuestions([blank({ question: 'Emma lives there.' })])).toBeNull()
    expect(parseResultQuestions([blank({ question: '____ lives at ____.' })])).toBeNull()
    expect(parseResultQuestions([blank({ question: 'Emma lives at ______.' })])).toBeNull()
    expect(parseResultQuestions([blank({ accepted: [] })])).toBeNull()
    expect(parseResultQuestions([blank({ accepted: ['a', 'b', 'c', 'd'] })])).not.toBeNull()
    expect(parseResultQuestions([blank({ accepted: ['a', 'b', 'c', 'd', 'e'] })])).toBeNull()
    expect(parseResultQuestions([blank({ accepted: ['a', ' '] })])).toBeNull()
  })

  it('needs an expected answer and one to three points in a short one', () => {
    expect(parseResultQuestions([short({ expected: '' })])).toBeNull()
    expect(parseResultQuestions([short({ points: [] })])).toBeNull()
    expect(parseResultQuestions([short({ points: ['a', 'b', 'c', 'd'] })])).toBeNull()
  })

  it('holds each new text to its limit', () => {
    const fits = [
      blank({ accepted: ['a'.repeat(80)], given: 'g'.repeat(100) }),
      short({
        expected: 'e'.repeat(400),
        points: ['p'.repeat(120)],
        given: 'g'.repeat(500),
        feedback: 'f'.repeat(400),
      }),
    ]
    expect(parseResultQuestions(fits)).toEqual(fits)
    const over = [
      blank({ accepted: ['a'.repeat(81)] }),
      blank({ given: 'g'.repeat(101) }),
      short({ expected: 'e'.repeat(401) }),
      short({ points: ['p'.repeat(121)] }),
      short({ given: 'g'.repeat(501) }),
      short({ feedback: 'f'.repeat(401) }),
    ]
    for (const written of over) expect(parseResultQuestions([written]), JSON.stringify(written)).toBeNull()
  })

  it('needs a mark, by what can mark it', () => {
    expect(parseResultQuestions([blank({ right: null })])).toBeNull()
    expect(parseResultQuestions([blank({ markedBy: null })])).toBeNull()
    expect(parseResultQuestions([blank({ markedBy: 'model' })])).toBeNull()
    expect(parseResultQuestions([short({ markedBy: 'match' })])).toBeNull()
    expect(parseResultQuestions([blank({ markedBy: 'reader' }), short({ markedBy: 'reader' })])).toHaveLength(2)
  })

  it('reads “I don’t know” as no answer, which only the reader marks, and never as right', () => {
    const unknown = { given: '', right: false, markedBy: 'reader', feedback: null }
    expect(parseResultQuestions([blank(unknown), short(unknown)])).toEqual([blank(unknown), short(unknown)])
    expect(parseResultQuestions([short({ ...unknown, right: true })])).toBeNull()
    expect(parseResultQuestions([short({ ...unknown, markedBy: 'model' })])).toBeNull()
  })

  it('loses its NUL characters and citation markers', () => {
    const [read] =
      parseResultQuestions([short({ given: 'To\u0000 improve', why: `A project${citationMarker(0)}.` })]) ?? []
    expect(read).toMatchObject({ given: 'To improve', why: 'A project.' })
  })
})

describe('isRightResult and rightAnswerOf', () => {
  it('go by the pick for a choice, and by the mark for a written answer', () => {
    const read = (value: unknown) => parseResultQuestions([value])?.[0] as never
    expect([question(), question({ picked: 0 }), blank(), short()].map((q) => isRightResult(read(q)))).toEqual([
      false,
      true,
      true,
      false,
    ])
    expect([question(), blank(), short()].map((q) => rightAnswerOf(read(q)))).toEqual([
      'To improve her',
      'Hartfield',
      'She wants to improve her and find her a husband.',
    ])
  })
})

describe('parseQuizResultsBody', () => {
  const ID = '00000000-0000-4000-8000-00000000000a'
  const save = (extra: Record<string, unknown> = {}) => ({
    action: 'save',
    id: ID,
    upTo: { chapter: 'one', page: 2 },
    span: 'chapter',
    questions: [question()],
    followUpOf: null,
    ...extra,
  })

  it('reads a list at the reader’s page, and a delete', () => {
    expect(parseQuizResultsBody({ action: 'list', position: { printedPage: 12 } })).toEqual({
      action: 'list',
      position: { printedPage: 12 },
    })
    expect(parseQuizResultsBody({ action: 'delete' })).toEqual({ action: 'delete' })
    expect(parseQuizResultsBody({ action: 'delete_guide' })).toEqual({ action: 'delete_guide' })
    expect(parseQuizResultsBody({ action: 'delete_guide', id: ID })).toBeNull()
  })

  it('reads a save, with the id lower-cased and a follow-up’s first quiz', () => {
    expect(parseQuizResultsBody(save())).toEqual(save())
    expect(parseQuizResultsBody(save({ id: ID.toUpperCase(), span: 'two', followUpOf: ID.toUpperCase() }))).toEqual(
      save({ span: 'two', followUpOf: ID }),
    )
  })

  it('refuses a save with a bad id, place, span, questions or follow-up', () => {
    expect(parseQuizResultsBody(save({ id: 'quiz-1' }))).toBeNull()
    expect(parseQuizResultsBody(save({ upTo: { chapter: 'one' } }))).toBeNull()
    expect(parseQuizResultsBody(save({ span: 'book' }))).toBeNull()
    expect(parseQuizResultsBody(save({ questions: [] }))).toBeNull()
    expect(parseQuizResultsBody(save({ questions: [question({ picked: null })] }))).toBeNull()
    expect(parseQuizResultsBody(save({ followUpOf: 'earlier' }))).toBeNull()
    const { followUpOf: _, ...withoutFollowUp } = save()
    expect(parseQuizResultsBody(withoutFollowUp)).toBeNull()
  })

  it('refuses an unknown action, a missing position and any extra field', () => {
    expect(parseQuizResultsBody({ action: 'view' })).toBeNull()
    expect(parseQuizResultsBody({ action: 'list' })).toBeNull()
    expect(parseQuizResultsBody({ action: 'delete', position: { printedPage: 1 } })).toBeNull()
    expect(parseQuizResultsBody(save({ correct: 5 }))).toBeNull()
    expect(parseQuizResultsBody(null)).toBeNull()
  })

  const mark = (extra: Record<string, unknown> = {}) => ({
    action: 'mark',
    question: 'Why does Emma take up Harriet?',
    expected: 'To improve her.',
    points: ['To improve her'],
    position: { chapter: 'one', page: 2 },
    given: 'She is bored.',
    ...extra,
  })

  it('reads a short answer to mark, within a result’s limits', () => {
    expect(parseQuizResultsBody(mark())).toEqual(mark())
    expect(parseQuizResultsBody(mark({ given: 'g'.repeat(500) }))).not.toBeNull()
    const bad = [
      { given: ' ' },
      { given: 'g'.repeat(501) },
      { given: null },
      { question: 'q'.repeat(501) },
      { expected: '' },
      { points: [] },
      { points: ['a', 'b', 'c', 'd'] },
      { position: 'one' },
      { right: true },
    ]
    for (const extra of bad) expect(parseQuizResultsBody(mark(extra)), JSON.stringify(extra)).toBeNull()
  })

  it('posts to the book’s quiz results', () => {
    expect(quizResultsEndpoint('the-prophet').path).toBe('/account/quizzes/the-prophet')
  })
})
