import '@tanstack/react-start/server-only'
import type { DraftChapter } from '../shared/import/blocks.ts'
import { paginate } from '../shared/import/paginate.ts'
import { type RenderContext, renderBlocks } from '../shared/import/render.ts'
import { imageSizes } from './book-images/store.ts'
import type { Db } from './db.ts'

/**
 * A checked chapter as the pages stored for it: its blocks rendered, with the book's own pictures, and split into pages.
 * `'invalid'` when it names a picture the book doesn't have, and `'empty'` when nothing of it is left to read.
 */
export async function chapterPages(
  db: Db,
  userId: number,
  bookId: string,
  chapter: DraftChapter,
): Promise<string[] | 'invalid' | 'empty'> {
  const numbers = chapter.blocks.flatMap((block) => (block.type === 'image' && block.image > 0 ? [block.image] : []))
  const sizes = numbers.length ? await imageSizes(db, userId, bookId) : new Map()
  if (numbers.some((n) => !sizes.has(n))) return 'invalid'
  const context: RenderContext = {
    imageSrc: (n) => `/account/books/${bookId}/images/${n}`,
    imageSize: (n) => sizes.get(n) ?? null,
  }
  const pages = paginate(renderBlocks(chapter.blocks, context))
  return pages.length ? pages : 'empty'
}
