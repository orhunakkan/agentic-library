import '@tanstack/react-start/server-only'
import {
  bookNoteText,
  entryText,
  isEntryDay,
  type JournalErrorAnswer,
  type JournalErrorCode,
  parseEntryChange,
  parseEntryCreate,
} from '~/shared/book-journal/contract'
import { MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { isOneOf } from '~/shared/lib/json-shape'
import { dayIn } from '~/shared/reading-stats/days'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson, seeOther } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { type BookRef, refFor } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { zoneOf } from '../reading-stats/read.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { addEntry, deleteBookNote, deleteEntry, getBookNote, saveBookNote, updateEntry } from './store.ts'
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

const PAGE = '/account/journal'

/**
 * A book note at its longest, URL-encoded as a plain form posts it: up to 12 bytes a character (an emoji), so a full
 * note in any script fits, with room for the other fields.
 */
const MAX_FORM_BYTES = 256 * 1024

type FormStatus = 'note-saved' | 'added' | 'saved' | 'deleted'
const FORM_ERRORS = ['invalid', 'quota', 'missing', 'unavailable'] as const
type FormError = (typeof FORM_ERRORS)[number]

/** Back to one book's journal with what came of the form; with no book, to the main page. */
function backTo(book: string | null, answer: { status: FormStatus } | { error: FormError }): Response {
  const query = new URLSearchParams({ ...(book ? { book } : {}), ...answer })
  return seeOther(`${PAGE}?${query}`)
}

const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : null
}

/** A day from a form's date field: undefined when it was left empty, null when it isn't a day an entry can be about. */
function formDay(form: FormData, now: Date): string | undefined | null {
  const day = field(form, 'day')
  if (!day) return undefined
  return isEntryDay(day, now) ? day : null
}

/** Reads and validates the text and optional day of a journal entry form; null when either is invalid. */
function parseEntryFields(form: FormData, now: Date): { body: string; day: string | undefined } | null {
  const body = entryText(field(form, 'text'))
  const day = formDay(form, now)
  return body === null || day === null ? null : { body, day }
}

/**
 * Saves the reader's note on a book; empty text deletes it. A new note needs a book the reader can open, but a note
 * already on a book removed from the library can still be changed.
 */
async function saveNote(
  db: Db,
  userId: number,
  slug: string,
  ref: BookRef,
  text: string,
): Promise<FormStatus | FormError> {
  const body = bookNoteText(text)
  if (body === null) return 'invalid'
  if (!body) {
    await deleteBookNote(db, userId, ref)
    return 'note-saved'
  }
  const kept = (await openBook(db, userId, slug)) !== null || (await getBookNote(db, userId, ref)) !== null
  if (!kept) return 'missing'
  return (await saveBookNote(db, userId, ref, body)) === 'missing' ? 'missing' : 'note-saved'
}

async function addJournalEntry(
  db: Pool,
  userId: number,
  book: string,
  form: FormData,
  now: Date,
): Promise<FormStatus | FormError> {
  const fields = parseEntryFields(form, now)
  if (!fields) return 'invalid'
  const opened = await openBook(db, userId, book)
  if (!opened) return 'missing'
  const result = await addEntry(db, userId, opened.ref, {
    day: fields.day ?? dayIn(now, await zoneOf(db, userId)),
    body: fields.body,
    source: 'mine',
    question: null,
  })
  if (result === 'missing') return 'missing'
  return typeof result === 'string' ? 'quota' : 'added'
}

async function editJournalEntry(
  db: Db,
  userId: number,
  id: string | null,
  form: FormData,
  now: Date,
): Promise<FormStatus | FormError> {
  if (!id || !isUuid(id)) return 'missing'
  const fields = parseEntryFields(form, now)
  if (!fields) return 'invalid'
  return (await updateEntry(db, userId, id, fields)) ? 'saved' : 'missing'
}

/** The Journal page's plain POST forms, so the whole page works without JavaScript. */
export const handleJournalForm = (request: Request, now = new Date()) =>
  signedInForm(
    request,
    {
      log: 'journal form',
      next: PAGE,
      maxBytes: MAX_FORM_BYTES,
      failed: (form) => {
        const book = field(form, 'book')
        return backTo(isBookSlug(book) ? book : null, { error: 'unavailable' })
      },
    },
    async ({ session, db, form }) => {
      const { userId } = session
      const book = field(form, 'book')
      if (!isBookSlug(book)) return backTo(null, { error: 'invalid' })
      const ref = refFor(book)
      const answer = (outcome: FormStatus | FormError) =>
        backTo(book, isOneOf(outcome, FORM_ERRORS) ? { error: outcome } : { status: outcome })
      const intent = field(form, 'intent')
      switch (intent) {
        case 'save-note': {
          const text = field(form, 'text')
          return answer(text === null ? 'invalid' : await saveNote(db, userId, book, ref, text))
        }
        case 'add-entry':
          return answer(await addJournalEntry(db, userId, book, form, now))
        case 'edit-entry':
          return answer(await editJournalEntry(db, userId, field(form, 'id'), form, now))
        case 'delete-entry': {
          const id = field(form, 'id')
          return answer(id && isUuid(id) && (await deleteEntry(db, userId, id)) ? 'deleted' : 'missing')
        }
        default:
          return answer('invalid')
      }
    },
  )
