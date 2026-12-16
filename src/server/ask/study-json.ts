import '@tanstack/react-start/server-only'
import { randomInt } from 'node:crypto'
import { isObject, isString } from '~/shared/lib/json-shape'
import type { BookText } from './book-text.ts'
import { CITED_TEXT_MAX, cut, type StudyScope } from './context.ts'
import {
  CARDS_MAX,
  cardsOf,
  isCard,
  isQuestion,
  type MixedFields,
  mixedQuestion,
  QUIZ_COUNT,
  type QuestionFields,
  quizOf,
  type Rng,
  type StudyCitation,
  type StudyKind,
  type StudyRead,
  studyCard,
  studyQuestion,
} from './study-format.ts'

const TEXT = { type: 'string' } as const
const TEXTS = { type: 'array', items: TEXT } as const

/**
 * The JSON schemas GPT and readers' endpoints answer a quiz or flashcards in. Each item carries `quote`: a short exact
 * quote from the page it is drawn from, which links it to that page, as Claude's citations do. Strict mode wants
 * every property required and no others; it can't cap a string's length, so readStudyJson does. A mixed quiz's items
 * are flat for the same reason: what doesn't apply to a question's type is an empty list, or 0 for `answer`.
 */
export const STUDY_SCHEMAS = {
  quiz: {
    name: 'quiz',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['questions'],
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['question', 'choices', 'answer', 'why', 'quote'],
            properties: {
              question: TEXT,
              choices: { type: 'array', items: TEXT, minItems: 4, maxItems: 4 },
              answer: { type: 'integer', minimum: 0, maximum: 3 },
              why: TEXT,
              quote: TEXT,
            },
          },
        },
      },
    },
  },
  mixed: {
    name: 'mixed_quiz',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['questions'],
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'question', 'choices', 'answer', 'answers', 'points', 'why', 'quote'],
            properties: {
              kind: { type: 'string', enum: ['choice', 'blank', 'short'] },
              question: TEXT,
              choices: TEXTS,
              answer: { type: 'integer', minimum: 0, maximum: 3 },
              answers: TEXTS,
              points: TEXTS,
              why: TEXT,
              quote: TEXT,
            },
          },
        },
      },
    },
  },
  cards: {
    name: 'flashcards',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['cards'],
      properties: {
        cards: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['front', 'back', 'quote'],
            properties: { front: TEXT, back: TEXT, quote: TEXT },
          },
        },
      },
    },
  },
} as const satisfies Record<StudyKind, { name: string; schema: Record<string, unknown> }>

/** The shortest run of a quote's words that still places it, when the whole quote isn't on a page. */
const MIN_RUN_WORDS = 8
/** A quote is looked for in its first 300 characters only: the schema asks for a sentence or less. */
const MAX_QUOTE_CHARS = 300

/** Text as it is compared: one space for any run of whitespace, straight quotation marks, lower case. */
const fold = (text: string) =>
  text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()

/** The pages a study's quotes are looked for in, each folded once: its scope's, the reader's page first. */
interface ScopePages {
  text: BookText
  pages: { index: number; folded: string }[]
}

function scopePages(text: BookText, scope: StudyScope, pageIndex: number): ScopePages {
  const from = text.chapters[scope.fromChapter]?.firstPage ?? 0
  const pages: ScopePages['pages'] = []
  for (let index = pageIndex; index >= from; index--)
    pages.push({ index, folded: fold(text.pages[index]?.blocks.join(' ') ?? '') })
  return { text, pages }
}

function cite({ text, pages }: ScopePages, words: readonly string[]): StudyCitation | null {
  const found = words.join(' ')
  const needle = fold(found)
  const page = pages.find((p) => p.folded.includes(needle))
  const at = page && text.pages[page.index]
  return at && page
    ? { pageHref: at.href, label: at.label, citedText: cut(found, CITED_TEXT_MAX), pageIndex: page.index }
    : null
}

/**
 * Where a quote is in the scope's pages, whitespace, case and quotation marks folded: the whole of its first 300
 * characters, or else its longest run of eight or more words that a page holds. Each eight-word run is tried once,
 * and a run that is found is grown a word at a time, so a quote costs a few dozen searches at most.
 */
function placeQuote(scope: ScopePages, quote: string): StudyCitation | null {
  const words = quote.slice(0, MAX_QUOTE_CHARS).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length) return null
  const whole = cite(scope, words)
  if (whole) return whole
  let best: { from: number; to: number; citation: StudyCitation } | null = null
  for (let from = 0; from + MIN_RUN_WORDS <= words.length; from++) {
    if (best && from < best.to) continue
    let to = from + MIN_RUN_WORDS
    let citation = cite(scope, words.slice(from, to))
    if (!citation) continue
    while (to < words.length) {
      const next = cite(scope, words.slice(from, to + 1))
      if (!next) break
      citation = next
      to++
    }
    if (!best || to - from > best.to - best.from) best = { from, to, citation }
  }
  return best?.citation ?? null
}

