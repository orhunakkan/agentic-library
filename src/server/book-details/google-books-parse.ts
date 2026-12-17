import { cleanDescription, yearFrom } from '../../shared/import/details.ts'
import { normalizeIsbn } from '../../shared/import/isbn.ts'
import { PUBLISHER_MAX } from '../../shared/import/limits.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { VOLUME_ID } from './input.ts'
import { fieldText, fieldTexts, MAX_MATCHES } from './open-library-parse.ts'

export interface GoogleVolume {
  volume: string
  title: string
  subtitle: string | null
  author: string | null
  /** The rest of its authors. */
  otherAuthors: string[]
  year: number | null
  description: string | null
  /** The volume's ISBNs, each as an ISBN-13. */
  isbns: string[]
  /** Its cover's address, on one of Google's picture hosts. */
  thumb: string | null
  publisher: string | null
  /** Its language's tag, such as "en". */
  language: string | null
}

/** Whether a cover may be fetched from `url`, at first or by a redirect: one of Google's picture hosts, over https. */
export const isCoverUrl = (url: URL): boolean =>
  url.protocol === 'https:' &&
  !url.port &&
  !url.username &&
  (url.hostname === 'books.google.com' || url.hostname.endsWith('.googleusercontent.com'))

/**
 * The cover's address, as Google gives it but over https, at the size of its thumbnail and without the curled corner
 * Google draws on it.
 */
function thumbOf(imageLinks: unknown): string | null {
  const link = isObject(imageLinks) && typeof imageLinks.thumbnail === 'string' ? URL.parse(imageLinks.thumbnail) : null
  if (!link) return null
  link.protocol = 'https:'
  if (!isCoverUrl(link)) return null
  link.searchParams.set('zoom', '1')
  link.searchParams.delete('edge')
  return link.href
}

function isbnsOf(identifiers: unknown): string[] {
  const texts = (Array.isArray(identifiers) ? identifiers : []).map((entry: unknown) =>
    isObject(entry) && typeof entry.identifier === 'string' ? normalizeIsbn(entry.identifier) : null,
  )
  return [...new Set(texts.filter((isbn) => isbn !== null))]
}

/** One volume, or null when it isn't one Folio can use. */
export function parseVolume(json: unknown): GoogleVolume | null {
  if (!isObject(json) || typeof json.id !== 'string' || !VOLUME_ID.test(json.id)) return null
  const info = isObject(json.volumeInfo) ? json.volumeInfo : {}
  const title = fieldText(info.title, 300)
  if (!title) return null
  const { publishedDate, description } = info
  const [author = null, ...otherAuthors] = fieldTexts(info.authors, 200)
  return {
    volume: json.id,
    title,
    subtitle: fieldText(info.subtitle, 300),
    author,
    otherAuthors,
    year: typeof publishedDate === 'string' ? yearFrom(publishedDate.slice(0, 4)) : null,
    description: typeof description === 'string' ? cleanDescription(description) : null,
    isbns: isbnsOf(info.industryIdentifiers),
    thumb: thumbOf(info.imageLinks),
    publisher: fieldText(info.publisher, PUBLISHER_MAX),
    language: fieldText(info.language, 35),
  }
}

export function parseVolumes(json: unknown): GoogleVolume[] {
  const items = isObject(json) && Array.isArray(json.items) ? json.items : []
  return items
    .map(parseVolume)
    .filter((volume) => volume !== null)
    .slice(0, MAX_MATCHES)
}
