import type { JournalEntryView } from '~/shared/book-journal/contract'
import { slugOf } from '../books/ref.ts'
import type { EntryRow } from './store.ts'

export const toEntryView = (row: EntryRow): JournalEntryView => ({
  id: row.id,
  book: slugOf(row.book),
  day: row.day,
  text: row.body,
  source: row.source,
  question: row.question,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
