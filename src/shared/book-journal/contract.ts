import { isBookSlug } from '../content/book-slug.ts'
import { cleanText } from '../import/blocks.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { isObject, only } from '../lib/json-shape.ts'
import { type Day, dayIn, isDay } from '../reading-stats/days.ts'
import { BOOK_NOTE_MAX, ENTRY_MAX, QUESTION_MAX } from './limits.ts'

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

const VIEW_STRINGS = ['id', 'book', 'day', 'text', 'createdAt', 'updatedAt'] as const

/** Whether a parsed answer is an entry as the server sends it. */
export function isEntryView(value: unknown): value is JournalEntryView {
  if (!isObject(value)) return false
  const { source, question } = value
  return (
    VIEW_STRINGS.every((key) => typeof value[key] === 'string') &&
    (source === 'mine' || source === 'ask') &&
    (question === null || typeof question === 'string')
  )
}

/**
 * The latest day an entry can be about: tomorrow in UTC. A reader's today is never later than that in any time zone,
 * so the day they mean is always taken, while a date typed years ahead is not.
 */
export const latestEntryDay = (now: Date): Day => dayIn(new Date(now.getTime() + 86_400_000), 'UTC')

export const isEntryDay = (value: unknown, now: Date): value is Day => isDay(value) && value <= latestEntryDay(now)

/** An entry's text, cleaned with its line breaks kept; null when it is empty or too long. */
export function entryText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = cleanText(value, true).trim()
  return text && codePointCount(text) <= ENTRY_MAX ? text : null
}

/** A book note's text, cleaned with its line breaks kept: empty when it was blank, null when it is too long. */
export function bookNoteText(value: string): string | null {
  const text = cleanText(value, true).trim()
  return codePointCount(text) <= BOOK_NOTE_MAX ? text : null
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

/** A book with a journal, as the Journal page lists it. */
export interface JournalBookSummary {
  slug: string
  title: string
  author: string
  /** A catalogue book no longer in the library: its journal is kept, but it can't be opened. */
  removed: boolean
  entries: number
  hasNote: boolean
  updatedAt: string
}

export interface JournalBook {
  slug: string
  title: string
  author: string
  removed: boolean
  /** The book's own page; null for a book removed from the library. */
  href: string | null
}

export type JournalPageState =
  | { kind: 'signed_out' }
  | { kind: 'not_found' }
  | { kind: 'unavailable' }
  /** `zone` is the reader's time zone, so a time renders the same on the server and in the browser. */
  | { kind: 'all'; books: JournalBookSummary[]; zone: string }
  | {
      kind: 'book'
      book: JournalBook
      note: { text: string; updatedAt: string } | null
      /** Newest day first, then newest made first. */
      entries: JournalEntryView[]
      /** Today in the reader's time zone, the new entry's day unless they choose another. */
      today: string
      /** The latest day an entry can be about: the reader's tomorrow, or `latestEntryDay` when that comes first. */
      latest: string
    }

/** The most of a book note its page shows, in characters; the rest is on the Journal page. */
export const SUMMARY_NOTE_MAX = 600

/** The entries a book's page shows, newest first. */
export const SUMMARY_ENTRIES = 3

/** "Your journal" on a book's page: hidden signed out. */
export type JournalSummaryState =
  | { state: 'hidden' }
  | { state: 'unavailable' }
  | {
      state: 'ready'
      /** The book note's first `SUMMARY_NOTE_MAX` characters, with an ellipsis when there is more; null for none. */
      note: string | null
      /** The newest `SUMMARY_ENTRIES` entries. */
      entries: JournalEntryView[]
      /** Every entry in the book. */
      total: number
    }
