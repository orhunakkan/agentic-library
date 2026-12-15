import { type PagePosition, parsePosition } from '~/shared/content/position'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { isInt, isObject, only } from '../../shared/lib/json-shape.ts'
import { parseNote } from '../highlights/change.ts'
import { parseBookmarkChange } from './input.ts'

export type AudioBookmarkCreateInput =
  | { book: string; kind: 'voice'; position: PagePosition; offset: number }
  | { book: string; kind: 'episode'; episode: string; positionMs: number }

const MAX_OFFSET = 100_000
const MAX_POSITION_MS = 86_400_000

export function parseAudioBookmarkCreate(value: unknown): AudioBookmarkCreateInput | null {
  if (!isObject(value) || !isBookSlug(value.book)) return null
  if (value.kind === 'voice') {
    if (!only(value, ['book', 'kind', 'position', 'offset'])) return null
    const position = parsePosition(value.position)
    if (!position || !isInt(value.offset, 0, MAX_OFFSET)) return null
    return { book: value.book, kind: 'voice', position, offset: value.offset }
  }
  if (value.kind === 'episode') {
    if (!only(value, ['book', 'kind', 'episode', 'positionMs'])) return null
    const { episode } = value
    if (typeof episode !== 'string' || episode.length < 1 || episode.length > 200) return null
    if (!isInt(value.positionMs, 0, MAX_POSITION_MS)) return null
    return { book: value.book, kind: 'episode', episode, positionMs: value.positionMs }
  }
  return null
}

/** A change to a listening bookmark: its note (null to clear it), or removing it. */
export type AudioBookmarkChangeInput = { intent: 'delete' } | { intent: 'note'; note: string | null }

export function parseAudioBookmarkChange(value: unknown): AudioBookmarkChangeInput | null {
  if (!isObject(value) || value.intent !== 'note') return parseBookmarkChange(value)
  if (!only(value, ['intent', 'note']) || value.note === undefined) return null
  if (typeof value.note === 'string' && !value.note.isWellFormed()) return null
  const note = parseNote(value.note)
  return note === undefined ? null : { intent: 'note', note }
}
