import type { MessageDescriptor } from '@lingui/core'
import { BOOK_FILE_EXTENSIONS } from '~/shared/import/book-files'
import { bookQuotaText } from './import-problems'

export type PickRoute =
  | { kind: 'book'; file: File }
  | { kind: 'books'; files: File[] }
  | { kind: 'audio'; files: File[] }
  | { kind: 'mixed' }
  | null

const AUDIO = /\.(m4b|mp3|m4a|m4p|aax|aa|ogg|oga|opus|flac|wav)$/i

export const isAudioName = (name: string) => AUDIO.test(name)

export function routePick(files: readonly File[]): PickRoute {
  if (!files.length) return null
  const audio = files.filter((f) => isAudioName(f.name))
  if (!audio.length)
    return files.length === 1 ? { kind: 'book', file: files[0] as File } : { kind: 'books', files: [...files] }
  if (audio.length !== files.length) return { kind: 'mixed' }
  if (audio.length > 1 && audio.some((f) => !/\.mp3$/i.test(f.name))) return { kind: 'mixed' }
  return { kind: 'audio', files: [...audio] }
}

const BOOKS_ACCEPT = BOOK_FILE_EXTENSIONS.join(',')

export const pickerAccept = (audiobooks: boolean) => (audiobooks ? `${BOOKS_ACCEPT},.m4b,.mp3` : BOOKS_ACCEPT)

/**
 * Refuses a pick at once when the library has no room for the books it makes (`needed`: one, or two for a narrated
 * EPUB kept with its audiobook); the queue refuses what is past its room. `locale` writes the limit.
 */
export function pickRefusal(
  kind: NonNullable<PickRoute>['kind'],
  bookCount: number,
  maxBooks: number,
  locale: string,
  needed = 1,
): MessageDescriptor | null {
  if (kind === 'mixed') return null
  return bookCount + needed > maxBooks ? bookQuotaText(maxBooks, locale) : null
}
