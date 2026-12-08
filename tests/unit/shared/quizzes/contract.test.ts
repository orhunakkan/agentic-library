import { describe, expect, it } from 'vitest'
import { citationMarker } from '~/shared/ask/events'
import {
  parseQuizResultsBody,
  parseResultQuestions,
  quizResultsEndpoint,
  RESULT_CHOICE_MAX,
  RESULT_QUESTION_MAX,
  RESULT_QUESTIONS_MAX,
  RESULT_WHY_MAX,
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

  it('posts to the book’s quiz results', () => {
    expect(quizResultsEndpoint('the-prophet').path).toBe('/account/quizzes/the-prophet')
  })
})
