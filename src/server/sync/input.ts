import { parsePosition } from '~/shared/content/position'
import { MAX_SESSION_SECONDS, MAX_SESSION_SPAN_MS, MAX_SESSION_WORDS } from '~/shared/reading-stats/contract'
import { isDay, isTimeZone } from '~/shared/reading-stats/days'
import {
  isNewer,
  itemKey,
  type ListeningWrite,
  MAX_BATCH_ITEMS,
  parseSyncedSettings,
  type ReadingWrite,
  type SettingsWrite,
  type SyncBatch,
  type TimeWrite,
} from '~/shared/sync/sync'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { exactly, isInt, isObject, only } from '../../shared/lib/json-shape.ts'

const MAX_OFFSET = 1_000_000
const MAX_POSITION_MS = 86_400_000

const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => isInt(value, 0, max)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isEpisodeId = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 200

function readingItem(value: unknown, now: number): ReadingWrite | null {
  if (!isObject(value) || !exactly(value, ['book', 'position', 'at'])) return null
  const position = parsePosition(value.position)
  if (!isBookSlug(value.book) || !position || !isCount(value.at)) return null
  return { book: value.book, position, at: Math.min(value.at, now) }
}

function episodeListeningItem(value: Record<string, unknown>, book: string, at: number): ListeningWrite | null {
  if (!exactly(value, ['book', 'kind', 'episode', 'positionMs', 'at']) || !isEpisodeId(value.episode)) return null
  if (value.positionMs !== null && !isCount(value.positionMs, MAX_POSITION_MS)) return null
  return { book, kind: 'episode', episode: value.episode, positionMs: value.positionMs, at }
}

function voiceListeningItem(value: Record<string, unknown>, book: string, at: number): ListeningWrite | null {
  if (!exactly(value, ['book', 'kind', 'position', 'offset', 'at']) || !isCount(value.offset, MAX_OFFSET)) return null
  if (value.position === null) {
    return value.offset === 0 ? { book, kind: 'voice', position: null, offset: 0, at } : null
  }
  const position = parsePosition(value.position)
  return position ? { book, kind: 'voice', position, offset: value.offset, at } : null
}

function listeningItem(value: unknown, now: number): ListeningWrite | null {
  if (!isObject(value) || !isBookSlug(value.book) || !isCount(value.at)) return null
  const at = Math.min(value.at, now)
  if (value.kind === 'episode') return episodeListeningItem(value, value.book, at)
  if (value.kind === 'voice') return voiceListeningItem(value, value.book, at)
  return null
}

function settingsItem(value: unknown, now: number): SettingsWrite | null {
  if (!isObject(value) || !exactly(value, ['values', 'at']) || !isCount(value.at)) return null
  const values = parseSyncedSettings(value.values)
  return values && { values, at: Math.min(value.at, now) }
}

const TIME_KEYS = ['id', 'kind', 'day', 'seconds', 'at'] as const

/** An optional count: 0 when the key is absent, null when it is there but not a whole number from 0 to `max`. */
const optionalCount = (value: Record<string, unknown>, key: string, max: number): number | null => {
  if (!(key in value)) return 0
  const count = value[key]
  return isCount(count, max) ? count : null
}

/** A start further back is a clock that was wrong when the session began: it is held, not refused with the batch. */
function parseStartedAt(value: Record<string, unknown>, at: number): number | null | 'invalid' {
  if (!('startedAt' in value)) return null
  if (!isCount(value.startedAt) || value.startedAt > at) return 'invalid'
  return Math.max(value.startedAt, at - MAX_SESSION_SPAN_MS)
}

/**
 * A session's time. The book, the start and the words are optional, as a tab still running the release before them
 * sends none of them; then the session is stored with no book, no start and no words.
 */
function timeItem(value: unknown, now: number): TimeWrite | null {
  if (!isObject(value) || !only(value, [...TIME_KEYS, 'book', 'startedAt', 'words', 'wordSeconds'])) return null
  if (!TIME_KEYS.every((key) => key in value)) return null
  if (typeof value.id !== 'string' || !UUID.test(value.id)) return null
  if (value.kind !== 'reading' && value.kind !== 'listening') return null
  if (!isDay(value.day) || !isInt(value.seconds, 1, MAX_SESSION_SECONDS) || !isCount(value.at)) return null
  const book = value.book ?? null
  if (book !== null && !isBookSlug(book)) return null
  const startedAt = parseStartedAt(value, value.at)
  if (startedAt === 'invalid') return null
  const words = optionalCount(value, 'words', MAX_SESSION_WORDS)
  const wordSeconds = optionalCount(value, 'wordSeconds', MAX_SESSION_SECONDS)
  if (words === null || wordSeconds === null) return null
  return {
    id: value.id.toLowerCase(),
    kind: value.kind,
    day: value.day,
    seconds: value.seconds,
    at: Math.min(value.at, now),
    book,
    startedAt: startedAt === null ? null : Math.min(startedAt, now),
    words,
    wordSeconds,
  }
}

function list<T extends ReadingWrite | ListeningWrite | TimeWrite>(
  value: unknown,
  parse: (item: unknown, now: number) => T | null,
  now: number,
): T[] | null {
  if (!Array.isArray(value) || value.length > MAX_BATCH_ITEMS) return null
  const kept = new Map<string, T>()
  for (const raw of value) {
    const item = parse(raw, now)
    if (!item) return null
    const key = itemKey(item)
    const there = kept.get(key)
    if (there && isNewer(there.at, item.at)) continue
    kept.delete(key)
    kept.set(key, item)
  }
  return [...kept.values()]
}

const BATCH_SECTIONS = ['reading', 'listening', 'settings', 'time'] as const

function readOptional<K extends keyof SyncBatch>(
  source: Record<string, unknown>,
  batch: SyncBatch,
  key: K,
  parse: (raw: unknown) => NonNullable<SyncBatch[K]> | null,
): boolean {
  if (!(key in source)) return true
  const parsed = parse(source[key])
  if (parsed === null) return false
  batch[key] = parsed
  return true
}

export function parseSyncBatch(value: unknown, now: number): SyncBatch | null {
  if (!isObject(value) || !only(value, [...BATCH_SECTIONS, 'zone'])) return null
  if (!BATCH_SECTIONS.some((key) => key in value)) return null
  if ('zone' in value && !('time' in value)) return null
  const batch: SyncBatch = {}
  if (!readOptional(value, batch, 'reading', (raw) => list(raw, readingItem, now))) return null
  if (!readOptional(value, batch, 'listening', (raw) => list(raw, listeningItem, now))) return null
  if (!readOptional(value, batch, 'settings', (raw) => settingsItem(raw, now))) return null
  if (!readOptional(value, batch, 'time', (raw) => list(raw, timeItem, now))) return null
  if (!readOptional(value, batch, 'zone', (raw) => (isTimeZone(raw) ? raw : null))) return null
  return batch
}
