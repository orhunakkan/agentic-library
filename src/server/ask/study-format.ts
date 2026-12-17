import '@tanstack/react-start/server-only'
import { randomInt } from 'node:crypto'
import {
  ACCEPTED_MAX,
  BLANK_GAP,
  type BlankQuestion,
  type ChoiceQuestion,
  type CitationLink,
  citationMarker,
  cleanModelText,
  hasOneGap,
  POINTS_MAX,
  type ShortQuestion,
} from '~/shared/ask/events'
import { codePointCount } from '~/shared/lib/code-point-count'
import { storableText } from '~/shared/lib/storable-text'
import { ACCEPTED_CHARS, EXPECTED_CHARS, POINT_CHARS } from '~/shared/quizzes/contract'

export const QUIZ_COUNT = 5
export const QUIZ_MIN = 3
export const CARDS_COUNT = 8
export const CARDS_MIN = 4
export const CARDS_MAX = 10
export const QUESTION_CHARS = 300
export const CHOICE_CHARS = 200
export const WHY_CHARS = 600
export const FRONT_CHARS = 200
export const BACK_CHARS = 500

export type StudyCitation = CitationLink & { pageIndex: number }

/** Whether `citations` already cite the passage `citation` does: the same page and the same text. */
export const includesPassage = (citations: readonly CitationLink[], citation: CitationLink) =>
  citations.some((c) => c.pageHref === citation.pageHref && c.citedText === citation.citedText)

export interface StudyBlock {
  text: string
  citations: StudyCitation[]
}

/** What a study answer is read as: a multiple-choice quiz, one of three types of question, or flashcards. */
export type StudyKind = 'quiz' | 'mixed' | 'cards'

/** A question as it is read from an answer, before the page it came from is known. */
type Read<Q> = Omit<Q, 'citations' | 'source'> & { citations: StudyCitation[] }
type ReadChoice = Read<ChoiceQuestion>
export type ReadQuestion = ReadChoice | Read<BlankQuestion> | Read<ShortQuestion>

export interface ReadCard {
  front: string
  back: string
  citations: StudyCitation[]
}

export type StudyRead = { questions: ReadQuestion[] } | { cards: ReadCard[] }

export type Rng = (n: number) => number

type Field =
  | 'question'
  | 'answer'
  | 'why'
  | 'front'
  | 'back'
  | 'blank'
  | 'answers'
  | 'short'
  | 'expected'
  | 'points'
  | 'A'
  | 'B'
  | 'C'
  | 'D'

const LABEL =
  /^\s*(?<bold>\*\*)?\s*(?<name>question|answer|why|front|back|blank|answers|short|expected|points)\s*(?<closed>\*\*)?\s*:\s*(?<rest>.*)$/i
const CHOICE = /^\s*(?:\*\*)?\s*([a-d])\s*(?:\*\*)?\s*[.)]\s*(?:\*\*)?\s*(.*)$/i
const FIELDS: Record<StudyKind, readonly string[]> = {
  quiz: ['question', 'answer', 'why'],
  mixed: ['question', 'answer', 'why', 'blank', 'answers', 'short', 'expected', 'points'],
  cards: ['front', 'back'],
}
/** The labels that start an item. */
const FIRST: Record<StudyKind, readonly Field[]> = {
  quiz: ['question'],
  mixed: ['question', 'blank', 'short'],
  cards: ['front'],
}

function labelOf(line: string, kind: StudyKind): { field: Field; rest: string } | null {
  const label = LABEL.exec(line)?.groups
  if (label) {
    const { bold, name = '', closed, rest = '' } = label
    const field = name.toLowerCase()
    /** A label's bold can close after its colon, or at the line's end; any other asterisks are the text's own. */
    const text = bold && !closed ? rest.replace(/^\*\*\s*|\s*\*\*$/, '') : rest
    return FIELDS[kind].includes(field) ? { field: field as Field, rest: text } : null
  }
  if (kind === 'cards') return null
  const choice = CHOICE.exec(line)
  return choice ? { field: (choice[1] as string).toUpperCase() as Field, rest: choice[2] as string } : null
}

const tidy = (text: string) => storableText(cleanModelText(text)).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()

interface RawItem {
  start: number
  end: number
  fields: Map<Field, string>
  repeated: boolean
}

