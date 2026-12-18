import '@tanstack/react-start/server-only'
import type {
  LibraryTotals,
  ReaderTotals,
  ServerOverview,
  StoragePart,
  StorageTotals,
} from '../../shared/system/overview.ts'
import { audiobooksDir, freeBytes } from '../audiobooks/files.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { logError } from '../redact.ts'
import { readBackups } from './backups.ts'
import { requestTotals } from './request-hours.ts'

/**
 * The tables each part of the database's size is counted from, indexes and TOAST included. What none of them holds is
 * `other`.
 */
const PART_TABLES: Record<Exclude<StoragePart, 'other'>, readonly string[]> = {
  text: ['user_books', 'user_book_chapters'],
  search: ['user_book_pages'],
  pictures: ['user_book_images', 'user_book_covers'],
  notes: ['notes', 'note_pages', 'note_page_texts', 'note_links'],
  activity: ['audit_events'],
}

async function readerTotals(db: Db): Promise<ReaderTotals> {
  const [users] = await db<{ accounts: number; admins: number; auditors: number; disabled: number; recent: number }[]>`
    select count(*)::int as accounts,
      count(*) filter (where role = 'admin')::int as admins,
      count(*) filter (where role = 'auditor')::int as auditors,
      count(*) filter (where disabled_at is not null)::int as disabled,
      count(*) filter (where created_at > now() - interval '30 days')::int as recent
    from users`
  const [active] = await db<{ day: number; week: number }[]>`
    select count(distinct user_id) filter (where last_seen_at > now() - interval '24 hours')::int as day,
      count(distinct user_id) filter (where last_seen_at > now() - interval '7 days')::int as week
    from sessions`
  return {
    accounts: users?.accounts ?? 0,
    admins: users?.admins ?? 0,
    auditors: users?.auditors ?? 0,
    disabled: users?.disabled ?? 0,
    newIn30Days: users?.recent ?? 0,
    activeIn24Hours: active?.day ?? 0,
    activeIn7Days: active?.week ?? 0,
  }
}

async function libraryTotals(db: Db): Promise<LibraryTotals> {
  const [books] = await db<{ books: number; audiobooks: number; articles: number }[]>`
    select count(*) filter (where article_url is null and format is null)::int as books,
      count(*) filter (where article_url is null and format = 'audio')::int as audiobooks,
      count(*) filter (where article_url is not null)::int as articles
    from user_books
    where status = 'ready'`
  const [notes] = await db<{ notes: number }[]>`select count(*)::int as notes from notes`
  return {
    books: books?.books ?? 0,
    audiobooks: books?.audiobooks ?? 0,
    articles: books?.articles ?? 0,
    notes: notes?.notes ?? 0,
  }
}

async function storageTotals(db: Db): Promise<StorageTotals> {
  const names = Object.values(PART_TABLES).flat()
  /** File sizes, not rows: quick however large the tables grow. A table that isn't there counts as 0. */
  const rows = await db<{ name: string; bytes: string }[]>`
    select name, coalesce(pg_total_relation_size(to_regclass(name)), 0)::text as bytes
    from unnest(${names}::text[]) as name
    union all
    select '', pg_database_size(current_database())::text`
  const sizes = new Map(rows.map((row) => [row.name, Number(row.bytes)]))
  const database = sizes.get('') ?? 0
  const sizeOf = (tables: readonly string[]) => tables.reduce((sum, table) => sum + (sizes.get(table) ?? 0), 0)
  const counted = {
    text: sizeOf(PART_TABLES.text),
    search: sizeOf(PART_TABLES.search),
    pictures: sizeOf(PART_TABLES.pictures),
    notes: sizeOf(PART_TABLES.notes),
    activity: sizeOf(PART_TABLES.activity),
  }
  const known = Object.values(counted).reduce((sum, bytes) => sum + bytes, 0)
  return { database, parts: { ...counted, other: Math.max(0, database - known) }, audio: await audioTotals(db) }
}

/** The audiobooks' bytes, as their rows record them, and the free space on their disk: no walk through the folder. */
async function audioTotals(db: Db): Promise<StorageTotals['audio']> {
  const root = await audiobooksDir()
  if (!root) return null
  const [row] = await db<{ bytes: string }[]>`select coalesce(sum(audio_bytes), 0)::text as bytes from user_books`
  const free = await freeBytes(root).catch((error: unknown) => {
    logError('system overview: audiobooks’ free space', error)
    return null
  })
  return { bytes: Number(row?.bytes ?? 0), free }
}

/** `count`'s answer, or null after logging why it failed, so one group's failure leaves the others shown. */
async function orNull<T>(what: string, count: () => Promise<T>): Promise<T | null> {
  try {
    return await count()
  } catch (error) {
    logError(`system overview: ${what}`, error)
    return null
  }
}

/**
 * The site's totals for the System page: its readers, library, storage and requests, and its backups as the
 * backup job reports them. Never one reader's: no name, title or
 * reading. The groups run one after another, so the page holds one of the pool's connections at a time, and each query
 * is bounded by the pool's statement timeout. Only the small tables are counted, never chapters, pages or the activity
 * log; storage reads file sizes.
 */
export async function serverOverview(db: Db): Promise<ServerOverview> {
  const readers = await orNull('readers', () => readerTotals(db))
  const library = await orNull('library', () => libraryTotals(db))
  const storage = await orNull('storage', () => storageTotals(db))
  const requests = await orNull('requests', () => requestTotals(db))
  const backups = await readBackups(getConfig().backupStatusDir)
  return { readers, library, storage, requests, backups }
}
