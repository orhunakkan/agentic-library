import { describe, expect, it } from 'vitest'
import {
  fitThread,
  parseThreadValue,
  questionOf,
  questionWithQuote,
  THREAD_BYTES_MAX,
  THREAD_TURNS_MAX,
  type Thread,
  threadTitle,
} from '~/shared/ask/thread'

const turn = (i: number, role: 'user' | 'assistant' = i % 2 ? 'assistant' : 'user') => ({
  role,
  text: `turn ${i}`,
  citations: [],
  at: 1_000 + i,
})

describe('parseThreadValue', () => {
  it('reads a thread back as it was', () => {
    const thread: Thread = {
      v: 1,
      wholeBook: true,
      turns: [
        turn(0),
        {
          ...turn(1),
          citations: [{ pageHref: '/read/b/functions/3', label: 'Ch. 4 · p. 3', citedText: 'x' }],
          stopped: true,
        },
      ],
    }
    expect(parseThreadValue(JSON.parse(JSON.stringify(thread)))).toEqual(thread)
  })

  it('answers null for anything that is not a thread, rather than an empty one', () => {
    for (const value of [null, undefined, 'thread', 5, [], { v: 2, turns: [turn(0)] }, { v: 1 }, { v: 1, turns: {} }]) {
      expect(parseThreadValue(value), JSON.stringify(value)).toBeNull()
    }
  })

  it('keeps at most THREAD_TURNS_MAX turns, dropping the oldest', () => {
    const turns = Array.from({ length: THREAD_TURNS_MAX + 5 }, (_, i) => turn(i))
    const parsed = parseThreadValue({ v: 1, wholeBook: false, turns })
    expect(THREAD_TURNS_MAX).toBe(100)
    expect(parsed?.turns).toHaveLength(THREAD_TURNS_MAX)
    expect(parsed?.turns[0]?.text).toBe('turn 5')
  })

  it('reads a non-boolean whole-book switch as off and drops malformed turns, keeping the good ones', () => {
    const mixed = parseThreadValue({
      v: 1,
      wholeBook: 'yes',
      turns: [
        turn(0),
        { role: 'system', text: 'x', at: 1 },
        { role: 'user', text: 5, at: 1 },
        { ...turn(1), citations: [{ pageHref: 'https://evil.example/', label: 'x', citedText: 'x' }] },
      ],
    })
    expect(mixed).toEqual({ v: 1, wholeBook: false, turns: [turn(0), turn(1)] })
  })

  it('keeps a link to a place in an audiobook, and drops any other link outside the reader', () => {
    const page = '/account/books/3f2b8c1e-5f0a-4b6e-9c7d-1a2b3c4d5e6f'
    const cited = (pageHref: string) => ({ pageHref, label: 'Ch. 3 · 4:00', citedText: 'x' })
    const good = [cited('/read/b/one'), cited(`${page}?listen=3&at=240`)]
    const bad = [page, `${page}?status=saved`, `${page}?listen=3&at=240#x`, '/account/books/x?listen=3&at=240']
    const parsed = parseThreadValue({
      v: 1,
      wholeBook: false,
      turns: [{ ...turn(1), citations: [...good, ...bad.map(cited)] }],
    })
    expect(parsed?.turns[0]?.citations).toEqual(good)
  })

  it('reads tutor mode when true, and as off otherwise', () => {
    expect(parseThreadValue({ v: 1, wholeBook: false, tutor: true, turns: [turn(0)] })).toEqual({
      v: 1,
      wholeBook: false,
      tutor: true,
      turns: [turn(0)],
    })
    for (const tutor of [false, 'yes', 1, null]) {
      expect(parseThreadValue({ v: 1, wholeBook: false, tutor, turns: [] }), String(tutor)).toEqual({
        v: 1,
        wholeBook: false,
        turns: [],
      })
    }
  })
})