function items(text: string, kind: StudyKind): RawItem[] {
  const found: RawItem[] = []
  let item: RawItem | null = null
  let open: Field | null = null
  let offset = 0
  for (const line of text.split('\n')) {
    const at = offset
    offset += line.length + 1
    if (!line.trim()) {
      open = null
      continue
    }
    const label = labelOf(line, kind)
    if (label && FIRST[kind].includes(label.field)) {
      if (item) item.end = at
      item = { start: at, end: text.length, fields: new Map(), repeated: false }
      found.push(item)
    }
    if (!item) continue
    if (label) {
      if (item.fields.has(label.field)) item.repeated = true
      item.fields.set(label.field, label.rest)
      open = label.field
    } else if (open) {
      item.fields.set(open, `${item.fields.get(open) ?? ''}\n${line}`)
    }
  }
  return found
}

function answerIndex(value: string): 0 | 1 | 2 | 3 | null {
  const match = /^\s*\(?([a-d])\b/i.exec(value.replace(/\*\*/g, ''))
  return match ? ('abcd'.indexOf((match[1] as string).toLowerCase()) as 0 | 1 | 2 | 3) : null
}

const within = (text: string | undefined, max: number): text is string =>
  text !== undefined && text.length > 0 && codePointCount(text) <= max

const withMarkers = (text: string, citations: readonly StudyCitation[]) =>
  `${text}${citations.map((_, i) => citationMarker(i)).join('')}`

/** The four choices' places, 0 to 3, in a random order: a Fisher–Yates shuffle. */
function shuffledOrder(rng: Rng): number[] {
  const order = [0, 1, 2, 3]
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng(i + 1)
    ;[order[i], order[j]] = [order[j] as number, order[i] as number]
  }
  return order
}

/** A question as a model wrote it, in either format: its text, four choices, the right one's place, and why. */
export interface QuestionFields {
  question: string
  choices: readonly string[]
  answer: number | null
  why: string
}

/** Whether a question is within the limits: four different choices, an answer from 0 to 3, nothing empty or too long. */
export function isQuestion(fields: QuestionFields): boolean {
  const choices = fields.choices.map(tidy)
  const { answer } = fields
  if (answer === null || !Number.isInteger(answer) || answer < 0 || answer > 3 || choices.length !== 4) return false
  if (!within(tidy(fields.question), QUESTION_CHARS) || !within(tidy(fields.why), WHY_CHARS)) return false
  if (!choices.every((c) => within(c, CHOICE_CHARS))) return false
  return new Set(choices.map((c) => c.toLowerCase())).size === 4
}

/** Whether a card is within the limits: neither side empty or too long. */
export const isCard = (fields: { front: string; back: string }) =>
  within(tidy(fields.front), FRONT_CHARS) && within(tidy(fields.back), BACK_CHARS)

/**
 * A quiz question within the limits, its choices shuffled and its answer moved with them, its why marked with its
 * citations; null when a field is empty or too long, or the four choices aren't different.
 */
export function studyQuestion(fields: QuestionFields, citations: StudyCitation[], rng: Rng): ReadChoice | null {
  if (!isQuestion(fields)) return null
  const questionText = tidy(fields.question)
  const why = tidy(fields.why)
  const choices = fields.choices.map(tidy)
  const answer = fields.answer as ReadChoice['answer']
  const order = shuffledOrder(rng)
  return {
    question: questionText,
    choices: order.map((i) => choices[i] as string) as ReadChoice['choices'],
    answer: order.indexOf(answer) as ReadChoice['answer'],
    why: withMarkers(why, citations),
    citations,
  }
}

/** A question of a mixed quiz as a model wrote it, in either format. */
export type MixedFields =
  | ({ kind: 'choice' } & QuestionFields)
  | { kind: 'blank'; question: string; accepted: readonly string[]; why: string }
  | { kind: 'short'; question: string; expected: string; points: readonly string[]; why: string }

/** The gap as three or more underscores, which a model may write bold or escape as Markdown does. */
const withGap = (text: string) => text.replaceAll('\\_', '_').replace(/_{3,}/g, BLANK_GAP)

/** An accepted answer without the bold or backticks around it. Asterisks of its own stay, as in `**kwargs`. */
const tidyAnswer = (text: string) =>
  storableText(cleanModelText(text))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .replace(/^`+(.+?)`+$/, '$1')

/** One to `max` texts of at most `chars` characters, the empty ones left out; null for none, too many or one too long. */
function listWithin(items: readonly string[], max: number, chars: number): string[] | null {
  const kept = items.filter(Boolean)
  return kept.length >= 1 && kept.length <= max && kept.every((item) => within(item, chars)) ? kept : null
}