/** A quiz question's fields and quote as the model wrote them, or null when one is missing or of the wrong type. */
function questionOf(item: unknown): (QuestionFields & { quote: string }) | null {
  if (!isObject(item) || !isString(item.question) || !isString(item.why) || !isString(item.quote)) return null
  if (!Array.isArray(item.choices) || !item.choices.every(isString) || typeof item.answer !== 'number') return null
  return { question: item.question, choices: item.choices, answer: item.answer, why: item.why, quote: item.quote }
}

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)

/** A mixed quiz's question as the model wrote it, by its kind, or null as `questionOf` is. */
function mixedOf(item: unknown): { fields: MixedFields; quote: string } | null {
  if (!isObject(item) || !isString(item.question) || !isString(item.why) || !isString(item.quote)) return null
  const { kind, question, why, quote, answers, points } = item
  if (kind === 'choice') {
    const choice = questionOf(item)
    return choice && { fields: { kind, ...choice }, quote }
  }
  if (!isTexts(answers)) return null
  if (kind === 'blank') return { fields: { kind, question, accepted: answers, why }, quote }
  if (kind !== 'short' || !isTexts(points)) return null
  return { fields: { kind, question, expected: answers[0] ?? '', points, why }, quote }
}

function cardOf(item: unknown): { front: string; back: string; quote: string } | null {
  if (!isObject(item) || !isString(item.front) || !isString(item.back) || !isString(item.quote)) return null
  return { front: item.front, back: item.back, quote: item.quote }
}

/**
 * The first `max` items that are within the limits, read in order and no further, so a model that answers with
 * thousands costs no more than one that answers with a few.
 */
function firstValid<T>(
  items: readonly unknown[],
  read: (item: unknown) => T | null,
  valid: (item: T) => boolean,
  max: number,
) {
  const kept: T[] = []
  for (let i = 0; i < items.length && kept.length < max && i < max * 4; i++) {
    const item = read(items[i])
    if (item && valid(item)) kept.push(item)
  }
  return kept
}

/**
 * A quiz or flashcards from a model's JSON answer, with the limits readStudy applies to the text format: the counts,
 * the character caps, four different choices, and the shuffle. Each item links to the page its quote is on; one
 * whose quote isn't found has no citation, and its source falls back to the reader's page. Null for too few items or
 * a value of another shape. Only the first items are read, and only the kept ones' quotes are looked for.
 */
export function readStudyJson(
  value: unknown,
  kind: StudyKind,
  text: BookText,
  scope: StudyScope,
  pageIndex: number,
  rng: Rng = randomInt,
): StudyRead | null {
  if (!isObject(value)) return null
  const items = kind === 'cards' ? value.cards : value.questions
  if (!Array.isArray(items)) return null
  let pages: ScopePages | null = null
  const citationsOf = (quote: string) => {
    pages ??= scopePages(text, scope, pageIndex)
    const found = placeQuote(pages, quote)
    return found ? [found] : []
  }
  if (kind === 'mixed') {
    const valid = (item: { fields: MixedFields }) => mixedQuestion(item.fields, [], () => 0) !== null
    const kept = firstValid(items, mixedOf, valid, QUIZ_COUNT)
    return quizOf(kept.map(({ fields, quote }) => mixedQuestion(fields, citationsOf(quote), rng)))
  }
  if (kind === 'quiz')
    return quizOf(
      firstValid(items, questionOf, isQuestion, QUIZ_COUNT).map((q) => studyQuestion(q, citationsOf(q.quote), rng)),
    )
  return cardsOf(firstValid(items, cardOf, isCard, CARDS_MAX).map((c) => studyCard(c, citationsOf(c.quote))))
}

function objectOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/**
 * The JSON object a model answered a quiz or flashcards with: the whole answer, or inside a fenced code block, or,
 * after a reasoning model's <think> block or among other words, from its first { to its last }. Null when there is
 * none.
 */
export function parseStudyAnswer(text: string): Record<string, unknown> | null {
  const answer = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const whole = objectOf(answer.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
  if (whole) return whole
  const from = answer.indexOf('{')
  const to = answer.lastIndexOf('}')
  return from >= 0 && to > from ? objectOf(answer.slice(from, to + 1)) : null
}
