import { type StudySpan, withoutMarkers } from '~/shared/ask/events'
import type { Thread, ThreadQuiz, ThreadWritten } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { storableText } from '~/shared/lib/storable-text'
import { parseResultQuestions, type QuizResultQuestion, type ShortMark } from '~/shared/quizzes/contract'
import { markBlank } from '~/shared/quizzes/marking'

/** A finished quiz as the account keeps it: the save action's body, without its action. */
export interface QuizResultToSave {
  id: string
  upTo: PagePosition
  span: StudySpan
  questions: QuizResultQuestion[]
  followUpOf: string | null
}

/**
 * The result to save for a quiz: only when every question has an answer, it knows where it was asked and its id, and
 * the account doesn't hold it yet. A quiz the account would refuse, such as one with a question past its limit, is
 * never saved, so it isn't sent again on every pick.
 */
export function resultToSave(quiz: ThreadQuiz): QuizResultToSave | null {
  if (quiz.saved || !quiz.upTo || !quiz.resultId) return null
  const questions = parseResultQuestions(
    quiz.questions.map(({ citations: _citations, source: _source, ...question }) => ({
      ...question,
      why: withoutMarkers(question.why),
    })),
  )
  if (!questions) return null
  return { id: quiz.resultId, upTo: quiz.upTo, span: quiz.span, questions, followUpOf: quiz.followUpOf ?? null }
}

/** Every finished quiz in the thread whose result the account doesn't hold yet, oldest first. */
export const unsavedResults = (thread: Thread): QuizResultToSave[] =>
  thread.turns.flatMap((turn) => {
    const result = turn.study?.kind === 'quiz' ? resultToSave(turn.study) : null
    return result ? [result] : []
  })

/** The quiz in the thread whose result has this id; null when none has, as after another conversation was opened. */
const quizOf = (thread: Thread, resultId: string): ThreadQuiz | null =>
  thread.turns
    .flatMap((turn) => (turn.study?.kind === 'quiz' ? [turn.study] : []))
    .find((quiz) => quiz.resultId === resultId) ?? null

const withQuiz = (thread: Thread, quiz: ThreadQuiz, changed: ThreadQuiz): Thread => ({
  ...thread,
  turns: thread.turns.map((turn) => (turn.study === quiz ? { ...turn, study: changed } : turn)),
})

/**
 * The thread with the quiz marked saved whose result the account now holds; the same thread when it isn't there, or
 * has changed since it was sent, as when the reader overruled a mark meanwhile.
 */
export function markSaved(thread: Thread, result: QuizResultToSave): Thread {
  const quiz = quizOf(thread, result.id)
  if (!quiz || JSON.stringify(resultToSave(quiz)) !== JSON.stringify(result)) return thread
  return withQuiz(thread, quiz, { ...quiz, saved: true })
}

/** A written question of the quiz with this result; null for any other. */
export function writtenAt(thread: Thread, resultId: string, index: number): ThreadWritten | null {
  const question = quizOf(thread, resultId)?.questions[index]
  return question?.kind ? question : null
}

/**
 * The thread with a written question of a quiz changed, and that quiz no longer saved, so it is sent again, also when
 * the reader has deleted its result since: a quiz they mark anew is one they want kept. The same thread when the
 * question isn't there or `change` answers null, as it doesn't apply.
 */
export function changeWritten(
  thread: Thread,
  resultId: string,
  index: number,
  change: (question: ThreadWritten) => ThreadWritten | null,
): Thread {
  const quiz = quizOf(thread, resultId)
  const question = writtenAt(thread, resultId, index)
  const changed = question && change(question)
  if (!quiz || !changed) return thread
  const { saved: _saved, ...rest } = quiz
  return withQuiz(thread, quiz, { ...rest, questions: quiz.questions.map((q, i) => (i === index ? changed : q)) })
}

/** The question answered: a blank marked at once, a short answer still to be. Null for no words, or a second answer. */
export function answerWith(question: ThreadWritten, text: string): ThreadWritten | null {
  const given = storableText(text).trim()
  if (!given || question.given !== null) return null
  if (question.kind === 'short') return { ...question, given }
  return { ...question, given, right: markBlank(given, question.accepted) !== 'wrong', markedBy: 'match' }
}

/** The question as "I don't know": wrong, with nothing to mark. */
export const unknownAnswer = (question: ThreadWritten): ThreadWritten | null =>
  question.given === null ? { ...question, given: '', right: false, markedBy: 'reader' } : null

/** The question with the model's mark of `given`, unless it has been marked since, or answered otherwise. */
export const takeMark = (question: ThreadWritten, given: string, mark: ShortMark): ThreadWritten | null =>
  question.given === given && question.right === null
    ? { ...question, right: mark.right, markedBy: 'model', feedback: mark.feedback || null }
    : null

/** The question with the reader's own mark, whatever it was marked before. */
export const markAs = (question: ThreadWritten, right: boolean): ThreadWritten | null =>
  question.given ? { ...question, right, markedBy: 'reader' } : null
