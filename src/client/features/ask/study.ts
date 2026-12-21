import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { type CardDraft, type QuizQuestion, type StudySpan, withoutMarkers } from '~/shared/ask/events'
import type { ThreadQuestion, ThreadQuiz, ThreadStudy } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { BACK_MAX } from '~/shared/flashcards/limits'
import { rightAnswerOf } from '~/shared/quizzes/contract'

const LETTERS = ['A', 'B', 'C', 'D'] as const
export const letter = (index: number) => LETTERS[index] ?? '?'

const where = (span: StudySpan) => (span === 'two' ? 'this chapter so far and the one before' : 'this chapter so far')

/** A quiz's or flashcards' heading: how many there are, and what they're on, a whole sentence for each. */
export function studyHeading(study: ThreadStudy): MessageDescriptor {
  const two = study.span === 'two'
  if (study.kind === 'quiz') {
    const questions = study.questions.length
    return two
      ? msg`${plural(questions, {
          one: '# question on this chapter so far and the one before',
          other: '# questions on this chapter so far and the one before',
        })}`
      : msg`${plural(questions, { one: '# question on this chapter so far', other: '# questions on this chapter so far' })}`
  }
  const cards = study.cards.length
  return two
    ? msg`${plural(cards, {
        one: '# flashcard from this chapter so far and the one before',
        other: '# flashcards from this chapter so far and the one before',
      })}`
    : msg`${plural(cards, { one: '# flashcard from this chapter so far', other: '# flashcards from this chapter so far' })}`
}

/**
 * A quiz as it arrives, with nothing answered. `upTo` is the place it was asked from and `resultId` the id its result is saved
 * under; `followUpOf` is the result of the quiz it follows up.
 */
export function newQuiz(
  span: StudySpan,
  questions: readonly QuizQuestion[],
  { upTo, resultId, followUpOf }: { upTo?: PagePosition; resultId?: string; followUpOf?: string | null } = {},
): ThreadQuiz {
  return {
    kind: 'quiz',
    span,
    questions: questions.map((q) =>
      q.kind ? { ...q, given: null, right: null, markedBy: null, feedback: null } : { ...q, picked: null },
    ),
    ...(upTo ? { upTo } : {}),
    ...(resultId ? { resultId } : {}),
    ...(followUpOf ? { followUpOf } : {}),
  }
}

export function pick<S extends ThreadStudy>(study: S, index: number, choice: number): S {
  if (study.kind !== 'quiz' || choice < 0 || choice > 3 || !Number.isInteger(choice)) return study
  const question = study.questions[index]
  if (!question || question.kind || question.picked !== null) return study
  const picked: ThreadQuestion = { ...question, picked: choice }
  return { ...study, questions: study.questions.map((q, i) => (i === index ? picked : q)) }
}

const isRight = (q: ThreadQuestion) => (q.kind ? q.right === true : q.picked === q.answer)

/** Whether a question is finished: picked, or answered in words and marked. */
export const isFinished = (q: ThreadQuestion) => (q.kind ? q.right !== null : q.picked !== null)

export function score(study: ThreadStudy): { right: number; answered: number; total: number; done: boolean } {
  if (study.kind !== 'quiz') return { right: 0, answered: 0, total: 0, done: false }
  const answered = study.questions.filter(isFinished).length
  const total = study.questions.length
  return { right: study.questions.filter(isRight).length, answered, total, done: answered === total }
}

/** What the quiz says once a question is finished: right, or else the answer, but for a short question's, which is long. */
export function verdict(question: ThreadQuestion): MessageDescriptor {
  if (isRight(question)) return msg`Right.`
  if (question.kind === 'short') return msg`Not quite.`
  const answer = question.kind ? rightAnswerOf(question) : letter(question.answer)
  return msg`Not quite. The answer is ${answer}.`
}

/** The quiz's score once every question is answered. */
export function scoreLine(study: ThreadStudy): MessageDescriptor {
  const { right, total } = score(study)
  return msg`You got ${right} of ${total} right.`
}

function cut(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  const head = chars.slice(0, max - 1).join('')
  const space = head.lastIndexOf(' ')
  return `${(space > head.length * 0.6 ? head.slice(0, space) : head).trimEnd()}…`
}

/** An answer as a sentence, with one full stop whatever it ended with. */
const sentence = (answer: string) => `${answer.replace(/[.!?]+$/, '')}.`

export function cardFromQuestion(question: QuizQuestion): Pick<CardDraft, 'front' | 'back' | 'source'> {
  return {
    front: question.question,
    back: cut(`${sentence(rightAnswerOf(question))} ${withoutMarkers(question.why)}`, BACK_MAX),
    source: question.source,
  }
}

/**
 * A quiz or flashcards as the thread's text: never shown, it goes back to the model as the conversation so far, so it
 * stays in English, as the questions sent do.
 */
export function studyText(study: ThreadStudy): string {
  if (study.kind === 'quiz') {
    const items = study.questions.map((question, i) => {
      const choices = question.kind ? '' : `${question.choices.map((c, j) => `${letter(j)}) ${c}`).join('\n')}\n`
      const answer = sentence(question.kind ? rightAnswerOf(question) : letter(question.answer))
      return `${i + 1}. ${question.question}\n${choices}Right answer: ${answer} Why: ${withoutMarkers(question.why)}`
    })
    return `Quiz on ${where(study.span)}:\n\n${items.join('\n\n')}`
  }
  const items = study.cards.map((c, i) => `${i + 1}. ${c.front}\n${withoutMarkers(c.back)}`)
  return `Flashcards from ${where(study.span)}:\n\n${items.join('\n\n')}`
}

/**
 * A quiz or flashcards as a report of them sends it: its text, with what the model said of each answer it marked. The
 * reader's own answers aren't in it.
 */
export function studyReport(study: ThreadStudy): string {
  if (study.kind !== 'quiz') return studyText(study)
  const markings = study.questions.flatMap((question, i) =>
    question.kind && question.markedBy === 'model' && question.feedback
      ? [`Marking of ${i + 1}: ${question.feedback}`]
      : [],
  )
  return [studyText(study), ...markings].join('\n\n')
}