describe('a quiz or flashcards turn', () => {
  const source = { position: { chapter: 'chapter-3', page: 2 }, label: 'Ch. 3 · p. 2' }
  const citation = { pageHref: '/read/b/chapter-3/2', label: 'Ch. 3 · p. 2', citedText: 'x' }
  const question = {
    question: 'Q?',
    choices: ['a', 'b', 'c', 'd'],
    answer: 2,
    why: 'Because.',
    citations: [citation],
    source,
    picked: 1,
  }
  const quizTurn = { role: 'assistant', text: 'Quiz on this chapter so far: …', citations: [], at: 5 }
  const stored = (study: unknown, extra: object[] = []) => ({
    v: 1,
    wholeBook: false,
    turns: [...extra, { ...quizTurn, study }],
  })

  it('round-trips with the picks', () => {
    const study = { kind: 'quiz', span: 'two', questions: [question, { ...question, picked: null }] }
    expect(parseThreadValue(stored(study))?.turns[0]?.study).toEqual(study)
    const cards = { kind: 'cards', span: 'chapter', cards: [{ front: 'f', back: 'b', citations: [citation], source }] }
    expect(parseThreadValue(stored(cards))?.turns[0]?.study).toEqual(cards)
    const printed = {
      ...cards,
      cards: [{ ...cards.cards[0], source: { position: { printedPage: 4 }, label: 'p. 4' } }],
    }
    expect(parseThreadValue(stored(printed))?.turns[0]?.study).toBeDefined()
  })

  const unanswered = { given: null, right: null, markedBy: null, feedback: null }
  const { choices: _choices, answer: _answer, picked: _picked, ...shared } = question
  const blank = { ...shared, kind: 'blank', question: 'She lives at ____.', accepted: ['Hartfield'], ...unanswered }
  const short = { ...shared, kind: 'short', expected: 'To improve her.', points: ['Improve her'], ...unanswered }

  it('round-trips written questions: unanswered, answered but not marked, and marked', () => {
    const marked = { given: 'Hartfeild', right: true, markedBy: 'match', feedback: null }
    const read = { given: 'To help', right: false, markedBy: 'model', feedback: 'Say how.' }
    const questions = [
      question,
      blank,
      { ...blank, ...marked },
      short,
      { ...short, given: 'To help' },
      { ...short, ...read },
      { ...short, ...read, right: true, markedBy: 'reader' },
      { ...short, given: '', right: false, markedBy: 'reader' },
    ]
    const study = { kind: 'quiz', span: 'chapter', questions }
    expect(parseThreadValue(stored(study))?.turns[0]?.study).toEqual(study)
  })

  it('drops a quiz with an unknown kind of question, or a written one that doesn’t check out', () => {
    const bad = [
      { ...question, kind: 'choice' },
      { ...blank, kind: 'essay' },
      { ...blank, question: 'No gap.' },
      { ...blank, question: '____ and ____.' },
      { ...blank, accepted: [] },
      { ...blank, accepted: 'Hartfield' },
      { ...blank, accepted: ['a', 'b', 'c', 'd', 'e'] },
      { ...short, points: [] },
      { ...short, points: ['a', 2] },
      { ...short, expected: 5 },
      { ...short, given: 5 },
      { ...short, given: 'x', right: true },
      { ...short, given: 'x', markedBy: 'model' },
      { ...short, given: null, right: true, markedBy: 'model' },
      { ...short, given: 'x', right: true, markedBy: 'teacher' },
      { ...short, given: 'x', right: true, markedBy: 'model', feedback: 5 },
    ]
    for (const written of bad) {
      const study = { kind: 'quiz', span: 'chapter', questions: [question, written] }
      expect(parseThreadValue(stored(study))?.turns, JSON.stringify(written)).toEqual([])
    }
  })

  it('drops a turn whose study is malformed, and keeps the rest', () => {
    const before = { role: 'user', text: 'Quiz me.', citations: [], at: 4 }
    const bad = [
      { kind: 'quiz', span: 'chapter', questions: [{ ...question, choices: ['a', 'b', 'c'] }] },
      { kind: 'quiz', span: 'chapter', questions: [{ ...question, answer: 4 }] },
      { kind: 'quiz', span: 'chapter', questions: [{ ...question, picked: 7 }] },
      {
        kind: 'quiz',
        span: 'chapter',
        questions: [{ ...question, citations: [{ ...citation, pageHref: 'https://evil.example' }] }],
      },
      { kind: 'quiz', span: 'chapter', questions: [{ ...question, source: { label: 'x' } }] },
      { kind: 'quiz', span: 'everything', questions: [question] },
      { kind: 'quiz', span: 'chapter', questions: [] },
      { kind: 'cards', span: 'chapter', cards: [{ front: 1, back: 'b', citations: [], source }] },
      { kind: 'essay', span: 'chapter' },
      'quiz',
    ]
    for (const study of bad) {
      expect(parseThreadValue(stored(study, [before]))?.turns, JSON.stringify(study)).toEqual([before])
    }
  })

  it('keeps where a quiz was asked, its result’s id, whether it is saved and the quiz it followed', () => {
    const study = {
      kind: 'quiz',
      span: 'chapter',
      questions: [question],
      upTo: { chapter: 'chapter-3', page: 2 },
      resultId: '00000000-0000-4000-8000-000000000001',
      saved: true,
      followUpOf: '00000000-0000-4000-8000-000000000002',
    }
    expect(parseThreadValue(stored(study))?.turns[0]?.study).toEqual(study)
    const paged = { kind: 'quiz', span: 'two', questions: [question], upTo: { printedPage: 12 } }
    expect(parseThreadValue(stored(paged))?.turns[0]?.study).toEqual(paged)
  })

  it('reads a quiz from before results were kept, and drops a malformed new field but keeps the quiz', () => {
    const plain = { kind: 'quiz', span: 'chapter', questions: [question] }
    expect(parseThreadValue(stored(plain))?.turns[0]?.study).toEqual(plain)
    const malformed = {
      ...plain,
      upTo: { chapter: 'chapter-3' },
      resultId: 'quiz-1',
      saved: 'yes',
      followUpOf: 7,
    }
    expect(parseThreadValue(stored(malformed))?.turns[0]?.study).toEqual(plain)
  })

  it('leaves older threads without a study as they were', () => {
    const parsed = parseThreadValue({ v: 1, wholeBook: true, turns: [quizTurn] })
    expect(parsed?.turns[0]).toEqual(quizTurn)
    expect(parsed?.turns[0]).not.toHaveProperty('study')
  })
})

