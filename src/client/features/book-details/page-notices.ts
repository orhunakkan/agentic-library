import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatList } from '~/shared/i18n/intl-format'
import { FILLED_FIELDS, type FilledField } from '~/shared/import/details'
import { DESCRIPTION_MAX } from '~/shared/import/limits'
import { isInt } from '~/shared/lib/json-shape'

/** A notice shown at the top of a private book's page, after one of its forms posted back. */
export interface PageNotice {
  kind: 'success' | 'error'
  message: MessageDescriptor
  testId: string
}

const STATUSES = [
  'imported',
  'saved',
  'cover-removed',
  'paired',
  'unpaired',
  'chapters-saved',
  'transcribing',
  'transcript-stopped',
  'transcript-deleted',
  'transcript-matched',
  'offer-used',
  'offer-dismissed',
] as const
const ERRORS = [
  'invalid',
  'invalid-isbn',
  'too-long',
  'missing',
  'not-ebook',
  'taken',
  'transcript-changed',
  'transcript-exists',
  'transcript-narrated',
  'transcript-too-long',
  'transcript-no-source',
  'transcript-limit',
  'offer-gone',
  'unavailable',
] as const
const COVER_PROBLEMS = ['type', 'small', 'large', 'unavailable'] as const

/** What a form's redirect back to the page says happened, in its query string. */
export interface BookSearch {
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
  cover?: (typeof COVER_PROBLEMS)[number]
  /** What an import filled in from the book's ISBN, in the page's order, such as `cover,year`. */
  filled?: string
  /** `chapters` opens the audiobook's chapter match editor, which is rendered only when asked for. */
  edit?: 'chapters'
  /** The audio chapter and the second in it that Listen starts at, from a link to a place in an audiobook. */
  listen?: number
  at?: number
}

const filledFields = (text: unknown): FilledField[] => {
  const named = typeof text === 'string' ? text.split(',') : []
  return FILLED_FIELDS.filter((field) => named.includes(field))
}

/** A place to listen from: both a chapter and a second, or neither. */
const listenFrom = ({ listen, at }: Record<string, unknown>) =>
  isInt(listen, 1, 9999) && isInt(at, 0, 999_999) ? { listen, at } : { listen: undefined, at: undefined }

/**
 * Keeps the query's `status`, `error`, `cover`, `filled`, `edit` and place to listen from only when each is one the
 * page knows, and drops the rest.
 */
export const bookSearch = (search: Record<string, unknown>): BookSearch => ({
  status: STATUSES.find((s) => s === search.status),
  error: ERRORS.find((e) => e === search.error),
  cover: COVER_PROBLEMS.find((c) => c === search.cover),
  filled: filledFields(search.filled).join(',') || undefined,
  edit: search.edit === 'chapters' ? 'chapters' : undefined,
  ...listenFrom(search),
})

/** What came of an offered match, which My books says too. */
export const OFFER_USED = msg`Details added.`
export const OFFER_DISMISSED = msg`Folio won’t offer that match again.`
export const OFFER_GONE = msg`That match isn’t offered any more.`

const STATUS_MESSAGES: Record<NonNullable<BookSearch['status']>, MessageDescriptor> = {
  imported: msg`Book imported. It’s on your shelf.`,
  saved: msg`Details saved.`,
  'cover-removed': msg`The generated cover is back.`,
  paired: msg`Paired. Each book’s page now links to the other.`,
  unpaired: msg`Unpaired. The two books are separate again.`,
  'chapters-saved': msg`Chapter matches saved.`,
  transcribing: msg`Transcribing the audiobook. It goes on when you leave this page.`,
  'transcript-stopped': msg`Stopped. What is transcribed is kept, so you can continue later.`,
  'transcript-deleted': msg`Transcript deleted, with the sentence marks made from it.`,
  'transcript-matched': msg`The ebook’s sentences were looked for in the transcript again.`,
  'offer-used': OFFER_USED,
  'offer-dismissed': OFFER_DISMISSED,
}

