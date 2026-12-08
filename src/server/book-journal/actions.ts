import '@tanstack/react-start/server-only'
import {
  type JournalErrorAnswer,
  type JournalErrorCode,
  parseEntryChange,
  parseEntryCreate,
} from '~/shared/book-journal/contract'
import { MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { dayIn } from '~/shared/reading-stats/days'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { zoneOf } from '../reading-stats/read.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { addEntry, deleteEntry, updateEntry } from './store.ts'
import { toEntryView } from './view.ts'

/** An entry and its question at their longest, four bytes a character, with room for the JSON around them. */
const MAX_BODY_BYTES = 48 * 1024

const journal = signedInEndpoints<JournalErrorCode, JournalErrorAnswer>({ maxBytes: MAX_BODY_BYTES })
const { fail } = journal

/** Adds an entry to a book the reader can open, text or audio; its day is today in the reader's zone unless given. */
export const handleEntryCreate = (request: Request, now = new Date()) =>
  journal.post(
    request,
    { log: 'journal entry create', parse: (value) => parseEntryCreate(value, now) },
    async ({ session, db, input }) => {
      const { userId } = session
      const book = await openBook(db, userId, input.book)
      if (!book) return fail(404, 'not_found')
      const source = input.source ?? 'mine'
      const result = await addEntry(db, userId, book.ref, {
        day: input.day ?? dayIn(now, await zoneOf(db, userId)),
        body: input.text,
        source,
        question: input.question ?? null,
      })
      if (result === 'missing') return fail(404, 'not_found')
      if (result === 'limit-book') return fail(409, 'quota', { scope: 'book', max: MAX_ENTRIES_PER_BOOK })
      if (result === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_ENTRIES_PER_USER })
      return noStoreJson(201, { entry: toEntryView(result.row) })
    },
  )

/** Changes or deletes one of the reader's entries; anyone else's is not found. */
export const handleEntryChange = (request: Request, id: string, now = new Date()) =>
  journal.post(
    request,
    {
      log: 'journal entry change',
      before: () => (isUuid(id) ? undefined : fail(404, 'not_found')),
      parse: (value) => parseEntryChange(value, now),
    },
    async ({ session, db, input }) => {
      if ('delete' in input) {
        return (await deleteEntry(db, session.userId, id))
          ? noStoreJson(200, { deleted: true })
          : fail(404, 'not_found')
      }
      const row = await updateEntry(db, session.userId, id, { day: input.day, body: input.text })
      return row ? noStoreJson(200, { entry: toEntryView(row) }) : fail(404, 'not_found')
    },
  )
