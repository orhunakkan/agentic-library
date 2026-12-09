import type { DraftChapter } from '../import/blocks.ts'
import { sourceKind } from '../import/draft.ts'
import { nameMd5, partialMd5, partialMd5Of } from './digest.ts'
import { fragmentMap } from './fragments.ts'

/** The most a link's body may be, as `POST /account/books/<id>/koreader` takes it. */
export const KOREADER_LINK_MAX_BYTES = 64 * 1024
/** The most spine items a link's map may have. */
export const KOREADER_MAX_FRAGMENTS = 5000

export type KoreaderFormat = 'epub' | 'pdf'

/**
 * What the importer keeps of a file so KOReader can find its book: the file's two fingerprints and its format, and
 * once read, an EPUB's spine or a PDF's page count.
 */
export interface KoreaderSource {
  partialMd5: string
  nameMd5: string
  format: KoreaderFormat
  spine?: string[]
  pdfPages?: number
}

/** What a book's page shows of KOReader: whether the reader can sync at all, and when the book was linked to a file. */
export interface KoreaderState {
  enabled: boolean
  linked: boolean
  at: string | null
}

/** The body of a link, as the server reads it. */
export interface KoreaderLinkBody {
  partialMd5: string
  nameMd5: string
  format: KoreaderFormat
  fragments?: (number | null)[]
  chapters?: string[]
  pdfPages?: number
}

/** Fingerprints an EPUB or a PDF as KOReader does, by its bytes and by its name; null for any other format. */
export function fileSource(fileName: string, bytes: Uint8Array): KoreaderSource | null {
  const kind = sourceKind(fileName)
  if (kind !== 'epub' && kind !== 'pdf') return null
  return { partialMd5: partialMd5(bytes), nameMd5: nameMd5(fileName), format: kind }
}

/** `fileSource` of a file read by slices, as a narrated EPUB is too large to read whole. */
export async function fileSourceOf(file: File): Promise<KoreaderSource | null> {
  const kind = sourceKind(file.name)
  if (kind !== 'epub' && kind !== 'pdf') return null
  return { partialMd5: await partialMd5Of(file), nameMd5: nameMd5(file.name), format: kind }
}

/**
 * The link to send for a book saved with `chapters`: an EPUB's spine map, with the titles it was made against so the
 * server can check it fits the book, or a PDF's page count. A map too large for the server is left out, so the book
 * is still linked and syncs by percentage.
 */
export function linkBody(source: KoreaderSource, chapters: readonly DraftChapter[]): KoreaderLinkBody {
  const { partialMd5: partial, nameMd5: name, format, spine, pdfPages } = source
  const bare: KoreaderLinkBody = { partialMd5: partial, nameMd5: name, format }
  if (format === 'pdf') return pdfPages ? { ...bare, pdfPages } : bare
  if (!spine || spine.length > KOREADER_MAX_FRAGMENTS) return bare
  const mapped = {
    ...bare,
    fragments: fragmentMap(spine, chapters),
    chapters: chapters.map((c) => c.title.trim()),
  }
  return new TextEncoder().encode(JSON.stringify(mapped)).length < KOREADER_LINK_MAX_BYTES ? mapped : bare
}
