import { type PagePosition, parsePosition } from '~/shared/content/position'
import { type HighlightColor, isHighlightColor } from '~/shared/highlights/colors'
import { MAX_PASSAGE } from '~/shared/highlights/limits'
import { parseTags } from '~/shared/highlights/tags'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isInt, isObject, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { parseNote } from './change.ts'

const OFFSET_MAX = 10_000_000

export interface CreateInput {
  /** The id the browser made for the highlight, so sending the same create again answers the one already made. */
  id?: string
  book: string
  position: PagePosition
  start: number
  end: number
  text: string
  color: HighlightColor
  note: string | null
  /** Sent only when the reader tagged the highlight before it reached the server. */
  tags?: string[]
}

export { parseUpdate, type UpdateInput } from './change.ts'

const isOffset = (value: unknown): value is number => isInt(value, 0, OFFSET_MAX)

export function parseCreate(value: unknown): CreateInput | null {
  if (!isObject(value) || !only(value, ['id', 'book', 'position', 'start', 'end', 'text', 'color', 'note', 'tags'])) {
    return null
  }
  const { id } = value
  if (id !== undefined && (typeof id !== 'string' || !isUuid(id))) return null
  const position = parsePosition(value.position)
  const { book, start, end, text, color } = value
  if (!isBookSlug(book) || !position || !isOffset(start) || !isOffset(end) || start >= end) return null
  if (typeof text !== 'string' || !text || !text.isWellFormed() || codePointCount(text) > MAX_PASSAGE) return null
  if (!isHighlightColor(color)) return null
  const cleaned = parseNote(value.note)
  if (cleaned === undefined) return null
  const input: CreateInput = { book, position, start, end, text, color, note: cleaned }
  if (id !== undefined) input.id = id
  if ('tags' in value) {
    const tags = parseTags(value.tags)
    if (tags === null) return null
    input.tags = tags
  }
  return input
}
