import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  cardFromQuestion,
  newQuiz,
  pick,
  score,
  scoreLine,
  studyHeading,
  studyReport,
  studyText,
  verdict,
} from '~/client/features/ask/study'
import { type BlankQuestion, type ChoiceQuestion, citationMarker, type ShortQuestion } from '~/shared/ask/events'
import type { ThreadQuestion, ThreadQuiz } from '~/shared/ask/thread'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

/** A message as the panel shows it, in English. */
const said = (message: MessageDescriptor) => testI18n('en')._(message)

const source = { position: { chapter: 'chapter-3', page: 2 }, label: 'Ch. 3 · p. 2' }
const question = (n: number, answer: 0 | 1 | 2 | 3 = 1): ChoiceQuestion => ({
  question: `Question ${n}?`,
  choices: [`a${n}`, `b${n}`, `c${n}`, `d${n}`],
  answer,
  why: `Because ${n}.${citationMarker(0)}`,
  citations: [{ pageHref: '/read/b/c/2', label: 'Ch. 3 · p. 2', citedText: 'x' }],
  source,
})

const { choices: _choices, answer: _answer, ...common } = question(1)
const blank: BlankQuestion = {
  ...common,
  kind: 'blank',
  question: 'She lives at ____.',
  accepted: ['Hartfield', 'home'],
}
const short: ShortQuestion = { ...common, kind: 'short', question: 'Why?', expected: 'To help her.', points: ['Help'] }
const unanswered = { given: null, right: null, markedBy: null, feedback: null }

/** A quiz with its questions as given, whatever was answered. */
const quizOf = (...questions: ThreadQuestion[]): ThreadQuiz => ({ kind: 'quiz', span: 'chapter', questions })

describe('studyReport', () => {
  it('is the quiz as text, with what the model said of each answer it marked, but no answer the reader gave', () => {
    const marked = {
      ...short,
      given: 'My own words',
      right: false,
      markedBy: 'model',
      feedback: 'Not to help.',
    } as const
    const quiz = quizOf({ ...question(1), picked: 2 }, marked)
    expect(studyReport(quiz)).toBe(`${studyText(quiz)}\n\nMarking of 2: Not to help.`)
    expect(studyReport(quiz)).not.toContain('My own words')
  })

  it('is the text alone with nothing marked by the model', () => {
    const quiz = newQuiz('chapter', [question(1), short])
    expect(studyReport(quiz)).toBe(studyText(quiz))
  })
})

describe('a mixed quiz', () => {
  it('starts with nothing answered, whatever the type', () => {
    expect(newQuiz('chapter', [question(1), blank, short]).questions).toEqual([
      { ...question(1), picked: null },
      { ...blank, ...unanswered },
      { ...short, ...unanswered },
    ])
  })

  it('counts a written question once it is marked, right or wrong, and not while it waits for a mark', () => {
    const waiting = { ...short, ...unanswered, given: 'To help' }
    const right = { ...blank, given: 'home', right: true, markedBy: 'match' as const, feedback: null }
    const wrong = { ...waiting, right: false, markedBy: 'model' as const }
    expect(score(quizOf({ ...question(1), picked: 1 }, right, waiting))).toEqual({
      right: 2,
      answered: 2,
      total: 3,
      done: false,
    })
    expect(score(quizOf({ ...question(1), picked: 1 }, right, wrong))).toMatchObject({ right: 2, done: true })
  })

  it('takes a pick only for a multiple-choice question', () => {
    const quiz = newQuiz('chapter', [blank])
    expect(pick(quiz, 0, 1)).toBe(quiz)
  })

  it('says right or not for each type, with a blank’s answer', () => {
    const marked = (right: boolean) => ({ given: 'x', right, markedBy: 'reader' as const, feedback: null })
    expect(said(verdict({ ...blank, ...marked(true) }))).toBe('Right.')
    expect(said(verdict({ ...blank, ...marked(false) }))).toBe('Not quite. The answer is Hartfield.')
    expect(said(verdict({ ...short, ...marked(true) }))).toBe('Right.')
    expect(said(verdict({ ...short, ...marked(false) }))).toBe('Not quite.')
  })

  it('goes back to the model as text, each question with its right answer', () => {
    expect(studyText(newQuiz('chapter', [blank, short]))).toBe(
      'Quiz on this chapter so far:\n\n1. She lives at ____.\nRight answer: Hartfield. Why: Because 1.\n\n2. Why?\nRight answer: To help her. Why: Because 1.',
    )
  })

  it('makes a flashcard with the first accepted answer, or the expected one, before the reason', () => {
    expect(cardFromQuestion(blank)).toEqual({ front: 'She lives at ____.', back: 'Hartfield. Because 1.', source })
    expect(cardFromQuestion(short)).toEqual({ front: 'Why?', back: 'To help her. Because 1.', source })
  })
})

