import { readerParams } from '~/shared/content/position'
import { buildReaderView, type ReaderView } from '~/shared/content/reader-view'
import type { BookContent } from '~/shared/content/schema'
import { metaFor } from '../../fixtures/books'
import { fixtureCatalog } from '../../fixtures/catalog'

/** The reader's view of `content` at `href`, as the reader route builds it; fails if the book has no such page. */
export function readerViewAt(content: BookContent, href: string): ReaderView {
  const params = readerParams(href)
  const view = params
    ? buildReaderView({ meta: metaFor(content.slug), catalog: fixtureCatalog }, content, params.part, params.n)
    : null
  if (!view) throw new Error(`no reader page at ${href}`)
  return view
}
