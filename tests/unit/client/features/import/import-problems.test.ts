import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  BAD_ISBN,
  bookQuotaText as bookQuotaMessage,
  clockTime,
  IMPORT_PROBLEM_TEXT as IMPORT_PROBLEMS,
  importFileText,
  importSaveText as importSaveMessage,
  PICTURE_FAILED as PICTURE_FAILED_MESSAGE,
  READ_FAILED,
  REREAD_FAILED,
  SAVE_FAILED as SAVE_FAILED_MESSAGE,
  SHARED_FILE_GONE,
  SOURCE_TOO_LARGE,
  UNKNOWN_FILE,
} from '~/client/features/import/import-problems'
import type { ImportFileProblem } from '~/shared/import/draft'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const en = (message: MessageDescriptor) => english._(message)
const bookQuotaText = (max: number) => en(bookQuotaMessage(max, 'en'))
const importSaveText = (failure: Parameters<typeof importSaveMessage>[0]) => en(importSaveMessage(failure, 'en'))
const SAVE_FAILED = en(SAVE_FAILED_MESSAGE)
const PICTURE_FAILED = en(PICTURE_FAILED_MESSAGE)
const { rate, ...plain } = IMPORT_PROBLEMS
const IMPORT_PROBLEM_TEXT = {
  ...(Object.fromEntries(Object.entries(plain).map(([code, message]) => [code, en(message)])) as Record<
    keyof typeof plain,
    string
  >),
  rate: (retryAt?: string) => en(rate(retryAt, 'en')),
}

describe('the importer’s save problems', () => {
  it('says the book limit it is given, and the hourly limit, with their numbers', () => {
    expect(bookQuotaText(25)).toBe('Your library holds up to 25 books. Delete one to import another.')
    expect(bookQuotaText(1)).toBe('Your library holds up to 1 book. Delete one to import another.')
    expect(bookQuotaText(1000)).toBe('Your library holds up to 1000 books. Delete one to import another.')
    expect(IMPORT_PROBLEM_TEXT.rate()).toBe('You’ve imported 10 books in the last hour. Try again later.')
  })

  it('says when the hourly limit lets the next import through, when the server named the time', () => {
    const at = '2026-12-04T14:32:00.000Z'
    expect(IMPORT_PROBLEM_TEXT.rate(at)).toBe(
      `You’ve imported 10 books in the last hour. Try again after ${clockTime(at, 'en')}.`,
    )
    expect(importSaveText({ ok: false, at: 'start', refused: { ok: false, problem: 'rate', retryAt: at } })).toBe(
      IMPORT_PROBLEM_TEXT.rate(at),
    )
  })

  it('says every other problem in plain words', () => {
    expect(IMPORT_PROBLEM_TEXT).toMatchObject({
      'quota-user':
        'This book’s pictures no longer fit the room left in your library. Choose the file again to review it.',
      'book-too-large': 'This book is over 8 MB of text, the most a book can hold. Drop some chapters and try again.',
      'request-too-large': 'A chapter is too long to upload. Drop it, or merge less into it, and try again.',
      'too-long': 'Part of this book is longer than the importer allows. Drop the chapter it is in and try again.',
      empty: 'A chapter has no text the reader can show. Drop it and try again.',
      invalid: 'The book couldn’t be saved as it is. Check the title, author and language, then try again.',
      'signed-out': 'You’ve been signed out. Sign in again, then import the book again.',
      'not-found': 'The import was interrupted. Try again.',
      incomplete: 'The import was interrupted. Try again.',
      'article-too-large': 'Something went wrong while saving. Try again in a few minutes.',
      failed: 'Something went wrong while saving. Try again in a few minutes.',
    })
    expect(Object.keys(IMPORT_PROBLEMS)).toHaveLength(12)
  })

  it('falls back to the general failure, and names a refused picture', () => {
    expect(SAVE_FAILED).toBe('Something went wrong while saving. Try again in a few minutes.')
    expect(PICTURE_FAILED).toBe(
      'A picture couldn’t be saved, so the book wasn’t imported. Try again, or tell the owner if it keeps happening.',
    )
  })

  it('says why a book can’t be saved before anything is sent', () => {
    expect(importSaveText({ ok: false, problem: 'none' })).toBe('Keep at least one chapter.')
    expect(importSaveText({ ok: false, problem: 'too-many' })).toBe(
      'A book can have at most 1000 chapters. Merge some first.',
    )
    expect(importSaveText({ ok: false, problem: 'oversized' })).toBe(
      'A chapter is too long to upload. Drop it, or merge less into it, and try again.',
    )
    expect(en(BAD_ISBN)).toBe('Not a valid ISBN.')
  })

  it('says what stopped a save, by the step', () => {
    const refused = (problem: string) => ({ ok: false as const, problem: problem as 'rate' })
    expect(importSaveText({ ok: false, at: 'start', refused: refused('rate') })).toBe(IMPORT_PROBLEM_TEXT.rate())
    expect(importSaveText({ ok: false, at: 'start', refused: { ok: false, problem: 'quota', max: 2 } })).toBe(
      'Your library holds up to 2 books. Delete one to import another.',
    )
    expect(importSaveText({ ok: false, at: 'start', refused: refused('quota') })).toBe(
      'Your library is full. Delete a book to import another.',
    )
    expect(importSaveText({ ok: false, at: 'picture', problem: 'type' })).toBe(PICTURE_FAILED)
    expect(importSaveText({ ok: false, at: 'picture', problem: 'failed' })).toBe(PICTURE_FAILED)
    expect(importSaveText({ ok: false, at: 'chapter', problem: 'empty' })).toBe(IMPORT_PROBLEM_TEXT.empty)
    expect(importSaveText({ ok: false, at: 'chapter', problem: 'signed-out' })).toBe(
      'You’ve been signed out. Sign in again, then import the book again.',
    )
    expect(importSaveText({ ok: false, at: 'finish', problem: 'incomplete' })).toBe(
      'The import was interrupted. Try again.',
    )
    expect(importSaveText({ ok: false, at: 'finish', problem: 'failed' })).toBe(SAVE_FAILED)
  })

  it('falls back to the general failure for a code it doesn’t know', () => {
    const unknown = 'teapot' as 'failed'
    expect(importSaveText({ ok: false, at: 'start', refused: { ok: false, problem: unknown } })).toBe(SAVE_FAILED)
    expect(importSaveText({ ok: false, at: 'chapter', problem: unknown })).toBe(SAVE_FAILED)
  })
})

