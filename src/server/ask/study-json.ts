import '@tanstack/react-start/server-only'
import { randomInt } from 'node:crypto'
import { isObject } from '~/shared/lib/json-shape'
import type { BookText } from './book-text.ts'
import { CITED_TEXT_MAX, cut, type StudyScope } from './context.ts'
import {
  cardsOf,
  quizOf,
  type Rng,
  type StudyCitation,
  type StudyKind,
  type StudyRead,
  studyCard,
  studyQuestion,
} from './study-format.ts'

const TEXT = { type: 'string' } as const

/**
 * The JSON schemas GPT and readers' endpoints answer a quiz or flashcards in. Each item carries `quote`: a short exact
 * quote from the page it is drawn from, which links it to that page, as Claude's citations do. Strict mode wants
 * every property required and no others; it can't cap a string's length, so readStudyJson does.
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
/** Runs are looked for in a quote's first words only, so a long one can't cost much. */
const MAX_RUN_WORDS = 80

/** Text as it is compared: one space for any run of whitespace, straight quotation marks, lower case. */
const fold = (text: string) =>
  text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Where a model's quote is in the study's scope: the pages from the first of `scope.fromChapter` to the reader's, the
 * nearest first, whitespace, case and quotation marks folded. When the whole quote isn't there, its longest run of
 * eight or more words that is. Null when neither is found.
 */
export function locateQuote(text: BookText, scope: StudyScope, pageIndex: number, quote: string): StudyCitation | null {
  const words = quote.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length) return null
  const from = text.chapters[scope.fromChapter]?.firstPage ?? 0
  const pages: { index: number; folded: string }[] = []
  for (let index = pageIndex; index >= from; index--)
    pages.push({ index, folded: fold(text.pages[index]?.blocks.join(' ') ?? '') })
  const cited = (found: string) => {
    const page = pages.find((p) => p.folded.includes(fold(found)))
    const at = page && text.pages[page.index]
    return at && page
      ? { pageHref: at.href, label: at.label, citedText: cut(found, CITED_TEXT_MAX), pageIndex: page.index }
      : null
  }
  const whole = cited(words.join(' '))
  if (whole) return whole
  const runs = words.slice(0, MAX_RUN_WORDS)
  for (let length = runs.length - 1; length >= MIN_RUN_WORDS; length--)
    for (let start = 0; start + length <= runs.length; start++) {
      const found = cited(runs.slice(start, start + length).join(' '))
      if (found) return found
    }
  return null
}

const isText = (value: unknown): value is string => typeof value === 'string'

/**
 * A quiz or flashcards from a model's JSON answer, with the limits readStudy applies to the text format: the counts,
 * the character caps, four different choices, and the shuffle. Each item links to the page its quote is on; one
 * whose quote isn't found has no citation, and its source falls back to the reader's page. Null for too few items or
 * a value of another shape.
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
  const citationsOf = (quote: string) => {
    const found = locateQuote(text, scope, pageIndex, quote)
    return found ? [found] : []
  }
  if (kind === 'quiz') {
    if (!Array.isArray(value.questions)) return null
    return quizOf(
      value.questions.map((item: unknown) => {
        if (!isObject(item) || !isText(item.question) || !isText(item.why) || !isText(item.quote)) return null
        if (!Array.isArray(item.choices) || !item.choices.every(isText) || typeof item.answer !== 'number') return null
        const fields = { question: item.question, choices: item.choices, answer: item.answer, why: item.why }
        return studyQuestion(fields, citationsOf(item.quote), rng)
      }),
    )
  }
  if (!Array.isArray(value.cards)) return null
  return cardsOf(
    value.cards.map((item: unknown) => {
      if (!isObject(item) || !isText(item.front) || !isText(item.back) || !isText(item.quote)) return null
      return studyCard({ front: item.front, back: item.back }, citationsOf(item.quote))
    }),
  )
}