describe('a quiz in the thread', () => {
  it('starts with no picks, and keeps where it was asked, its result’s id and the quiz it follows up', () => {
    const upTo = { chapter: 'chapter-3', page: 2 }
    const resultId = '00000000-0000-4000-8000-000000000001'
    const followUpOf = '00000000-0000-4000-8000-000000000002'
    expect(newQuiz('two', [question(1)], { upTo, resultId, followUpOf })).toEqual({
      kind: 'quiz',
      span: 'two',
      questions: [{ ...question(1), picked: null }],
      upTo,
      resultId,
      followUpOf,
    })
    expect(newQuiz('chapter', [question(1)], { upTo, resultId, followUpOf: null })).not.toHaveProperty('followUpOf')
    expect(newQuiz('chapter', [question(1)])).toEqual({
      kind: 'quiz',
      span: 'chapter',
      questions: [{ ...question(1), picked: null }],
    })
  })

  it('takes one pick per question and never changes it', () => {
    let quiz = newQuiz('chapter', [question(1), question(2, 2), question(3)])
    quiz = pick(quiz, 0, 1)
    expect(pick(quiz, 0, 3)).toBe(quiz)
    expect(pick(quiz, 9, 0)).toBe(quiz)
    expect(pick(quiz, 1, 4)).toBe(quiz)
    quiz = pick(quiz, 1, 0)
    expect(quiz.questions.map((q) => (q.kind ? null : q.picked))).toEqual([1, 0, null])
    expect(score(quiz)).toEqual({ right: 1, answered: 2, total: 3, done: false })
    quiz = pick(quiz, 2, 1)
    expect(score(quiz)).toMatchObject({ right: 2, done: true })
    expect(said(scoreLine(quiz))).toBe('You got 2 of 3 right.')
    if (quiz.kind !== 'quiz') throw new Error('not a quiz')
    expect(said(verdict(quiz.questions[0] as never))).toBe('Right.')
    expect(said(verdict(quiz.questions[1] as never))).toBe('Not quite. The answer is C.')
  })

  it('has a heading for each kind and span', () => {
    const five = newQuiz(
      'chapter',
      [1, 2, 3, 4, 5].map((n) => question(n)),
    )
    expect(said(studyHeading(five))).toBe('5 questions on this chapter so far')
    expect(said(studyHeading({ ...five, span: 'two' }))).toBe('5 questions on this chapter so far and the one before')
    const cards = {
      kind: 'cards' as const,
      span: 'two' as const,
      cards: [{ front: 'f', back: 'b', citations: [], source }],
    }
    expect(said(studyHeading(cards))).toBe('1 flashcard from this chapter so far and the one before')
    expect(said(studyHeading({ ...cards, span: 'chapter', cards: [...cards.cards, ...cards.cards] }))).toBe(
      '2 flashcards from this chapter so far',
    )
    expect(score(cards)).toEqual({ right: 0, answered: 0, total: 0, done: false })
    const pseudo = testI18n('en-XA')
    const headings = [five, { ...five, span: 'two' as const }, cards, { ...cards, span: 'chapter' as const }]
    expect(untranslatedWords(headings.map((study) => pseudo._(studyHeading(study))))).toEqual([])
  })

  it('renders as plain text for history, without citation markers', () => {
    const text = studyText(newQuiz('chapter', [question(1), question(2, 3)]))
    expect(text).toBe(
      'Quiz on this chapter so far:\n\n1. Question 1?\nA) a1\nB) b1\nC) c1\nD) d1\nRight answer: B. Why: Because 1.\n\n2. Question 2?\nA) a2\nB) b2\nC) c2\nD) d2\nRight answer: D. Why: Because 2.',
    )
    const cards = studyText({
      kind: 'cards',
      span: 'two',
      cards: [{ front: 'Term', back: `Meaning.${citationMarker(0)}`, citations: [], source }],
    })
    expect(cards).toBe('Flashcards from this chapter so far and the one before:\n\n1. Term\nMeaning.')
  })
})

describe('cardFromQuestion', () => {
  it('puts the question on the front, the right choice and the reason on the back', () => {
    expect(cardFromQuestion(question(1))).toEqual({ front: 'Question 1?', back: 'b1. Because 1.', source })
    expect(cardFromQuestion({ ...question(1), choices: ['a', 'It was spring.', 'c', 'd'] }).back).toBe(
      'It was spring. Because 1.',
    )
  })

  it('cuts the back to 500 characters', () => {
    const long = cardFromQuestion({ ...question(1), why: `${'word '.repeat(200)}${citationMarker(0)}` })
    expect([...long.back].length).toBeLessThanOrEqual(500)
    expect(long.back.endsWith('…')).toBe(true)
    expect(long.back.startsWith('b1. word word')).toBe(true)
  })
})
