import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bookText } from '~/server/ask/book-text'
import { CITED_TEXT_MAX, pageIndexAt, studyScope } from '~/server/ask/context'
import { CARDS_MAX, QUIZ_COUNT } from '~/server/ask/study-format'
import { parseStudyAnswer, readStudyJson, STUDY_SCHEMAS } from '~/server/ask/study-json'
import { citationMarker } from '~/shared/ask/events'
import type { ChapterBook } from '~/shared/content/schema'

const pride = bookText(
  JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook,
)
/** Chapter 3, page 2: the scope is chapter 3 from its first page, index 4, to this one, index 5. */
const pageIndex = pageIndexAt(pride, { chapter: 'chapter-3', page: 2 }) as number
const scope = studyScope(pride, pageIndex)
/** Always picks the first place left, so the four choices come out in the order 1, 2, 3, 0. */
const first = () => 0

const ON_PAGE_1 = 'with barefaced questions, ingenious suppositions, and distant surmises'
const ON_PAGE_2 = 'he was lively and unreserved, danced every dance'
const IN_CHAPTER_2 = 'Mr. Bennet was among the earliest of those who waited on Mr. Bingley'

const question = (over: Record<string, unknown> = {}) => ({
  question: 'How does Mr. Bingley behave at the assembly?',
  choices: ['He is lively and dances every dance', 'He sits apart', 'He leaves early', 'He quarrels'],
  answer: 0,
  why: 'He danced every dance and was angry the ball closed early.',
  quote: ON_PAGE_2,
  ...over,
})
const card = (over: Record<string, unknown> = {}) => ({
  front: 'How does Mrs. Bennet question her husband about Bingley?',
  back: 'With barefaced questions, ingenious suppositions and distant surmises.',
  quote: ON_PAGE_1,
  ...over,
})
const quiz = (...questions: unknown[]) => ({ questions })
const cards = (...items: unknown[]) => ({ cards: items })
const fiveQuestions = (over: Record<string, unknown> = {}) =>
  quiz(...Array.from({ length: QUIZ_COUNT }, (_, i) => question({ question: `Question ${i + 1}?`, ...over })))
const fourCards = (over: Record<string, unknown> = {}) =>
  cards(...Array.from({ length: 4 }, (_, i) => card({ front: `Term ${i + 1}`, ...over })))

const read = (value: unknown, kind: 'quiz' | 'cards' | 'mixed' = 'quiz') =>
  readStudyJson(value, kind, pride, scope, pageIndex, first)

describe('STUDY_SCHEMAS', () => {
  it('asks for four choices, an answer from 0 to 3, and a quote, with every field required and no other', () => {
    const items = STUDY_SCHEMAS.quiz.schema.properties.questions.items
    expect(items.required).toEqual(['question', 'choices', 'answer', 'why', 'quote'])
    expect(items.additionalProperties).toBe(false)
    expect(items.properties.choices).toEqual({ type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 })
    expect(items.properties.answer).toEqual({ type: 'integer', minimum: 0, maximum: 3 })
    expect(STUDY_SCHEMAS.quiz.schema.required).toEqual(['questions'])
    expect(STUDY_SCHEMAS.quiz.schema.additionalProperties).toBe(false)
    expect(STUDY_SCHEMAS.cards.schema.properties.cards.items.required).toEqual(['front', 'back', 'quote'])
    expect(STUDY_SCHEMAS.cards.schema.properties.cards.items.additionalProperties).toBe(false)
    expect(STUDY_SCHEMAS.quiz.name).toBe('quiz')
    expect(STUDY_SCHEMAS.cards.name).toBe('flashcards')
  })
})

