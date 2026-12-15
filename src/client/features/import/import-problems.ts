import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatCount, formatDate, formatNumber } from '~/shared/i18n/intl-format'
import type { ChapterProblem, ImportFileProblem } from '~/shared/import/draft'
import { IMPORTS_PER_HOUR, MAX_CHAPTERS, MAX_SOURCE_BYTES, MB } from '~/shared/import/limits'
import type { ImportProblem, Refusal } from './import-client'
import type { PrivateBookResult } from './private-book-save'

/** A moment as a 24-hour clock time such as 14:05 on an English page, in the page's locale and the device's zone. */
export const clockTime = (at: string, locale: string) => formatDate(locale, at, { hour: '2-digit', minute: '2-digit' })

/** A count as the page's locale writes it, such as 1,234 on an English page. */
export const countText = (count: number, locale: string) => formatNumber(locale, count)

/** What a reader at the book limit is told, whether they pick a book or an audiobook, written for `locale`. */
export function bookQuotaText(max: number, locale: string): MessageDescriptor {
  const most = formatCount(locale, max)
  return msg`Your library holds up to ${plural(max, { one: `${most} book`, other: `${most} books` })}. Delete one to import another.`
}

const megabytes = MAX_SOURCE_BYTES / MB

/** What a reader is told about a book file over the importer's size limit, whether chosen or shared. */
export const SOURCE_TOO_LARGE = msg`The file is larger than ${megabytes} MB.`

/** What a reader is told about a file that couldn't be read for a reason the reader can't act on. */
export const READ_FAILED = msg`This file couldn’t be read.`

/** What a reader is told when a PDF couldn't be read again with their corrections. */
export const REREAD_FAILED = msg`This file couldn’t be read again.`

/** What a reader is told when a file shared to Folio was swept, or already taken, before the importer opened it. */
export const SHARED_FILE_GONE = msg`That shared file is no longer here. Share it again, or choose it below.`

/** What a reader is told about a file the importer doesn't read. */
export const UNKNOWN_FILE = msg`Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.`

/** For a quota refusal that doesn't name its limit, which the server always does. */
const LIBRARY_FULL = msg`Your library is full. Delete a book to import another.`

const FAILED_TEXT = msg`Something went wrong while saving. Try again in a few minutes.`

const INTERRUPTED = msg`The import was interrupted. Try again.`

const books = IMPORTS_PER_HOUR

/** The hourly import limit, with the time the server says it lets the next import through, when it says one. */
function rateText(retryAt: string | undefined, locale: string): MessageDescriptor {
  if (!retryAt) return msg`You’ve imported ${books} books in the last hour. Try again later.`
  const time = clockTime(retryAt, locale)
  return msg`You’ve imported ${books} books in the last hour. Try again after ${time}.`
}

export const IMPORT_PROBLEM_TEXT: Record<Exclude<ImportProblem, 'quota' | 'rate'>, MessageDescriptor> & {
  rate: typeof rateText
} = {
  'quota-user': msg`This book’s pictures no longer fit the room left in your library. Choose the file again to review it.`,
  rate: rateText,
  'book-too-large': msg`This book is over 8 MB of text, the most a book can hold. Drop some chapters and try again.`,
  'request-too-large': msg`A chapter is too long to upload. Drop it, or merge less into it, and try again.`,
  'too-long': msg`Part of this book is longer than the importer allows. Drop the chapter it is in and try again.`,
  empty: msg`A chapter has no text the reader can show. Drop it and try again.`,
  invalid: msg`The book couldn’t be saved as it is. Check the title, author and language, then try again.`,
  'signed-out': msg`You’ve been signed out. Sign in again, then import the book again.`,
  'not-found': INTERRUPTED,
  incomplete: INTERRUPTED,
  /** Only an article is held to the article text cap, and the article form says so itself. */
  'article-too-large': FAILED_TEXT,
  failed: FAILED_TEXT,
}

export const SAVE_FAILED = IMPORT_PROBLEM_TEXT.failed

export const PICTURE_FAILED = msg`A picture couldn’t be saved, so the book wasn’t imported. Try again, or tell the owner if it keeps happening.`

export const BAD_ISBN = msg`Not a valid ISBN.`

const maxChapters = MAX_CHAPTERS

const CHECK_TEXT: Record<ChapterProblem, MessageDescriptor> = {
  none: msg`Keep at least one chapter.`,
  'too-many': msg`A book can have at most ${maxChapters} chapters. Merge some first.`,
  oversized: IMPORT_PROBLEM_TEXT['request-too-large'],
}

export type ImportSaveFailure =
  | { ok: false; problem: ChapterProblem }
  | Exclude<PrivateBookResult<Refusal<ImportProblem>>, { ok: true }>

function problemText(
  problem: ImportProblem,
  refusal: { max?: number; retryAt?: string },
  locale: string,
): MessageDescriptor {
  if (problem === 'quota') return refusal.max === undefined ? LIBRARY_FULL : bookQuotaText(refusal.max, locale)
  if (problem === 'rate') return rateText(refusal.retryAt, locale)
  return IMPORT_PROBLEM_TEXT[problem] ?? SAVE_FAILED
}

/** Why a book couldn't be saved; `locale` writes the time the hourly limit lets the next import through. */
export function importSaveText(failure: ImportSaveFailure, locale: string): MessageDescriptor {
  if (!('at' in failure)) return CHECK_TEXT[failure.problem]
  if (failure.at === 'start') return problemText(failure.refused.problem, failure.refused, locale)
  if (failure.at === 'picture') return PICTURE_FAILED
  return problemText(failure.problem, {}, locale)
}

/** Why a file couldn't be read, as the importer's reading code says it; `locale` writes its numbers. */
export function importFileText(problem: ImportFileProblem, locale: string): MessageDescriptor {
  switch (problem.code) {
    case 'unknown-file':
      return UNKNOWN_FILE
    case 'too-large': {
      const size = countText(problem.megabytes, locale)
      return msg`The file is larger than ${size} MB.`
    }
    case 'epub-too-large': {
      const size = countText(problem.megabytes, locale)
      return msg`This EPUB is larger than ${size} MB, not counting its narration.`
    }
    case 'zip64':
      return msg`This EPUB is too large to read (over 4 GB).`
    case 'no-text':
      return msg`No text was found in this file.`
    case 'unreadable': {
      /** The reading library's own words, in English, ended with a full stop unless they end a sentence. */
      const reason = /[.?!]$/.test(problem.reason) ? problem.reason : `${problem.reason}.`
      return msg`This file couldn’t be read: ${reason}`
    }
    case 'drm':
      return msg`This Kindle book is locked with DRM, so Folio can’t read it. Only DRM-free files can be imported.`
    case 'pdf-scanned':
      return msg`This PDF is scanned pages with no text in it. Folio can’t read those yet.`
    case 'pdf-password':
      return msg`This PDF is protected by a password. Open it in a PDF app, save a copy without the password, and try that.`
    case 'pdf-too-long': {
      const pages = countText(problem.pages, locale)
      return msg`This PDF has more than ${pages} pages.`
    }
    case 'pdf-closed':
      return msg`This PDF has been closed. Choose the file again.`
  }
}
