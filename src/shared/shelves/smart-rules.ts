import type { ShelfBook } from '../content/library.ts'
import { cleanText } from '../import/blocks.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { isObject, isOneOf, only } from '../lib/json-shape.ts'
import { matchesQuery } from '../lib/search.ts'
import { isStars, type Stars } from '../ratings/ratings.ts'
import { READING_STATUSES, type ReadingStatus, STATUS_LABELS } from '../reading-status/status.ts'

export type SmartStatus = ReadingStatus | 'none'

/** Every status a rule can name, in the order the dialog and the rules line list them. */
export const SMART_STATUSES: readonly SmartStatus[] = ['none', ...READING_STATUSES]

export const SMART_KINDS = ['book', 'article'] as const

export const SMART_AUTHOR_MAX = 200

/** A smart shelf's rules. Every rule given must hold; the statuses within one are alternatives. */
export interface SmartRules {
  /** Any of these statuses; 'none' is a book with no status. */
  statuses?: SmartStatus[]
  kind?: (typeof SMART_KINDS)[number]
  /** Matched against the author as the library search matches text. */
  author?: string
  /** 'unrated', or rated at least this many stars. */
  rating?: 'unrated' | Stars
  audio?: true
}

/** What the library page knows of each book beyond its card, looked up by slug. */
export interface BookMarks {
  status: (slug: string) => ReadingStatus | null
  stars: (slug: string) => Stars | null
  isArticle: (slug: string) => boolean
}

const KEYS = ['statuses', 'kind', 'author', 'rating', 'audio'] as const

/** A raw author longer than this is refused before it is cleaned, so a huge string isn't normalised. */
const RAW_AUTHOR_MAX = 1000

function statusesOf(value: unknown): SmartStatus[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  if (!value.every((s) => isOneOf(s, SMART_STATUSES)) || new Set(value).size !== value.length) return null
  return SMART_STATUSES.filter((s) => value.includes(s))
}

function authorOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > RAW_AUTHOR_MAX || !value.isWellFormed()) return null
  const author = cleanText(value).trim()
  return author && codePointCount(author) <= SMART_AUTHOR_MAX ? author : null
}

/** Reads a smart shelf's rules from a request or a stored row: at least one rule, each well formed, nothing else. */
export function parseSmartRules(value: unknown): SmartRules | null {
  if (!isObject(value) || !only(value, KEYS)) return null
  const keys = Object.keys(value)
  if (keys.length === 0) return null
  const rules: SmartRules = {}
  if ('statuses' in value) {
    const statuses = statusesOf(value.statuses)
    if (!statuses) return null
    rules.statuses = statuses
  }
  if ('kind' in value) {
    if (!isOneOf(value.kind, SMART_KINDS)) return null
    rules.kind = value.kind
  }
  if ('author' in value) {
    const author = authorOf(value.author)
    if (!author) return null
    rules.author = author
  }
  if ('rating' in value) {
    if (value.rating !== 'unrated' && !isStars(value.rating)) return null
    rules.rating = value.rating
  }
  if ('audio' in value) {
    if (value.audio !== true) return null
    rules.audio = true
  }
  return rules
}

/** Whether any rule is set: rules that could no longer be read are stored as none. */
export const hasRule = (rules: SmartRules) => KEYS.some((key) => rules[key] !== undefined)

/** Whether a book meets every one of the rules. No rules at all match nothing. */
export function matchesRules(book: ShelfBook, rules: SmartRules, marks: BookMarks): boolean {
  if (!hasRule(rules)) return false
  if (rules.statuses && !rules.statuses.includes(marks.status(book.slug) ?? 'none')) return false
  if (rules.kind && marks.isArticle(book.slug) !== (rules.kind === 'article')) return false
  if (rules.author !== undefined && !matchesQuery(rules.author, [book.author])) return false
  if (rules.rating !== undefined) {
    const stars = marks.stars(book.slug)
    if (rules.rating === 'unrated' ? stars !== null : stars === null || stars < rules.rating) return false
  }
  return !rules.audio || book.hasAudio
}

const statusName = (status: SmartStatus) => (status === 'none' ? 'no status' : STATUS_LABELS[status].toLowerCase())

function either(names: readonly string[]): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
}

/** A rating rule's stars, such as "4 stars or more"; no rating is above 5, so that is "5 stars". */
export const starsOrMore = (stars: Stars) =>
  stars === 5 ? '5 stars' : `${stars} ${stars === 1 ? 'star' : 'stars'} or more`

function ratingText(rating: 'unrated' | Stars): string {
  if (rating === 'unrated') return 'unrated'
  return `rated ${starsOrMore(rating)}`
}

/** The line under a smart shelf's name, such as "Finished or did not finish · by Austen · has audiobook". */
export function describeRules(rules: SmartRules): string {
  const parts: string[] = []
  if (rules.statuses) parts.push(either(SMART_STATUSES.filter((s) => rules.statuses?.includes(s)).map(statusName)))
  if (rules.author !== undefined) parts.push(`by ${rules.author}`)
  if (rules.rating !== undefined) parts.push(ratingText(rules.rating))
  if (rules.audio) parts.push('has audiobook')
  if (rules.kind) parts.push(rules.kind === 'article' ? 'articles only' : 'books only')
  const line = parts.join(' · ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}
