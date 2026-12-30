import { isPrivateBookSlug } from '../content/book-slug'
import { isObject } from '../lib/json-shape'
import { isUuid } from '../uuid'
import { isOfflineSlug, isSitePath } from './book'

export const SUMMARY_HEADER = 'x-folio-offline'

export interface OfflineSummary {
  slug: string
  title: string
  author: string
  owner: string | null
  bytes: number
  savedAt: number
  start: string
}

/** Encodes a summary object for a cache response header, paired with `decodeHeader`. */
export const encodeHeader = (value: object): string => encodeURIComponent(JSON.stringify(value))

export function encodeSummary(summary: OfflineSummary): string {
  const { slug, title, author, owner, bytes, savedAt, start } = summary
  return encodeHeader({ slug, title, author, owner, bytes, savedAt, start })
}

/** Whether a parsed value is a whole number, 0 or more, small enough to be exact: a size, a count or a time in ms. */
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** Whether a parsed value is a UUID naming an offline copy. */
export const isOfflineId = (value: unknown): value is string => typeof value === 'string' && isUuid(value)

export interface CopyEnvelope {
  id: string
  account: string
  bytes: number
  savedAt: number
}

/** Whether an offline copy or its summary header carries a valid id, account, size and save time. */
export function hasCopyEnvelope(value: Record<string, unknown>): value is Record<string, unknown> & CopyEnvelope {
  return (
    isOfflineId(value.id) &&
    typeof value.account === 'string' &&
    value.account !== '' &&
    isCount(value.bytes) &&
    isCount(value.savedAt)
  )
}

/** The object a summary header holds, as `encodeURIComponent(JSON.stringify(…))` wrote it; null when it holds none. */
export function decodeHeader(value: string | null): Record<string, unknown> | null {
  if (!value) return null
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(value))
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function decodeSummary(value: string | null): OfflineSummary | null {
  const parsed = decodeHeader(value)
  if (!parsed) return null
  const { slug, title, author, owner, bytes, savedAt, start } = parsed
  if (!isOfflineSlug(slug) || typeof title !== 'string' || typeof author !== 'string') return null
  if (isPrivateBookSlug(slug) ? typeof owner !== 'string' : owner !== null) return null
  if (!isCount(bytes) || !isCount(savedAt)) return null
  if (!isSitePath(start) || !(start === `/read/${slug}` || start.startsWith(`/read/${slug}/`))) return null
  return { slug, title, author, owner: owner as string | null, bytes, savedAt, start }
}
