import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import {
  isEntryView,
  JOURNAL_ENTRIES_PATH,
  type JournalEntryCreate,
  type JournalEntryView,
} from '~/shared/book-journal/contract'

/** Why an entry wasn't added or changed: `quota-book` and `quota-user` are the caps, as for highlights. */
export type JournalProblem = Exclude<AnswerProblem, 'stale'>

/** The entry in an answer from the server; undefined when the answer has none of the right shape. */
const entryOf = (body: Record<string, unknown>) => (isEntryView(body.entry) ? body.entry : undefined)

/** Adds an entry to the reader's journal of a book: one JSON call any feature can make, such as saving an answer. */
export function addJournalEntry(request: JournalEntryCreate): Promise<ChangeResult<JournalEntryView, JournalProblem>> {
  return postChange(JOURNAL_ENTRIES_PATH, request, entryOf)
}