describe('why a file couldn’t be read', () => {
  const said: [ImportFileProblem, string][] = [
    [
      { code: 'unknown-file' },
      'Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.',
    ],
    [{ code: 'too-large', megabytes: 100 }, 'The file is larger than 100 MB.'],
    [{ code: 'epub-too-large', megabytes: 1500 }, 'This EPUB is larger than 1,500 MB, not counting its narration.'],
    [{ code: 'zip64' }, 'This EPUB is too large to read (over 4 GB).'],
    [{ code: 'no-text' }, 'No text was found in this file.'],
    [{ code: 'unreadable', reason: 'bad xref' }, 'This file couldn’t be read: bad xref.'],
    [{ code: 'unreadable', reason: 'Is it a ZIP?' }, 'This file couldn’t be read: Is it a ZIP?'],
    [
      { code: 'drm' },
      'This Kindle book is locked with DRM, so Folio can’t read it. Only DRM-free files can be imported.',
    ],
    [{ code: 'pdf-scanned' }, 'This PDF is scanned pages with no text in it. Folio can’t read those yet.'],
    [
      { code: 'pdf-password' },
      'This PDF is protected by a password. Open it in a PDF app, save a copy without the password, and try that.',
    ],
    [{ code: 'pdf-too-long', pages: 2000 }, 'This PDF has more than 2,000 pages.'],
    [{ code: 'pdf-closed' }, 'This PDF has been closed. Choose the file again.'],
  ]

  it.each(said)('says %o in English as the reading code does', (problem, text) => {
    expect(en(importFileText(problem, 'en'))).toBe(text)
  })

  it('names the picker’s own refusals', () => {
    expect(en(UNKNOWN_FILE)).toBe(
      'Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.',
    )
    expect(en(SOURCE_TOO_LARGE)).toBe('The file is larger than 100 MB.')
    expect(en(READ_FAILED)).toBe('This file couldn’t be read.')
    expect(en(REREAD_FAILED)).toBe('This file couldn’t be read again.')
    expect(en(SHARED_FILE_GONE)).toBe('That shared file is no longer here. Share it again, or choose it below.')
  })
})

describe('the import problems in the pseudo-locale', () => {
  it('leave no English', () => {
    const pseudo = testI18n('en-XA')
    const at = '2026-12-04T14:32:00.000Z'
    const messages = [
      bookQuotaMessage(1, 'en-XA'),
      bookQuotaMessage(25, 'en-XA'),
      ...Object.values(plain),
      rate(undefined, 'en-XA'),
      rate(at, 'en-XA'),
      importSaveMessage({ ok: false, problem: 'none' }, 'en-XA'),
      importSaveMessage({ ok: false, problem: 'too-many' }, 'en-XA'),
      importSaveMessage({ ok: false, at: 'start', refused: { ok: false, problem: 'quota' } }, 'en-XA'),
      PICTURE_FAILED_MESSAGE,
      BAD_ISBN,
      READ_FAILED,
      REREAD_FAILED,
      SHARED_FILE_GONE,
      ...(
        [
          { code: 'unknown-file' },
          { code: 'too-large', megabytes: 100 },
          { code: 'epub-too-large', megabytes: 100 },
          { code: 'zip64' },
          { code: 'no-text' },
          { code: 'unreadable', reason: 'ẃŕóńğ' },
          { code: 'drm' },
          { code: 'pdf-scanned' },
          { code: 'pdf-password' },
          { code: 'pdf-too-long', pages: 2000 },
          { code: 'pdf-closed' },
        ] as const
      ).map((problem) => importFileText(problem, 'en-XA')),
    ]
    expect(untranslatedWords(messages.map((message) => pseudo._(message)))).toEqual([])
  })
})
