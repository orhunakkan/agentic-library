import { cleanDescription, yearFrom } from '../../shared/import/details.ts'
import { isInt, isObject } from '../../shared/lib/json-shape.ts'
import { fieldText } from './open-library-parse.ts'

/** A recording LibriVox has of a book. */
export interface LibrivoxBook {
  title: string
  authors: { name: string; lastName: string }[]
  /** Its length, which tells one recording of a book from another. */
  seconds: number
  /** Its page on LibriVox. */
  url: string
  description: string | null
  year: number | null
  /** Its cover's address, on archive.org. */
  cover: string | null
}

/** The longest address an offer is kept with (`book_detail_offers.url`). */
const URL_MAX = 500

const overHttps = (url: URL): boolean => url.protocol === 'https:' && !url.port && !url.username && !url.password

/** Whether a cover may be fetched from `url`, at first or by a redirect: archive.org or a host under it, over https. */
export const isArchiveUrl = (url: URL): boolean =>
  overHttps(url) && (url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org'))

/** The address in a field, when `allowed` allows it. */
function addressOf(value: unknown, allowed: (url: URL) => boolean): string | null {
  const url = typeof value === 'string' ? URL.parse(value) : null
  return url && allowed(url) && url.href.length <= URL_MAX ? url.href : null
}

/** A list, or an object's values, as LibriVox's docs call its authors "an object/array". */
function itemsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  return isObject(value) ? Object.values(value) : []
}

/** An author who has a last name, which is what a book's author is compared with. */
function authorOf(value: unknown): { name: string; lastName: string } | null {
  const lastName = isObject(value) ? fieldText(value.last_name, 100) : null
  if (!isObject(value) || !lastName) return null
  return { name: [fieldText(value.first_name, 99), lastName].filter(Boolean).join(' '), lastName }
}

/** One recording, or null when it has no title, length or page to offer it by. */
function audiobookOf(value: unknown): LibrivoxBook | null {
  if (!isObject(value)) return null
  const title = fieldText(value.title, 300)
  const seconds = value.totaltimesecs
  const url = addressOf(value.url_librivox, (page) => overHttps(page) && page.hostname === 'librivox.org')
  if (!title || !isInt(seconds, 1, Number.MAX_SAFE_INTEGER) || !url) return null
  const { description, copyright_year } = value
  return {
    title,
    authors: itemsOf(value.authors)
      .map(authorOf)
      .filter((author) => author !== null),
    seconds,
    url,
    description: typeof description === 'string' ? cleanDescription(description) : null,
    year: typeof copyright_year === 'string' ? yearFrom(copyright_year) : null,
    cover: addressOf(value.coverart_jpg, isArchiveUrl),
  }
}

/** The recordings in LibriVox's answer; whatever isn't one Folio can use is skipped. */
export const parseAudiobooks = (json: unknown): LibrivoxBook[] =>
  itemsOf(isObject(json) ? json.books : null)
    .map(audiobookOf)
    .filter((book) => book !== null)