/**
 * A question of a mixed quiz within its type's limits, as `studyQuestion` reads one: a blank has one gap and one to
 * four accepted answers, a short question an expected answer and one to three points. Null when it breaks a rule.
 */
export function mixedQuestion(fields: MixedFields, citations: StudyCitation[], rng: Rng): ReadQuestion | null {
  if (fields.kind === 'choice') return studyQuestion(fields, citations, rng)
  const questionText = tidy(withGap(fields.question))
  const why = tidy(fields.why)
  if (!within(questionText, QUESTION_CHARS) || !within(why, WHY_CHARS)) return null
  const common = { question: questionText, why: withMarkers(why, citations), citations }
  if (fields.kind === 'blank') {
    const accepted = listWithin(fields.accepted.map(tidyAnswer), ACCEPTED_MAX, ACCEPTED_CHARS)
    return accepted && hasOneGap(questionText) ? { kind: 'blank', ...common, accepted } : null
  }
  const expected = tidy(fields.expected)
  const points = listWithin(fields.points.map(tidy), POINTS_MAX, POINT_CHARS)
  return points && within(expected, EXPECTED_CHARS) ? { kind: 'short', ...common, expected, points } : null
}

/** A flashcard within the limits, its back marked with its citations; null when a side is empty or too long. */
export function studyCard(fields: { front: string; back: string }, citations: StudyCitation[]): ReadCard | null {
  if (!isCard(fields)) return null
  const back = tidy(fields.back)
  return { front: tidy(fields.front), back: withMarkers(back, citations), citations }
}

/** The questions read, the first five of them, or null for fewer than three. */
export function quizOf(questions: readonly (ReadQuestion | null)[]): StudyRead | null {
  const kept = questions.filter((q) => q !== null).slice(0, QUIZ_COUNT)
  return kept.length >= QUIZ_MIN ? { questions: kept } : null
}

/** The cards read, the first ten of them, or null for fewer than four. */
export function cardsOf(cards: readonly (ReadCard | null)[]): StudyRead | null {
  const kept = cards.filter((c) => c !== null).slice(0, CARDS_MAX)
  return kept.length >= CARDS_MIN ? { cards: kept } : null
}

/** A field written as a list, its items apart by a bar with space around it, so `a || b` stays one. */
const listOf = (text: string) => text.split(/\s\|\s/).map((part) => part.trim())

function question(item: RawItem, citations: StudyCitation[], rng: Rng): ReadQuestion | null {
  if (item.repeated) return null
  const text = (field: Field) => item.fields.get(field) ?? ''
  const why = text('why')
  if (item.fields.has('blank'))
    return mixedQuestion(
      { kind: 'blank', question: text('blank'), accepted: listOf(text('answers')), why },
      citations,
      rng,
    )
  if (item.fields.has('short'))
    return mixedQuestion(
      { kind: 'short', question: text('short'), expected: text('expected'), points: listOf(text('points')), why },
      citations,
      rng,
    )
  const choices = (['A', 'B', 'C', 'D'] as const).map(text)
  return studyQuestion(
    { question: text('question'), choices, answer: answerIndex(text('answer')), why },
    citations,
    rng,
  )
}

function card(item: RawItem, citations: StudyCitation[]): ReadCard | null {
  if (item.repeated) return null
  return studyCard({ front: item.fields.get('front') ?? '', back: item.fields.get('back') ?? '' }, citations)
}

export function readStudy(blocks: readonly StudyBlock[], kind: StudyKind, rng: Rng = randomInt): StudyRead | null {
  let text = ''
  const starts: number[] = []
  for (const block of blocks) {
    const own = block.text.replace(/\r\n?/g, '\n')
    starts.push(text.length + own.length - own.trimStart().length)
    text += own
  }
  const raw = items(text, kind)
  const citationsOf = (item: RawItem) => {
    const out: StudyCitation[] = []
    blocks.forEach((block, i) => {
      const at = starts[i] as number
      if (at < item.start || at >= item.end) return
      for (const c of block.citations) {
        if (!includesPassage(out, c)) out.push(c)
      }
    })
    return out
  }
  if (kind === 'cards') return cardsOf(raw.map((item) => card(item, citationsOf(item))))
  return quizOf(raw.map((item) => question(item, citationsOf(item), rng)))
}
