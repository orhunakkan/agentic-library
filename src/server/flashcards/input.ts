import { withoutMarkers } from '~/shared/ask/events'
import { type PagePosition, parsePosition } from '~/shared/content/position'
import { BACK_MAX, CARD_ORIGINS, type CardOrigin, FRONT_MAX } from '~/shared/flashcards/limits'
import { REVIEW_RESULTS, type ReviewResult } from '~/shared/flashcards/schedule'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isObject, isOneOf, only } from '../../shared/lib/json-shape.ts'
import { clean } from '../ask/input.ts'

export interface NewCardInput {
  book: string
  front: string
  back: string
  /** The page the card was made on: null only for a card written by hand on the Flashcards page. */
  position: PagePosition | null
  origin: CardOrigin
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const cleaned = clean(withoutMarkers(value))
  return cleaned && codePointCount(cleaned) <= max ? cleaned : null
}

const isOrigin = (value: unknown): value is CardOrigin => isOneOf(value, CARD_ORIGINS)

export function parseNewCard(value: unknown): NewCardInput | null {
  if (!isObject(value) || !only(value, ['book', 'front', 'back', 'position', 'origin'])) return null
  const pageless = value.position === undefined && value.origin === 'manual'
  const position = pageless ? null : parsePosition(value.position)
  const front = text(value.front, FRONT_MAX)
  const back = text(value.back, BACK_MAX)
  if (!isBookSlug(value.book) || (!pageless && !position) || !front || !back || !isOrigin(value.origin)) return null
  return { book: value.book, front, back, position, origin: value.origin }
}

export interface CardText {
  front: string
  back: string
}

export type CardChange = { review: ReviewResult } | { delete: true } | { edit: CardText }

function parseCardText(value: unknown): CardText | null {
  if (!isObject(value) || !only(value, ['front', 'back'])) return null
  const front = text(value.front, FRONT_MAX)
  const back = text(value.back, BACK_MAX)
  return front && back ? { front, back } : null
}

export function parseCardChange(value: unknown): CardChange | null {
  if (!isObject(value)) return null
  if (only(value, ['edit'])) {
    const edit = parseCardText(value.edit)
    return edit ? { edit } : null
  }
  if (only(value, ['review']) && isOneOf(value.review, REVIEW_RESULTS)) return { review: value.review }
  if (only(value, ['delete']) && value.delete === true) return { delete: true }
  return null
}
