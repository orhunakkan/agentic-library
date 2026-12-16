import { describe, expect, it } from 'vitest'
import {
  EXPLAIN_HIGHLIGHTS,
  EXPLAIN_QUESTION,
  FLASHCARDS_QUESTION,
  JUST_SAID_QUESTION,
  listeningSuggestions,
  QUIZ_QUESTION,
  quickQuestions,
  RECAP_QUESTION,
  REMIND,
  type Suggestion,
  suggestions,
  summaryQuestion,
  TUTOR_QUESTION,
} from '~/client/features/ask/suggestions'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const at = { chapterIndex: 3, hasCode: true, highlights: 2, wholeBook: false }
const ids = (list: Suggestion[]) => list.map((s) => s.id)
const english = testI18n('en')
/** A suggestion as the panel shows it, with its label and hint in English. */
const shown = (s: Suggestion) => ({
  ...s,
  label: english._(s.label),
  ...(s.kind === 'ask' && s.hint ? { hint: english._(s.hint) } : {}),
})
const byId = (list: Suggestion[], id: Suggestion['id']) => {
  const found = list.find((s) => s.id === id)
  return found && shown(found)
}

describe('suggestions', () => {
  it('puts the tutor suggestion first only with tutor mode on, as a plain question with no action', () => {
    expect(ids(suggestions({ ...at, tutor: true }))).toEqual([
      'tutor',
      'summary',
      'recap',
      'quiz',
      'flashcards',
      'code',
      'remind',
      'highlights',
    ])
    expect(byId(suggestions({ ...at, tutor: true }).slice(0, 1), 'tutor')).toEqual({
      kind: 'ask',
      id: 'tutor',
      label: 'Tutor me on this chapter so far',
      question: TUTOR_QUESTION,
    })
    expect(TUTOR_QUESTION).toBe('Tutor me on this chapter so far. Start with a question for me.')
    expect(ids(suggestions(at))).not.toContain('tutor')
    expect(ids(suggestions({ ...at, tutor: false }))).not.toContain('tutor')
  })

  it('lists summary, recap, quiz, flashcards, code, remind and highlights, in that order', () => {
    expect(ids(suggestions(at))).toEqual(['summary', 'recap', 'quiz', 'flashcards', 'code', 'remind', 'highlights'])
  })

  it('labels and asks for the summary by the whole-book switch', () => {
    expect(byId(suggestions(at), 'summary')).toEqual({
      kind: 'ask',
      id: 'summary',
      label: 'Summarise this chapter so far',
      question: 'Summarise this chapter so far.',
      action: 'summary',
    })
    expect(byId(suggestions({ ...at, wholeBook: true }), 'summary')).toMatchObject({
      label: 'Summarise this chapter',
      question: 'Summarise this chapter.',
    })
    expect(summaryQuestion(false)).toBe('Summarise this chapter so far.')
    expect(summaryQuestion(true)).toBe('Summarise this chapter.')
  })

  it('offers the recap only from the second chapter on', () => {
    expect(byId(suggestions({ ...at, chapterIndex: 0 }), 'recap')).toBeUndefined()
    expect(byId(suggestions({ ...at, chapterIndex: 1 }), 'recap')).toEqual({
      kind: 'ask',
      id: 'recap',
      label: 'Recap the book so far',
      question: RECAP_QUESTION,
      action: 'recap',
    })
    expect(RECAP_QUESTION).toBe('Recap the book so far.')
  })

  it('offers the code example only with code, and the highlights only when there are some', () => {
    expect(byId(suggestions({ ...at, hasCode: false }), 'code')).toBeUndefined()
    expect(byId(suggestions(at), 'code')).toMatchObject({ question: 'Explain the last code example.' })
    expect(byId(suggestions({ ...at, highlights: 0 }), 'highlights')).toBeUndefined()
    expect(byId(suggestions(at), 'highlights')).toMatchObject({
      kind: 'ask',
      question: EXPLAIN_HIGHLIGHTS,
      highlights: true,
      hint: 'Sends your highlights and notes in this chapter with the question.',
    })
    expect(ids(suggestions({ chapterIndex: 0, hasCode: false, highlights: 0, wholeBook: false }))).toEqual([
      'summary',
      'quiz',
      'flashcards',
      'remind',
    ])
  })

  it('offers Quiz me and Make flashcards from the first chapter on, with their actions', () => {
    for (const chapterIndex of [0, 3]) {
      const list = suggestions({ ...at, chapterIndex })
      expect(byId(list, 'quiz')).toEqual({
        kind: 'ask',
        id: 'quiz',
        label: 'Quiz me on this chapter so far',
        question: 'Quiz me on this chapter so far.',
        action: 'quiz',
      })
      expect(byId(list, 'flashcards')).toEqual({
        kind: 'ask',
        id: 'flashcards',
        label: 'Make flashcards from this chapter so far',
        question: 'Make flashcards from this chapter so far.',
        action: 'flashcards',
      })
    }
    expect(QUIZ_QUESTION).toBe('Quiz me on this chapter so far.')
    expect(FLASHCARDS_QUESTION).toBe('Make flashcards from this chapter so far.')
  })

  it('starts the reminder for the reader to finish rather than asking it', () => {
    expect(byId(suggestions(at), 'remind')).toEqual({
      kind: 'start',
      id: 'remind',
      label: 'Remind me what the book has said about …',
      text: REMIND,
    })
  })

  it('labels have no full stop; the questions sent do', () => {
    for (const s of suggestions(at)) {
      expect(english._(s.label).endsWith('.')).toBe(false)
      if (s.kind === 'ask') expect(s.question.endsWith('.')).toBe(true)
    }
    expect(EXPLAIN_QUESTION).toBe('Explain this passage in plain words.')
  })
})

