import '@tanstack/react-start/server-only'
import { renderCoverSvg } from '../../shared/content/cover.ts'
import { privateCover } from '../../shared/content/private-book.ts'
import { readCover } from '../book-details/store.ts'
import { renderCardPng } from '../card-image.ts'
import type { Db } from '../db.ts'
import type { EpubImage } from './epub.ts'

/** The width a generated cover is drawn at: 600 by 900, as its SVG is laid out. */
export const GENERATED_COVER_WIDTH = 600

/**
 * A private book's cover as an image file: the one stored for it, or with none, the cover Folio draws for it on the
 * shelves, as a PNG, so an e-reader shows the same cover as Folio. Drawn with the share cards' fonts.
 */
export async function bookCoverImage(
  db: Db,
  userId: number,
  book: { id: string; title: string; author: string },
): Promise<EpubImage> {
  const stored = await readCover(db, userId, book.id)
  if (stored) return stored
  const svg = renderCoverSvg({ title: book.title, author: book.author, cover: privateCover(book.title) })
  return { mediaType: 'image/png', bytes: renderCardPng(svg, GENERATED_COVER_WIDTH) }
}
