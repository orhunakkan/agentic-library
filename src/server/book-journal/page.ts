import '@tanstack/react-start/server-only'
import type { JournalBookSummary, JournalPageState } from '~/shared/book-journal/contract'
import { dayIn } from '~/shared/reading-stats/days'
import { labelRows, labelsFor, openBook } from '../books/book.ts'
import { refFor } from '../books/ref.ts'
import { zoneOf } from '../reading-stats/read.ts'
import { signedInRead } from '../signed-in.ts'
import { getBookNote, journalBooks, listEntries } from './store.ts'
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
      const label = opened
        ? { title: opened.title, author: opened.author, removed: false, href: opened.href }
        : note || entries.length
          ? (await labelsFor(db, userId, [ref])).get(slug)
          : undefined
      if (!label) return { kind: 'not_found' }
      return {
        kind: 'book',
        book: { slug, title: label.title, author: label.author, removed: label.removed, href: label.href },
        note: note && { text: note.body, updatedAt: note.updatedAt.toISOString() },
        entries: entries.map(toEntryView),
        today: dayIn(now, zone),
      }
    },
    { signedOut: { kind: 'signed_out' }, unavailable: { kind: 'unavailable' } },
  )
}