const ERROR_MESSAGES: Record<NonNullable<BookSearch['error']>, MessageDescriptor> = {
  invalid: msg`Those details couldn’t be saved. Check the title and author, then try again.`,
  'invalid-isbn': msg`That ISBN isn’t valid. Check it, or leave it empty.`,
  'too-long': msg`${plural(DESCRIPTION_MAX, { other: 'The description is over # characters. Shorten it, then save again.' })}`,
  missing: msg`That book wasn’t found. It may have been deleted already.`,
  'not-ebook': msg`That book can’t be paired. Choose one of your own ebooks that has finished importing, not an article.`,
  taken: msg`That ebook is already paired with another audiobook. Unpair it there first.`,
  'transcript-changed': msg`The transcript had already changed, so nothing was done. This is how it stands now.`,
  'transcript-exists': msg`This audiobook already has a transcript. Delete it first to make another.`,
  'transcript-narrated': msg`This audiobook came with its own timings, so it needs no transcript.`,
  'transcript-too-long': msg`This audiobook is too long to transcribe. The most is 60 hours.`,
  'transcript-no-source': msg`What you chose to transcribe with isn’t set up. Choose another way, or add your OpenAI key first.`,
  'transcript-limit': msg`You’ve started as many transcripts as a day allows. Try again tomorrow.`,
  'offer-gone': OFFER_GONE,
  unavailable: msg`Something went wrong. Try again in a few minutes.`,
}

const COVER_MESSAGES: Record<NonNullable<BookSearch['cover']>, MessageDescriptor> = {
  type: msg`The book was imported without its cover: the image couldn’t be read.`,
  small: msg`The book was imported without its cover: the image is too small.`,
  large: msg`The book was imported without its cover: the image is too large.`,
  unavailable: msg`The book was imported without its cover: it couldn’t be saved.`,
}

const FILLED_NAMES: Record<FilledField, MessageDescriptor> = {
  cover: msg`a cover`,
  description: msg`a description`,
  year: msg`the year`,
  publisher: msg`the publisher`,
  series: msg`the series`,
}

/** The fields' names as a list in the page's language: "a cover, a description and the year". */
export const filledList = (fields: readonly FilledField[], i18n: I18n): string =>
  formatList(
    i18n.locale,
    fields.map((field) => i18n._(FILLED_NAMES[field])),
    { type: 'conjunction' },
  )

/** What an import filled in from the ISBN. It names no source: Cover and details says where a cover came from. */
function filledMessage(fields: readonly FilledField[], i18n: I18n): MessageDescriptor {
  const list = filledList(fields, i18n)
  return msg`${plural(fields.length, {
    one: `Added ${list} from the book’s ISBN. Change it under Cover and details.`,
    other: `Added ${list} from the book’s ISBN. Change them under Cover and details.`,
  })}`
}

/**
 * The notices for `search`, in the order the page shows them: what happened, then what was filled in, then the cover,
 * then what failed. `i18n` is the page's, which joins the names of what was filled in as its language does.
 */
export function noticesFor(search: BookSearch, audio: boolean, i18n: I18n): PageNotice[] {
  const notices: PageNotice[] = []
  const area = audio ? 'private-audiobook' : 'private-book'
  if (search.status === 'imported' && audio)
    notices.push({ kind: 'success', message: msg`Audiobook imported. It’s on your shelf.`, testId: `${area}-imported` })
  else if (search.status)
    notices.push({ kind: 'success', message: STATUS_MESSAGES[search.status], testId: `${area}-${search.status}` })
  const filled = filledFields(search.filled)
  if (search.status === 'imported' && filled.length)
    notices.push({ kind: 'success', message: filledMessage(filled, i18n), testId: 'book-details-filled' })
  /** A cover added from the ISBN took the place of the one that was left out, so that is no longer a problem. */
  if (search.cover && !filled.includes('cover'))
    notices.push({ kind: 'error', message: COVER_MESSAGES[search.cover], testId: `${area}-cover-error` })
  if (search.error) notices.push({ kind: 'error', message: ERROR_MESSAGES[search.error], testId: `${area}-error` })
  return notices
}
