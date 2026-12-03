import '@tanstack/react-start/server-only'
import { randomInt } from 'node:crypto'
import { type CitationLink, citationMarker, cleanModelText } from '~/shared/ask/events'
import { codePointCount } from '~/shared/lib/code-point-count'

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

export type StudyKind = 'quiz' | 'cards'

export interface ReadQuestion {
  question: string
  choices: [string, string, string, string]
  answer: 0 | 1 | 2 | 3
  why: string
  citations: StudyCitation[]
}

export interface ReadCard {
  front: string
  back: string
  citations: StudyCitation[]
}

export type StudyRead = { questions: ReadQuestion[] } | { cards: ReadCard[] }

export type Rng = (n: number) => number

type Field = 'question' | 'answer' | 'why' | 'front' | 'back' | 'A' | 'B' | 'C' | 'D'

const LABEL = /^\s*(?:\*\*)?\s*(question|answer|why|front|back)\s*(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i
const CHOICE = /^\s*(?:\*\*)?\s*([a-d])\s*(?:\*\*)?\s*[.)]\s*(?:\*\*)?\s*(.*)$/i
const FIELDS: Record<StudyKind, readonly string[]> = { quiz: ['question', 'answer', 'why'], cards: ['front', 'back'] }
const FIRST: Record<StudyKind, Field> = { quiz: 'question', cards: 'front' }

function labelOf(line: string, kind: StudyKind): { field: Field; rest: string } | null {
  const label = LABEL.exec(line)
  if (label) {
    const field = (label[1] as string).toLowerCase()
    return FIELDS[kind].includes(field) ? { field: field as Field, rest: label[2] as string } : null
  }
  if (kind !== 'quiz') return null
  const choice = CHOICE.exec(line)
  return choice ? { field: (choice[1] as string).toUpperCase() as Field, rest: choice[2] as string } : null
}

const tidy = (text: string) => cleanModelText(text).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()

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
    if (label?.field === FIRST[kind]) {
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
export function studyQuestion(fields: QuestionFields, citations: StudyCitation[], rng: Rng): ReadQuestion | null {
  if (!isQuestion(fields)) return null
  const questionText = tidy(fields.question)
  const why = tidy(fields.why)
  const choices = fields.choices.map(tidy)
  const answer = fields.answer as ReadQuestion['answer']
  const order = shuffledOrder(rng)
  return {
    question: questionText,
    choices: order.map((i) => choices[i] as string) as ReadQuestion['choices'],
    answer: order.indexOf(answer) as ReadQuestion['answer'],
    why: withMarkers(why, citations),
    citations,
  }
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

function question(item: RawItem, citations: StudyCitation[], rng: Rng): ReadQuestion | null {
  if (item.repeated) return null
  const fields = {
    question: item.fields.get('question') ?? '',
    choices: (['A', 'B', 'C', 'D'] as const).map((letter) => item.fields.get(letter) ?? ''),
    answer: answerIndex(item.fields.get('answer') ?? ''),
    why: item.fields.get('why') ?? '',
  }
  return studyQuestion(fields, citations, rng)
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
  if (kind === 'quiz') return quizOf(raw.map((item) => question(item, citationsOf(item), rng)))
  return cardsOf(raw.map((item) => card(item, citationsOf(item))))
}
