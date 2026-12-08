import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import {
  JOURNAL_ENTRIES_PATH,
  type JournalEntryChange,
  type JournalEntryCreate,
  type JournalEntryView,
  journalEntryPath,
} from '~/shared/book-journal/contract'
import { isObject } from '~/shared/lib/json-shape'

/** Why an entry wasn't added or changed: `quota-book` and `quota-user` are the caps, as for highlights. */
export type JournalProblem = Exclude<AnswerProblem, 'stale'>

/** The entry in an answer from the server, which made it from the request. */
const entryOf = (body: Record<string, unknown>) =>
  isObject(body.entry) ? (body.entry as unknown as JournalEntryView) : undefined

/** Adds an entry to the reader's journal of a book: one JSON call any feature can make, such as saving an answer. */
export function addJournalEntry(request: JournalEntryCreate): Promise<ChangeResult<JournalEntryView, JournalProblem>> {
  return postChange(JOURNAL_ENTRIES_PATH, request, entryOf)
}

/** Changes an entry's day or text, answering the entry as it is now, or deletes it, answering `'deleted'`. */
export function changeJournalEntry(
  id: string,
  change: JournalEntryChange,
): Promise<ChangeResult<JournalEntryView | 'deleted', JournalProblem>> {
  return postChange(journalEntryPath(id), change, (body) => (body.deleted === true ? 'deleted' : entryOf(body)))
}