describe('questionOf', () => {
  it('takes the question back out of a turn with a quoted passage before it', () => {
    expect(questionOf(questionWithQuote('What does this mean?', 'It was the best of times'))).toBe(
      'What does this mean?',
    )
    expect(questionOf(questionWithQuote('Why?', null))).toBe('Why?')
  })

  it('keeps a passage that itself holds a closing quote and a blank line', () => {
    expect(questionOf(questionWithQuote('And this?', 'He said “stop”\n\nthen left'))).toBe('And this?')
  })
})

describe('threadTitle', () => {
  const thread = (...texts: string[]): Thread => ({
    v: 1,
    wholeBook: false,
    turns: texts.map((text, i) => ({ ...turn(i), text })),
  })

  it('is the first question, without its quoted passage', () => {
    expect(threadTitle(thread(questionWithQuote('Who is Darcy?', 'a long passage'), 'An answer', 'Next?'))).toBe(
      'Who is Darcy?',
    )
  })

  it('folds runs of white space', () => {
    expect(threadTitle(thread('  Who\n is   Darcy? '))).toBe('Who is Darcy?')
  })

  it('cuts a long question at a word, to 120 characters with an ellipsis', () => {
    const long = `${'word '.repeat(40)}end`
    const title = threadTitle(thread(long))
    expect([...title].length).toBeLessThanOrEqual(120)
    expect(title.endsWith('word…')).toBe(true)
  })

  it('cuts a question with no spaces at 120 characters, counting characters not UTF-16 units', () => {
    const title = threadTitle(thread('😀'.repeat(200)))
    expect([...title]).toHaveLength(120)
    expect(title.endsWith('…')).toBe(true)
  })

  it('skips answers to find the first question, and falls back when there is none', () => {
    expect(threadTitle({ v: 1, wholeBook: false, turns: [turn(1), turn(2)] })).toBe('turn 2')
    expect(threadTitle({ v: 1, wholeBook: false, turns: [turn(1)] })).toBe('Conversation')
  })
})

describe('fitThread', () => {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

  it('leaves a thread that fits as it is', () => {
    const thread: Thread = { v: 1, wholeBook: true, turns: [turn(0), turn(1)] as Thread['turns'] }
    expect(fitThread(thread)).toBe(thread)
  })

  it('keeps the last THREAD_TURNS_MAX turns', () => {
    const turns = Array.from({ length: THREAD_TURNS_MAX + 2 }, (_, i) => turn(i)) as Thread['turns']
    const fitted = fitThread({ v: 1, wholeBook: false, turns })
    expect(fitted.turns).toHaveLength(THREAD_TURNS_MAX)
    expect(fitted.turns[0]?.text).toBe('turn 2')
  })

  it('drops the oldest turns until the thread fits in THREAD_BYTES_MAX, counting UTF-8 bytes', () => {
    expect(THREAD_BYTES_MAX).toBeLessThan(512 * 1024)
    const long = (i: number) => ({ ...turn(i), text: `${i} ${'é'.repeat(40_000)}` })
    const turns = Array.from({ length: 10 }, (_, i) => long(i)) as Thread['turns']
    const fitted = fitThread({ v: 1, wholeBook: false, turns })
    expect(bytes(fitted)).toBeLessThanOrEqual(THREAD_BYTES_MAX)
    expect(fitted.turns.length).toBeLessThan(10)
    expect(fitted.turns.at(-1)?.text.startsWith('9 ')).toBe(true)
    expect(bytes({ ...fitted, turns: [turns[9 - fitted.turns.length], ...fitted.turns] })).toBeGreaterThan(
      THREAD_BYTES_MAX,
    )
  })
})
