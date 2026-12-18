import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AskAction } from './ask-client'

/**
 * The questions Ask's buttons send. Each is translated when it's sent, so the thread shows it in the reader's language
 * and the model answers in that language. The kind of answer (a quiz, a summary) goes with it as an action, so no code
 * reads a question's words.
 */

export const EXPLAIN_QUESTION = msg`Explain this passage in plain words.`
export const RECAP_QUESTION = msg`Recap the book so far.`
export const summaryQuestion = (wholeBook: boolean): MessageDescriptor =>
  wholeBook ? msg`Summarise this chapter.` : msg`Summarise this chapter so far.`
export const EXPLAIN_HIGHLIGHTS = msg`Explain my highlights in this chapter.`
export const JUST_SAID_QUESTION = msg`What was just said?`
/** The start of a question the reader finishes; the panel adds a space after it. */
export const REMIND = msg`Remind me what the book has said about`
const EXPLAIN_CODE = msg`Explain the last code example.`
export const QUIZ_QUESTION = msg`Quiz me on this chapter so far.`
export const FOLLOW_UP_QUESTION = msg`Quiz me again on what I missed.`
export const GUIDE_QUESTION = msg`Write a study guide from what I missed.`
export const FLASHCARDS_QUESTION = msg`Make flashcards from this chapter so far.`
export const TUTOR_QUESTION = msg`Tutor me on this chapter so far. Start with a question for me.`

export type Suggestion =
  | {
      kind: 'ask'
      id: 'tutor' | 'explain' | 'summary' | 'recap' | 'quiz' | 'flashcards' | 'code' | 'highlights'
      label: MessageDescriptor
      hint?: MessageDescriptor
      question: MessageDescriptor
      action?: Extract<AskAction, 'explain' | 'summary' | 'recap' | 'quiz' | 'flashcards'>
      highlights?: true
    }
  | { kind: 'start'; id: 'remind'; label: MessageDescriptor; text: MessageDescriptor }

const withAction = (
  action: 'explain' | 'summary' | 'recap' | 'quiz' | 'flashcards',
  label: MessageDescriptor,
  question: MessageDescriptor,
): Suggestion => ({ kind: 'ask', id: action, label, question, action })

const summary = (wholeBook: boolean, label: MessageDescriptor) =>
  withAction('summary', label, summaryQuestion(wholeBook))
const recap = (label: MessageDescriptor) => withAction('recap', label, RECAP_QUESTION)
const quiz = (label: MessageDescriptor) => withAction('quiz', label, QUIZ_QUESTION)
const flashcards = (label: MessageDescriptor) => withAction('flashcards', label, FLASHCARDS_QUESTION)

const remind = (): Suggestion => ({
  kind: 'start',
  id: 'remind',
  label: msg`Remind me what the book has said about …`,
  text: REMIND,
})

/**
 * What the player offers a listener, before anything is asked and after: the moment just heard, what came before it,
 * and the book's earlier mentions. No quizzes or flashcards, which are kept with a page of a text book.
 */
export const listeningSuggestions = (): Suggestion[] => [
  withAction('explain', msg`What was just said?`, JUST_SAID_QUESTION),
  recap(msg`Recap so far`),
  summary(false, msg`Summarise this chapter so far`),
  remind(),
]

export function suggestions(at: {
  chapterIndex: number
  hasCode: boolean
  highlights: number
  wholeBook: boolean
  /** Tutor mode is on: a plain question that starts the tutoring comes first. */
  tutor?: boolean
}): Suggestion[] {
  const list: Suggestion[] = at.tutor
    ? [{ kind: 'ask', id: 'tutor', label: msg`Tutor me on this chapter so far`, question: TUTOR_QUESTION }]
    : []
  list.push(summary(at.wholeBook, at.wholeBook ? msg`Summarise this chapter` : msg`Summarise this chapter so far`))
  if (at.chapterIndex > 0) list.push(recap(msg`Recap the book so far`))
  list.push(quiz(msg`Quiz me on this chapter so far`), flashcards(msg`Make flashcards from this chapter so far`))
  if (at.hasCode)
    list.push({ kind: 'ask', id: 'code', label: msg`Explain the last code example`, question: EXPLAIN_CODE })
  list.push(remind())
  if (at.highlights > 0) {
    list.push({
      kind: 'ask',
      id: 'highlights',
      label: msg`Explain my highlights in this chapter`,
      hint: msg`Sends your highlights and notes in this chapter with the question.`,
      question: EXPLAIN_HIGHLIGHTS,
      highlights: true,
    })
  }
  return list
}

export function quickQuestions(at: { chapterIndex: number; wholeBook: boolean }): Suggestion[] {
  return [
    summary(at.wholeBook, msg`Summarise chapter`),
    ...(at.chapterIndex > 0 ? [recap(msg`Recap so far`)] : []),
    quiz(msg`Quiz me`),
    flashcards(msg`Flashcards`),
  ]
}
