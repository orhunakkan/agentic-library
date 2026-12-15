import { cleanDescription, yearFrom } from '../../shared/import/details.ts'
import { normalizeIsbn } from '../../shared/import/isbn.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { VOLUME_ID } from './input.ts'
import { fieldText, MAX_MATCHES } from './open-library-parse.ts'

export interface GoogleVolume {
  volume: string
  title: string
  author: string | null
  year: number | null
  description: string | null
  /** The volume's ISBNs, each as an ISBN-13. */
  isbns: string[]
  /** Its cover's address, on one of Google's picture hosts. */
  thumb: string | null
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
  const { authors, publishedDate, description } = info
  return {
    volume: json.id,
    title,
    author: Array.isArray(authors) ? fieldText(authors[0], 200) : null,
    year: typeof publishedDate === 'string' ? yearFrom(publishedDate.slice(0, 4)) : null,
    description: typeof description === 'string' ? cleanDescription(description) : null,
    isbns: isbnsOf(info.industryIdentifiers),
    thumb: thumbOf(info.imageLinks),
  }
}

export function parseVolumes(json: unknown): GoogleVolume[] {
  const items = isObject(json) && Array.isArray(json.items) ? json.items : []
  return items
    .map(parseVolume)
    .filter((volume) => volume !== null)
    .slice(0, MAX_MATCHES)
}