describe('quickQuestions', () => {
  it('gives Summarise chapter and Recap so far, asking what the full suggestions ask', () => {
    for (const wholeBook of [false, true]) {
      const quick = quickQuestions({ chapterIndex: 2, wholeBook })
      const full = suggestions({ ...at, chapterIndex: 2, wholeBook })
      expect(quick.map((s) => english._(s.label))).toEqual([
        'Summarise chapter',
        'Recap so far',
        'Quiz me',
        'Flashcards',
      ])
      for (const id of ['summary', 'recap', 'quiz', 'flashcards'] as const) {
        const { label: _q, ...quickRest } = byId(quick, id) ?? {}
        const { label: _f, ...fullRest } = byId(full, id) ?? {}
        expect(quickRest).toEqual(fullRest)
      }
    }
  })

  it('follows the same chapter rule for the recap', () => {
    expect(ids(quickQuestions({ chapterIndex: 0, wholeBook: false }))).toEqual(['summary', 'quiz', 'flashcards'])
    expect(ids(quickQuestions({ chapterIndex: 1, wholeBook: true }))).toEqual([
      'summary',
      'recap',
      'quiz',
      'flashcards',
    ])
  })
})

describe('the suggestions’ labels', () => {
  it('are translated, while the questions they send stay as they are', () => {
    const pseudo = testI18n('en-XA')
    const all = [...suggestions({ ...at, tutor: true }), ...quickQuestions({ chapterIndex: 2, wholeBook: true })]
    const labels = all.flatMap((s) => [s.label, ...(s.kind === 'ask' && s.hint ? [s.hint] : [])])
    expect(untranslatedWords(labels.map((label) => pseudo._(label)))).toEqual([])
    expect(byId(all, 'quiz')).toMatchObject({ question: QUIZ_QUESTION })
  })
})

describe('listeningSuggestions', () => {
  it('asks what was just said first, then a recap, the chapter so far and a reminder', () => {
    expect(listeningSuggestions().map(shown)).toEqual([
      { kind: 'ask', id: 'explain', label: 'What was just said?', question: JUST_SAID_QUESTION, action: 'explain' },
      { kind: 'ask', id: 'recap', label: 'Recap so far', question: RECAP_QUESTION, action: 'recap' },
      {
        kind: 'ask',
        id: 'summary',
        label: 'Summarise this chapter so far',
        question: summaryQuestion(false),
        action: 'summary',
      },
      { kind: 'start', id: 'remind', label: 'Remind me what the book has said about …', text: REMIND },
    ])
    expect(JUST_SAID_QUESTION).toBe('What was just said?')
  })

  it('is in the page’s language, while the questions sent stay as they are', () => {
    const pseudo = testI18n('en-XA')
    expect(untranslatedWords(listeningSuggestions().map((s) => pseudo._(s.label)))).toEqual([])
  })
})
