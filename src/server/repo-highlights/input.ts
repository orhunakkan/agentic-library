import { type HighlightColor, isHighlightColor } from '../../shared/highlights/colors.ts'
import { CONTEXT_UNITS, MAX_PASSAGE } from '../../shared/highlights/limits.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isInt, isObject, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { parsePath } from '../github-repos/input.ts'
import { parseNote } from '../highlights/change.ts'

export { parseUpdate } from '../highlights/change.ts'

const OFFSET_MAX = 10_000_000
const PATH_MAX = 1_000
const SHA = /^[0-9a-f]{40}$/

export interface RepoCreateInput {
  /** The id the browser made for the highlight, so the same create sent again makes one highlight. */
  id?: string
  path: string
  commit: string
  start: number
  end: number
  text: string
  prefix: string
  suffix: string
  color: HighlightColor
  note: string | null
}

const isOffset = (value: unknown): value is number => isInt(value, 0, OFFSET_MAX)

/** Text Postgres can keep: well formed, and without a NUL, which a text column refuses. */
const isStorable = (value: string) => value.isWellFormed() && !value.includes('\0')

const isContext = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= CONTEXT_UNITS && isStorable(value)

/**
 * A new repository highlight. The server doesn't fetch the file to check it: it checks the shapes and lengths, and
 * that `end - start` is the passage's length, since the passage is re-found by its text anyway.
 */
export function parseRepoCreate(value: unknown): RepoCreateInput | null {
  const fields = ['id', 'path', 'commit', 'start', 'end', 'text', 'prefix', 'suffix', 'color', 'note']
  if (!isObject(value) || !only(value, fields)) return null
  const { id, path, commit, start, end, text, prefix, suffix, color } = value
  if (id !== undefined && (typeof id !== 'string' || !isUuid(id))) return null
  if (typeof path !== 'string' || !path || path.length > PATH_MAX || parsePath(path) !== path) return null
  if (typeof commit !== 'string' || !SHA.test(commit)) return null
  if (!isOffset(start) || !isOffset(end) || start >= end) return null
  if (typeof text !== 'string' || !isStorable(text) || end - start !== text.length) return null
  if (codePointCount(text) > MAX_PASSAGE || !isContext(prefix) || !isContext(suffix)) return null
  if (!isHighlightColor(color)) return null
  const note = parseNote(value.note)
  if (note === undefined) return null
  const input: RepoCreateInput = { path, commit, start, end, text, prefix, suffix, color, note }
  if (id !== undefined) input.id = id
  return input
}
