import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { byteSize } from '~/client/lib/byte-size'
import { formatCount } from '~/shared/i18n/intl-format'
import type { AccountStorage } from '~/shared/limits/limits'

export const STORAGE_INTRO = msg`What your account holds, and the most this server lets each account keep.`

export const OVER_LIMIT = msg`Over the limit, delete some to add more.`

export interface StorageLine {
  key: 'books' | 'articles' | 'audio' | 'pictures'
  label: string
  text: string
  /** Where the meter stands: the usage, but never past full. */
  value: number
  max: number
  over: boolean
}

const LABELS: Record<StorageLine['key'], MessageDescriptor> = {
  books: msg`Books`,
  articles: msg`Saved articles`,
  audio: msg`Audiobooks`,
  pictures: msg`Pictures`,
}

/** How much of a limit is used, such as "3 of 25 books" or "412 MB of 1 GB of audiobooks". */
function usedText(i18n: I18n, key: StorageLine['key'], used: number, max: number): string {
  if (key === 'books' || key === 'articles') {
    const count = formatCount(i18n.locale, used)
    const most = formatCount(i18n.locale, max)
    return i18n._(
      key === 'books'
        ? msg`${plural(max, { one: `${count} of ${most} book`, other: `${count} of ${most} books` })}`
        : msg`${plural(max, { one: `${count} of ${most} saved article`, other: `${count} of ${most} saved articles` })}`,
    )
  }
  const size = byteSize(i18n, used)
  const limit = byteSize(i18n, max)
  return i18n._(key === 'audio' ? msg`${size} of ${limit} of audiobooks` : msg`${size} of ${limit} of pictures`)
}

function line(i18n: I18n, key: StorageLine['key'], used: number, max: number): StorageLine {
  return {
    key,
    label: i18n._(LABELS[key]),
    text: usedText(i18n, key, used, max),
    value: Math.min(used, max),
    max,
    over: used > max,
  }
}

/** The Storage section's lines in the page's language, without the audiobooks' when this server has them off. */
export function storageLines(storage: AccountStorage, i18n: I18n): StorageLine[] {
  const { limits } = storage
  const lines = [
    line(i18n, 'books', storage.bookCount, limits.books),
    line(i18n, 'articles', storage.articleCount, limits.articles),
    line(i18n, 'audio', storage.audioBytes, limits.userAudioBytes),
    line(i18n, 'pictures', storage.pictureBytes, limits.userPictureBytes),
  ]
  return storage.audiobooks ? lines : lines.filter((storageLine) => storageLine.key !== 'audio')
}
