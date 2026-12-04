import { timeOfDay } from '~/client/lib/format'
import type { ChapterProblem } from '~/shared/import/draft'
import { IMPORTS_PER_HOUR, MAX_CHAPTERS, MAX_SOURCE_BYTES, MB } from '~/shared/import/limits'
import type { ImportProblem, Refusal } from './import-client'
import type { PrivateBookResult } from './private-book-save'

/** What a reader at the book limit is told, whether they pick a book or an audiobook. */
export const bookQuotaText = (max: number) =>
  `Your library holds up to ${max} book${max === 1 ? '' : 's'}. Delete one to import another.`

/** What a reader is told about a book file over the importer's size limit, whether chosen or shared. */
export const SOURCE_TOO_LARGE = `The file is larger than ${MAX_SOURCE_BYTES / MB} MB.`

/** What a reader is told about a file that couldn't be read for a reason the reader can't act on. */
export const READ_FAILED = 'This file couldn’t be read.'

/** What a reader is told when a file shared to Folio was swept, or already taken, before the importer opened it. */
export const SHARED_FILE_GONE = 'That shared file is no longer here. Share it again, or choose it below.'

/** For a quota refusal that doesn't name its limit, which the server always does. */
const LIBRARY_FULL = 'Your library is full. Delete a book to import another.'

const FAILED_TEXT = 'Something went wrong while saving. Try again in a few minutes.'

/** The hourly import limit, with the time the server says it lets the next import through, when it says one. */
const rateText = (retryAt?: string) =>
  `You’ve imported ${IMPORTS_PER_HOUR} books in the last hour. Try again ${retryAt ? `after ${timeOfDay(retryAt)}` : 'later'}.`

export const IMPORT_PROBLEM_TEXT: Record<Exclude<ImportProblem, 'quota' | 'rate'>, string> & {
  rate: typeof rateText
} = {
  'quota-user': 'This book’s pictures no longer fit the room left in your library. Choose the file again to review it.',
  rate: rateText,
  'book-too-large': 'This book is over 8 MB of text, the most a book can hold. Drop some chapters and try again.',
  'request-too-large': 'A chapter is too long to upload. Drop it, or merge less into it, and try again.',
  'too-long': 'Part of this book is longer than the importer allows. Drop the chapter it is in and try again.',
  empty: 'A chapter has no text the reader can show. Drop it and try again.',
  invalid: 'The book couldn’t be saved as it is. Check the title, author and language, then try again.',
  'signed-out': 'You’ve been signed out. Sign in again, then import the book again.',
  'not-found': 'The import was interrupted. Try again.',
  incomplete: 'The import was interrupted. Try again.',
  /** Only an article is held to the article text cap, and the article form says so itself. */
  'article-too-large': FAILED_TEXT,
  failed: FAILED_TEXT,
}

export const SAVE_FAILED = IMPORT_PROBLEM_TEXT.failed

export const PICTURE_FAILED =
  'A picture couldn’t be saved, so the book wasn’t imported. Try again, or tell the owner if it keeps happening.'

export const BAD_ISBN = 'Not a valid ISBN.'

const CHECK_TEXT: Record<ChapterProblem, string> = {
  none: 'Keep at least one chapter.',
  'too-many': `A book can have at most ${MAX_CHAPTERS} chapters. Merge some first.`,
  oversized: IMPORT_PROBLEM_TEXT['request-too-large'],
}

export type ImportSaveFailure =
  | { ok: false; problem: ChapterProblem }
  | Exclude<PrivateBookResult<Refusal<ImportProblem>>, { ok: true }>

function problemText(problem: ImportProblem, refusal: { max?: number; retryAt?: string } = {}): string {
  if (problem === 'quota') return refusal.max === undefined ? LIBRARY_FULL : bookQuotaText(refusal.max)
  if (problem === 'rate') return rateText(refusal.retryAt)
  return IMPORT_PROBLEM_TEXT[problem] ?? SAVE_FAILED
}

export function importSaveText(failure: ImportSaveFailure): string {
  if (!('at' in failure)) return CHECK_TEXT[failure.problem]
  if (failure.at === 'start') return problemText(failure.refused.problem, failure.refused)
  if (failure.at === 'picture') return PICTURE_FAILED
  return problemText(failure.problem)
}
