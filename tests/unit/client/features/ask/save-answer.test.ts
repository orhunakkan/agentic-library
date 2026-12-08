import { describe, expect, it } from 'vitest'
import { citationMarker } from '~/client/features/ask/answer-format'
import { journalEntryFor, savedProblemText } from '~/client/features/ask/save-answer'
import { questionWithQuote, type ThreadTurn } from '~/shared/ask/thread'
import { ENTRY_MAX, QUESTION_MAX } from '~/shared/book-journal/limits'

const user = (text: string, at = 1): ThreadTurn => ({ role: 'user', text, citations: [], at })
const answer = (text: string, at = 2): ThreadTurn => ({ role: 'assistant', text, citations: [], at })

describe('journalEntryFor', () => {
  it('saves the answer as plain text from Ask, with the question before it, without its quoted passage', () => {
    const turns = [
      user(questionWithQuote('What does this mean?', 'A long passage')),
      answer(`It means this.${citationMarker(0)}`),
    ]
    expect(journalEntryFor('the-prophet', turns, 1)).toEqual({
      book: 'the-prophet',
      text: 'It means this.',
      source: 'ask',
      question: 'What does this mean?',
    })
  })

  it('puts the question on one line, as the journal keeps it', () => {
    expect(journalEntryFor('b', [user('Who\n\nis   he?'), answer('Him.')], 1)?.question).toBe('Who is he?')
  })

  it('cuts a long answer and a long question to what the journal takes, so they are still saved', () => {
    const entry = journalEntryFor('b', [user('why '.repeat(400)), answer('word '.repeat(3_000))], 1)
    expect([...(entry?.text ?? '')].length).toBeLessThanOrEqual(ENTRY_MAX)
    expect(entry?.text.endsWith('…')).toBe(true)
    expect([...(entry?.question ?? '')].length).toBeLessThanOrEqual(QUESTION_MAX)
    expect(entry?.question?.endsWith('…')).toBe(true)
  })

  it('leaves the question out when there is none before the answer', () => {
    expect(journalEntryFor('b', [answer('Alone.')], 0)).toEqual({ book: 'b', text: 'Alone.', source: 'ask' })
  })

  it('answers null for a turn that is not an answer with text', () => {
    expect(journalEntryFor('b', [user('Q?'), answer('   ')], 1)).toBeNull()
    expect(journalEntryFor('b', [user('Q?'), answer('A.')], 0)).toBeNull()
    expect(journalEntryFor('b', [user('Q?')], 3)).toBeNull()
  })
})

describe('savedProblemText', () => {
  it('words a full journal by book or by account, and anything else as a failure to try again', () => {
    expect(savedProblemText('quota-book')).toBe('This book’s journal is full.')
    expect(savedProblemText('quota-user')).toBe('Your journal is full.')
    for (const problem of ['failed', 'not_found', 'invalid', 'signed_out'] as const) {
      expect(savedProblemText(problem)).toBe('Couldn’t save to your journal.')
    }
  })
})