describe('readStudyJson', () => {
  it('reads a quiz, shuffling the choices and following the answer, and links each question to its quote’s page', () => {
    const out = read(fiveQuestions())
    if (!out || !('questions' in out)) throw new Error('no quiz')
    expect(out.questions).toHaveLength(5)
    const [one] = out.questions
    if (!one || one.kind) throw new Error('not multiple choice')
    expect(one.question).toBe('Question 1?')
    expect(one.choices).toEqual([
      'He sits apart',
      'He leaves early',
      'He quarrels',
      'He is lively and dances every dance',
    ])
    expect(one.answer).toBe(3)
    expect(one.citations).toEqual([
      { pageHref: pride.pages[5]?.href, label: 'Ch. 3 · p. 2', citedText: ON_PAGE_2, pageIndex: 5 },
    ])
    expect(one.why).toBe(`He danced every dance and was angry the ball closed early.${citationMarker(0)}`)
  })

  it('reads flashcards, linking each to its page', () => {
    const out = read(fourCards(), 'cards')
    if (!out || !('cards' in out)) throw new Error('no cards')
    expect(out.cards).toHaveLength(4)
    expect(out.cards[0]).toEqual({
      front: 'Term 1',
      back: `With barefaced questions, ingenious suppositions and distant surmises.${citationMarker(0)}`,
      citations: [{ pageHref: pride.pages[4]?.href, label: 'Ch. 3 · p. 1', citedText: ON_PAGE_1, pageIndex: 4 }],
    })
  })

  it('finds a quote with its case and spacing changed, and curly or straight quotation marks', () => {
    const out = read(fiveQuestions({ quote: '  HE WAS lively   and\nunreserved, DANCED every dance ' }))
    expect(out && 'questions' in out && out.questions[0]?.citations[0]?.pageIndex).toBe(5)
    const quoted = read(
      fourCards({ quote: '"If I can but see one of my daughters happily settled at Netherfield," said Mrs. Bennet' }),
      'cards',
    )
    expect(quoted && 'cards' in quoted && quoted.cards[0]?.citations[0]?.pageIndex).toBe(4)
  })

  it('falls back to the quote’s longest run of eight or more words that the pages hold', () => {
    const run = 'questions, ingenious suppositions, and distant surmises; but he eluded'
    const out = read(fourCards({ quote: `Mrs. Bennet asked ${run} every one of them, the narrator says` }), 'cards')
    if (!out || !('cards' in out)) throw new Error('no cards')
    expect(out.cards[0]?.citations).toEqual([
      { pageHref: pride.pages[4]?.href, label: 'Ch. 3 · p. 1', citedText: run, pageIndex: 4 },
    ])
  })

  it('gives no citation for a quote it can’t find, or a run shorter than eight words, or one outside the scope', () => {
    for (const quote of [
      'Nothing like this is in the book at all.',
      'Mrs. Bennet asked with barefaced questions, ingenious suppositions about it all',
      IN_CHAPTER_2,
      '',
    ]) {
      const out = read(fourCards({ quote }), 'cards')
      if (!out || !('cards' in out)) throw new Error('no cards')
      expect(out.cards[0]?.citations, quote).toEqual([])
      expect(out.cards[0]?.back, quote).toBe('With barefaced questions, ingenious suppositions and distant surmises.')
    }
  })

  it('finds a long quote by its first 300 characters, and cites no more than those', () => {
    const longest = [4, 5]
      .flatMap((i) => pride.pages[i]?.blocks ?? [])
      .reduce((a, b) => (b.length > a.length ? b : a), '')
    expect(longest.length).toBeGreaterThan(CITED_TEXT_MAX)
    const out = read(fourCards({ quote: longest }), 'cards')
    const cited = out && 'cards' in out ? out.cards[0]?.citations[0]?.citedText : undefined
    expect(cited && longest.startsWith(cited)).toBe(true)
    expect(cited?.length).toBeGreaterThan(200)
    expect(cited?.length).toBeLessThanOrEqual(300)
  })

  it('drops a question over a limit, or without four different choices or an answer from 0 to 3', () => {
    const bad = [
      question({ question: 'q'.repeat(301) }),
      question({ why: 'w'.repeat(601) }),
      question({ choices: ['a', 'b', 'c'] }),
      question({ choices: ['a', 'b', 'c', 'A'] }),
      question({ choices: ['a', 'b', 'c', 'x'.repeat(201)] }),
      question({ choices: ['a', 'b', 'c', 4] }),
      question({ answer: 4 }),
      question({ answer: 1.5 }),
      question({ answer: '0' }),
      question({ question: '' }),
      question({ why: 7 }),
      question({ quote: null }),
      'not an object',
      null,
    ]
    for (const item of bad) {
      const out = read(quiz(question(), question(), question(), item))
      expect(out && 'questions' in out ? out.questions.length : 0, JSON.stringify(item)).toBe(3)
    }
  })

  it('drops a card over a limit, or with a field missing', () => {
    for (const item of [
      card({ front: 'f'.repeat(201) }),
      card({ back: 'b'.repeat(501) }),
      card({ back: '' }),
      card({ front: 1 }),
    ]) {
      const out = read(cards(card(), card(), card(), card(), item), 'cards')
      expect(out && 'cards' in out ? out.cards.length : 0, JSON.stringify(item)).toBe(4)
    }
  })

  it('keeps the first five questions and ten cards', () => {
    const many = read(quiz(...Array.from({ length: 7 }, (_, i) => question({ question: `Q${i}?` }))))
    expect(many && 'questions' in many && many.questions.map((q) => q.question)).toEqual([
      'Q0?',
      'Q1?',
      'Q2?',
      'Q3?',
      'Q4?',
    ])
    const deck = read(cards(...Array.from({ length: 12 }, () => card())), 'cards')
    expect(deck && 'cards' in deck && deck.cards.length).toBe(CARDS_MAX)
  })

  it('reads only as far into a long answer as the items it keeps, so a flood of items costs nothing more', () => {
    const invalid = Array.from({ length: 50 }, () => question({ question: '' }))
    expect(read(quiz(...invalid, ...Array.from({ length: 5 }, () => question())))).toBeNull()
    const flood = quiz(
      ...Array.from({ length: 10_000 }, (_, i) => question({ question: `Q${i}?`, quote: `nowhere ${i}` })),
    )
    const started = performance.now()
    const out = read(flood)
    expect(out && 'questions' in out && out.questions).toHaveLength(QUIZ_COUNT)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('looks for a quote in its first 300 characters only', () => {
    const padding = Array.from({ length: 60 }, () => 'lorem').join(' ')
    expect(padding.length).toBeGreaterThan(300)
    const out = read(fourCards({ quote: `${padding} ${ON_PAGE_1}` }), 'cards')
    expect(out && 'cards' in out && out.cards[0]?.citations).toEqual([])
  })

  it('finds the longest run of a quote with few searches, however long the quote', () => {
    const run = 'questions, ingenious suppositions, and distant surmises; but he eluded'
    const noise = Array.from({ length: 12 }, (_, i) => `noise${i}`).join(' ')
    const out = read(fourCards({ quote: `${noise} ${run} ${noise}` }), 'cards')
    expect(out && 'cards' in out && out.cards[0]?.citations[0]?.citedText).toBe(run)
  })

  it('answers null for too few items, or anything but the shape asked for', () => {
    expect(read(quiz(question(), question()))).toBeNull()
    expect(read(cards(card(), card(), card()), 'cards')).toBeNull()
    for (const value of [null, 'text', [], { questions: 'none' }, { cards: [] }, fourCards()])
      expect(read(value), JSON.stringify(value)).toBeNull()
    expect(read(fiveQuestions(), 'cards')).toBeNull()
  })
})

describe('readStudyJson, a mixed quiz', () => {
  const nothing = { choices: [], answer: 0, answers: [], points: [] }
  const choice = (over: Record<string, unknown> = {}) => ({ ...nothing, ...question(), kind: 'choice', ...over })
  const blank = (over: Record<string, unknown> = {}) => ({
    ...nothing,
    kind: 'blank',
    question: 'Mr. Bingley danced every ______.',
    answers: ['dance', 'set'],
    why: 'He danced every dance.',
    quote: ON_PAGE_2,
    ...over,
  })
  const short = (over: Record<string, unknown> = {}) => ({
    ...nothing,
    kind: 'short',
    question: 'Why is Mr. Bingley liked?',
    answers: ['He is lively and unreserved.'],
    points: ['He is lively', 'He is open'],
    why: 'The room takes to him.',
    quote: 'not in the book',
    ...over,
  })

  it('asks for flat items with every field, and no least number of choices', () => {
    const { name, schema } = STUDY_SCHEMAS.mixed
    expect(name).toBe('mixed_quiz')
    const items = schema.properties.questions.items
    expect(items.required).toEqual(['kind', 'question', 'choices', 'answer', 'answers', 'points', 'why', 'quote'])
    expect(Object.keys(items.properties)).toEqual([...items.required])
    expect(items.additionalProperties).toBe(false)
    expect(items.properties.kind).toEqual({ type: 'string', enum: ['choice', 'blank', 'short'] })
    expect(items.properties.choices).not.toHaveProperty('minItems')
  })

  it('reads each type, linking it to its quote’s page', () => {
    const out = read(quiz(choice(), blank(), short()), 'mixed')
    if (!out || !('questions' in out)) throw new Error('no quiz')
    expect(out.questions.map((q) => q.kind)).toEqual([undefined, 'blank', 'short'])
    expect(out.questions[0]).not.toHaveProperty('kind')
    expect(out.questions[1]).toEqual({
      kind: 'blank',
      question: 'Mr. Bingley danced every ____.',
      accepted: ['dance', 'set'],
      why: `He danced every dance.${citationMarker(0)}`,
      citations: [expect.objectContaining({ pageIndex: 5 })],
    })
    expect(out.questions[2]).toEqual({
      kind: 'short',
      question: 'Why is Mr. Bingley liked?',
      expected: 'He is lively and unreserved.',
      points: ['He is lively', 'He is open'],
      why: 'The room takes to him.',
      citations: [],
    })
  })

  it('drops a question of an unknown kind or one breaking its type’s rules, and needs three', () => {
    const bad = [
      choice({ kind: 'essay' }),
      choice({ kind: undefined }),
      choice({ choices: ['a', 'b'] }),
      blank({ question: 'No gap here.' }),
      blank({ question: '___ danced every ___.' }),
      blank({ answers: [] }),
      blank({ answers: [1] }),
      short({ answers: [] }),
      short({ points: [] }),
      short({ points: 'lively' }),
    ]
    for (const item of bad) {
      const out = read(quiz(choice(), blank(), short(), item), 'mixed')
      expect(out && 'questions' in out && out.questions, JSON.stringify(item)).toHaveLength(3)
      expect(read(quiz(choice(), blank(), item), 'mixed'), JSON.stringify(item)).toBeNull()
    }
  })
})

describe('parseStudyAnswer', () => {
  const value = { cards: [{ front: 'F', back: 'B', quote: 'Q' }] }
  const json = JSON.stringify(value)

  it('reads a JSON answer, or one in a fenced code block', () => {
    expect(parseStudyAnswer(json)).toEqual(value)
    expect(parseStudyAnswer(`\n\`\`\`json\n${json}\n\`\`\`\n`)).toEqual(value)
  })

  it('reads the object after a reasoning model’s thinking, or among other words', () => {
    expect(parseStudyAnswer(`<think>\nThe {page} says… so { not this }\n</think>\n${json}`)).toEqual(value)
    expect(parseStudyAnswer(`Here are your cards:\n${json}\nGood luck!`)).toEqual(value)
  })

  it('answers null for anything that isn’t a JSON object', () => {
    for (const text of ['', 'no json here', '{"cards": [', '<think>{}</think>', '[1, 2]'])
      expect(parseStudyAnswer(text), text).toBeNull()
  })
})
