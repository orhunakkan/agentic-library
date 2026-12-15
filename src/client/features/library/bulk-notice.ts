import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatCount, formatDate } from '~/shared/i18n/intl-format'
import { BOOK_DOWNLOADS_PER_HOUR } from '~/shared/import/limits'
import { MAX_BULK_BOOKS } from '~/shared/library/bulk'
import { MAX_SHELF_BOOKS_PER_USER } from '~/shared/shelves/shelves'
import { LIBRARY_STATUS_LABELS, type LibrarySearch } from './library-view'

export interface BulkNotice {
  kind: 'success' | 'warning'
  text: string
  /** Whether the action put books among Removed books, where they can be restored. */
  seeRemoved: boolean
}

interface NoticeContext {
  /** The reader's shelves, one of which a bulk action may have added to. */
  shelves: readonly { id: string; name: string }[]
  i18n: I18n
  /** The zone times are written in, which they then name; the browser's own when not given. */
  timeZone?: string
}

const downloads = BOOK_DOWNLOADS_PER_HOUR

function refusal(
  error: NonNullable<LibrarySearch['error']>,
  retry: string | undefined,
  locale: string,
  timeZone: string | undefined,
): MessageDescriptor {
  switch (error) {
    case 'invalid':
      return msg`Nothing changed. Tick from 1 to ${MAX_BULK_BOOKS} books, then choose what to do with them.`
    case 'limit':
      return msg`Nothing was added. Your shelves hold ${MAX_SHELF_BOOKS_PER_USER} books at most, and these don’t all fit.`
    case 'missing':
      return msg`Nothing was added. That shelf is gone.`
    case 'no-epubs':
      return msg`None of those books can be downloaded. Only the books and articles you added yourself can, and not audiobooks.`
    case 'too-many':
      return msg`A download holds ${downloads} books at most. Tick fewer and try again.`
    case 'rate': {
      if (!retry) return msg`You can download ${downloads} books an hour, and these don’t all fit. Try again later.`
      const zone = timeZone === undefined ? {} : ({ timeZone, timeZoneName: 'short' } as const)
      const time = formatDate(locale, retry, { hour: '2-digit', minute: '2-digit', ...zone })
      return msg`You can download ${downloads} books an hour, and these don’t all fit. Try again after ${time}.`
    }
    case 'unavailable':
      return msg`Something went wrong, and some of the books may not have changed. Check them, then try again.`
  }
}

/** What an action did to `count` books, or nothing for a download, whose answer is its file. */
function outcome(search: LibrarySearch, count: number, { shelves, i18n }: NoticeContext): MessageDescriptor[] {
  const books = formatCount(i18n.locale, count)
  switch (search.done) {
    case 'shelve': {
      const name = shelves.find((shelf) => shelf.id === search.shelf)?.name
      return [
        name === undefined
          ? msg`${plural(count, { one: `Added ${books} book to your shelf.`, other: `Added ${books} books to your shelf.` })}`
          : msg`${plural(count, { one: `Added ${books} book to ${name}.`, other: `Added ${books} books to ${name}.` })}`,
      ]
    }
    case 'status': {
      const status = i18n._(LIBRARY_STATUS_LABELS[search.set ?? 'none'])
      return [
        msg`${plural(count, { one: `Set ${books} book to ${status}.`, other: `Set ${books} books to ${status}.` })}`,
      ]
    }
    case 'remove': {
      const { deleted = 0 } = search
      const hidden = count - deleted
      const hiddenBooks = formatCount(i18n.locale, hidden)
      const deletedBooks = formatCount(i18n.locale, deleted)
      return [
        ...(hidden > 0 || deleted === 0
          ? [msg`${plural(hidden, { one: `Removed ${hiddenBooks} book.`, other: `Removed ${hiddenBooks} books.` })}`]
          : []),
        ...(deleted > 0 ? [msg`Deleted ${deletedBooks} of your own books for good.`] : []),
      ]
    }
    default:
      return []
  }
}

/** What to tell the reader about the bulk action the library's address carries back, or null when there is none. */
export function bulkNotice(search: LibrarySearch, context: NoticeContext): BulkNotice | null {
  const { i18n, timeZone } = context
  if (search.error) {
    const text = i18n._(refusal(search.error, search.retry, i18n.locale, timeZone))
    return { kind: 'warning', text, seeRemoved: false }
  }
  const { count = 0, deleted = 0, kept = 0, skipped = 0 } = search
  const did = outcome(search, count, context)
  if (did.length === 0) return null
  const keptBooks = formatCount(i18n.locale, kept)
  const skippedBooks = formatCount(i18n.locale, skipped)
  const sentences = [
    ...did,
    ...(kept > 0
      ? [
          msg`${plural(kept, {
            one: `${keptBooks} of your own books was kept; tick “Also delete my own books for good” to delete it.`,
            other: `${keptBooks} of your own books were kept; tick “Also delete my own books for good” to delete them.`,
          })}`,
        ]
      : []),
    ...(skipped > 0 ? [msg`${skippedBooks} skipped.`] : []),
  ]
  return {
    kind: count > 0 ? 'success' : 'warning',
    text: sentences.map((sentence) => i18n._(sentence)).join(' '),
    seeRemoved: search.done === 'remove' && count > deleted,
  }
}
