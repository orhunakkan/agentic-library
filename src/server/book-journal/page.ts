import '@tanstack/react-start/server-only'
import {
  type JournalBookSummary,
  type JournalPageState,
  type JournalSummaryState,
  latestEntryDay,
  SUMMARY_ENTRIES,
  SUMMARY_NOTE_MAX,
} from '~/shared/book-journal/contract'
import { dayIn } from '~/shared/reading-stats/days'
import { type Book, type BookLabel, labelRows, labelsFor, openBook } from '../books/book.ts'
import { type BookRef, refFor } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { zoneOf } from '../reading-stats/read.ts'
import { signedInRead } from '../signed-in.ts'
import { countEntries, getBookNote, journalBooks, listEntries } from './store.ts'
import { toEntryView } from './view.ts'

/**
 * The Journal page for the signed-in reader: with no book, every book they have a note or entries on; with a book,
 * its note and entries. A book they can't open is shown only while they have something on it, as a catalogue book
 * removed from the library keeps its journal.
 */
export function journalPageState(request: Request, slug?: string, now = new Date()): Promise<JournalPageState> {
  return signedInRead(
    request,
    'journal page',
    async ({ session, db }): Promise<JournalPageState> => {
      const { userId } = session
      if (slug === undefined) {
        const [labelled, zone] = await Promise.all([
          journalBooks(db, userId).then((rows) => labelRows(db, userId, rows, (row) => row.book)),
          zoneOf(db, userId),
        ])
        const books = labelled.map(
          ({ row, slug: book, label }): JournalBookSummary => ({
            slug: book,
            title: label.title,
            author: label.author,
            removed: label.removed,
            entries: row.entries,
            hasNote: row.hasNote,
            updatedAt: row.updatedAt.toISOString(),
          }),
        )
        return { kind: 'all', books, zone }
      }
      const ref = refFor(slug)
      const [opened, note, entries, zone] = await Promise.all([
        openBook(db, userId, slug),
        getBookNote(db, userId, ref),
        listEntries(db, userId, ref),
        zoneOf(db, userId),
      ])
      const label = await bookLabelFor(db, userId, slug, ref, opened, Boolean(note || entries.length))
      if (!label) return { kind: 'not_found' }
      return {
        kind: 'book',
        book: { slug, title: label.title, author: label.author, removed: label.removed, href: label.href },
        note: note && { text: note.body, updatedAt: note.updatedAt.toISOString() },
        entries: entries.map(toEntryView),
        today: dayIn(now, zone),
        latest: [dayIn(new Date(now.getTime() + 86_400_000), zone), latestEntryDay(now)].sort()[0] as string,
      }
    },
    { signedOut: { kind: 'signed_out' }, unavailable: { kind: 'unavailable' } },
  )
}

/** The book's heading on its journal page: from the opened book, or looked up only when a journal exists. */
async function bookLabelFor(
  db: Db,
  userId: number,
  slug: string,
  ref: BookRef,
  opened: Book | null,
  hasJournal: boolean,
): Promise<BookLabel | undefined> {
  if (opened) return { title: opened.title, author: opened.author, removed: false, href: opened.href }
  if (!hasJournal) return undefined
  return (await labelsFor(db, userId, [ref])).get(slug)
}

/** The start of a note, at most `SUMMARY_NOTE_MAX` characters, never splitting one. */
function noteStart(body: string): string {
  const characters = [...body]
  return characters.length > SUMMARY_NOTE_MAX ? `${characters.slice(0, SUMMARY_NOTE_MAX).join('')}…` : body
}

/** "Your journal" on a book's page: the start of the reader's note and their newest entries; hidden signed out. */
export function journalSummaryState(request: Request, slug: string): Promise<JournalSummaryState> {
  return signedInRead(
    request,
    'journal summary',
    async ({ session, db }): Promise<JournalSummaryState> => {
      const ref = refFor(slug)
      const [note, entries, total] = await Promise.all([
        getBookNote(db, session.userId, ref),
        listEntries(db, session.userId, ref, SUMMARY_ENTRIES),
        countEntries(db, session.userId, ref),
      ])
      return { state: 'ready', note: note && noteStart(note.body), entries: entries.map(toEntryView), total }
    },
    { signedOut: { state: 'hidden' } },
  )
}
