import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { questionOf, type ThreadTurn } from '~/shared/ask/thread'
import type { JournalEntryCreate } from '~/shared/book-journal/contract'
import { ENTRY_MAX, QUESTION_MAX } from '~/shared/book-journal/limits'
import { cutAtWord } from '~/shared/lib/cut-at-word'
import type { JournalProblem } from '../book-journal/journal-client'
import { plainAnswer } from './answer-format'

/**
 * The journal entry that saves the answer at `index`: its plain text, from Ask, with the question asked before it
 * without its quoted passage, on one line. Both are cut at a word to what the journal takes, so a long answer is
 * still saved. The day is left out, so the server takes today in the reader's time zone. Null for a turn that isn't
 * an answer with text.
 */
export function journalEntryFor(book: string, turns: readonly ThreadTurn[], index: number): JournalEntryCreate | null {
  const turn = turns[index]
  const text = turn?.role === 'assistant' ? plainAnswer(turn.text).trim() : ''
  if (!text) return null
  const before = turns[index - 1]
  const question = before?.role === 'user' ? questionOf(before.text).replace(/\s+/gu, ' ').trim() : ''
  return {
    book,
    text: cutAtWord(text, ENTRY_MAX),
    source: 'ask',
    ...(question ? { question: cutAtWord(question, QUESTION_MAX) } : {}),
  }
}

/** Why an answer wasn't saved, as the toast says it. */
export function savedProblemText(problem: JournalProblem): MessageDescriptor {
  if (problem === 'quota-book') return msg`This book’s journal is full.`
  if (problem === 'quota-user') return msg`Your journal is full.`
  return msg`Couldn’t save to your journal.`
}
