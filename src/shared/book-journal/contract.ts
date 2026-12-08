import { isBookSlug } from '../content/book-slug.ts'
import { cleanText } from '../import/blocks.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { isObject, only } from '../lib/json-shape.ts'
import { type Day, dayIn, isDay } from '../reading-stats/days.ts'
import { ENTRY_MAX, QUESTION_MAX } from './limits.ts'

export type EntrySource = 'mine' | 'ask'

export interface JournalEntryView {
  id: string
  /** The book's slug: a catalogue slug or `u-<uuid>`. */
  book: string
  day: string
  text: string
  source: EntrySource
  /** The question asked, for an answer saved from Ask. */
  question: string | null
  createdAt: string
  updatedAt: string
}

/** What a feature sends to add an entry. `day` is today in the reader's time zone when left out. */
export interface JournalEntryCreate {
  book: string
  text: string
  day?: string
  source?: EntrySource
  question?: string
}

/** A change to an entry: its day, its text or both, or deleting it. */
export type JournalEntryChange = { day?: string; text?: string } | { delete: true }

export type JournalErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'quota' | 'failed'

export type JournalErrorAnswer =
  | { error: Exclude<JournalErrorCode, 'quota'> }
  /** Past the entries a book or a reader may have. */
  | { error: 'quota'; scope: 'book' | 'user'; max: number }

export type JournalEntryAnswer = { entry: JournalEntryView }

export type JournalChangeAnswer = JournalEntryAnswer | { deleted: true }

/**
 * The latest day an entry can be about: tomorrow in UTC. A reader's today is never later than that in any time zone,
 * so the day they mean is always taken, while a date typed years ahead is not.
 */
export const latestEntryDay = (now: Date): Day => dayIn(new Date(now.getTime() + 86_400_000), 'UTC')

const isEntryDay = (value: unknown, now: Date): value is Day => isDay(value) && value <= latestEntryDay(now)

/** An entry's text, cleaned with its line breaks kept; null when it is empty or too long. */
export function entryText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = cleanText(value, true).trim()
  return text && codePointCount(text) <= ENTRY_MAX ? text : null
}

/** A question asked of Ask, on one line; null when it is empty or too long. */
function questionText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = cleanText(value).trim()
  return text && codePointCount(text) <= QUESTION_MAX ? text : null
}

const CREATE_KEYS = ['book', 'text', 'day', 'source', 'question']

export function parseEntryCreate(value: unknown, now = new Date()): JournalEntryCreate | null {
  if (!isObject(value) || !only(value, CREATE_KEYS)) return null
  const { book, day, source, question } = value
  const text = entryText(value.text)
  if (!isBookSlug(book) || text === null) return null
  const entry: JournalEntryCreate = { book, text }
  if (day !== undefined) {
    if (!isEntryDay(day, now)) return null
    entry.day = day
  }
  if (source !== undefined) {
    if (source !== 'mine' && source !== 'ask') return null
    entry.source = source
  }
  if (question !== undefined) {
    const asked = questionText(question)
    if (source !== 'ask' || asked === null) return null
    entry.question = asked
  }
  return entry
}

export function parseEntryChange(value: unknown, now = new Date()): JournalEntryChange | null {
  if (!isObject(value)) return null
  if ('delete' in value) return value.delete === true && only(value, ['delete']) ? { delete: true } : null
  if (!only(value, ['day', 'text']) || (value.day === undefined && value.text === undefined)) return null
  const change: { day?: string; text?: string } = {}
  if (value.day !== undefined) {
    if (!isEntryDay(value.day, now)) return null
    change.day = value.day
  }
  if (value.text !== undefined) {
    const text = entryText(value.text)
    if (text === null) return null
    change.text = text
  }
  return change
}

/** Where a feature posts a `JournalEntryCreate`. */
export const JOURNAL_ENTRIES_PATH = '/account/journal/entries'

/** Where a change to one entry is posted. */
export const journalEntryPath = (id: string) => `${JOURNAL_ENTRIES_PATH}/${encodeURIComponent(id)}`
