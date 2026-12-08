import type { StudySpan } from '~/shared/ask/events'
import { withoutMarkers } from '~/shared/ask/events'
import type { Thread, ThreadQuiz } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { parseResultQuestions, type QuizResultQuestion } from '~/shared/quizzes/contract'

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
    quiz.questions.map((q) => ({
      question: q.question,
      choices: q.choices,
      answer: q.answer,
      picked: q.picked,
      why: withoutMarkers(q.why),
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

/** The thread with the quiz saved under `resultId` marked saved; the same thread when none has that id. */
export function markSaved(thread: Thread, resultId: string): Thread {
  const index = thread.turns.findIndex((t) => t.study?.kind === 'quiz' && t.study.resultId === resultId)
  const turn = thread.turns[index]
  if (!turn?.study) return thread
  const study: ThreadQuiz = { ...(turn.study as ThreadQuiz), saved: true }
  return { ...thread, turns: thread.turns.map((t, i) => (i === index ? { ...turn, study } : t)) }
}
