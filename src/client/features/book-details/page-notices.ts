/** A notice shown at the top of a private book's page, after one of its forms posted back. */
export interface PageNotice {
  kind: 'success' | 'error'
  text: string
  testId: string
}

const STATUSES = ['imported', 'saved', 'cover-removed', 'paired', 'unpaired', 'chapters-saved'] as const
const ERRORS = ['invalid', 'invalid-isbn', 'too-long', 'missing', 'not-ebook', 'taken', 'unavailable'] as const
const COVER_PROBLEMS = ['type', 'small', 'large', 'unavailable'] as const

/** What a form's redirect back to the page says happened, in its query string. */
export interface BookSearch {
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
  cover?: (typeof COVER_PROBLEMS)[number]
  /** `chapters` opens the audiobook's chapter match editor, which is rendered only when asked for. */
  edit?: 'chapters'
}

/** Keeps the query's `status`, `error`, `cover` and `edit` only when each is one the page knows, and drops the rest. */
export const bookSearch = (search: Record<string, unknown>): BookSearch => ({
  status: STATUSES.find((s) => s === search.status),
  error: ERRORS.find((e) => e === search.error),
  cover: COVER_PROBLEMS.find((c) => c === search.cover),
  edit: search.edit === 'chapters' ? 'chapters' : undefined,
})

const STATUS_TEXT: Record<NonNullable<BookSearch['status']>, string> = {
  imported: 'Book imported. It’s on your shelf.',
  saved: 'Details saved.',
  'cover-removed': 'The generated cover is back.',
  paired: 'Paired. Each book’s page now links to the other.',
  unpaired: 'Unpaired. The two books are separate again.',
  'chapters-saved': 'Chapter matches saved.',
}

const ERROR_TEXT: Record<NonNullable<BookSearch['error']>, string> = {
  invalid: 'Those details couldn’t be saved. Check the title and author, then try again.',
  'invalid-isbn': 'That ISBN isn’t valid. Check it, or leave it empty.',
  'too-long': 'The description is over 4,000 characters. Shorten it, then save again.',
  missing: 'That book wasn’t found. It may have been deleted already.',
  'not-ebook': 'That book can’t be paired. Choose one of your own ebooks that has finished importing, not an article.',
  taken: 'That ebook is already paired with another audiobook. Unpair it there first.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

const COVER_TEXT: Record<NonNullable<BookSearch['cover']>, string> = {
  type: 'the image couldn’t be read',
  small: 'the image is too small',
  large: 'the image is too large',
  unavailable: 'it couldn’t be saved',
}

/** The notices for `search`, in the order the page shows them: what happened, then the cover, then what failed. */
export function noticesFor(search: BookSearch, audio: boolean): PageNotice[] {
  const notices: PageNotice[] = []
  const area = audio ? 'private-audiobook' : 'private-book'
  if (search.status === 'imported' && audio)
    notices.push({ kind: 'success', text: 'Audiobook imported. It’s on your shelf.', testId: `${area}-imported` })
  else if (search.status)
    notices.push({ kind: 'success', text: STATUS_TEXT[search.status], testId: `${area}-${search.status}` })
  if (search.cover)
    notices.push({
      kind: 'error',
      text: `The book was imported without its cover: ${COVER_TEXT[search.cover]}.`,
      testId: `${area}-cover-error`,
    })
  if (search.error) notices.push({ kind: 'error', text: ERROR_TEXT[search.error], testId: `${area}-error` })
  return notices
}
