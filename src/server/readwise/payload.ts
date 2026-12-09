import '@tanstack/react-start/server-only'
import type { HighlightView } from '~/shared/highlights/group'

/** Readwise's limits on a highlight's title and author (https://readwise.io/api_deets#highlight-create). */
const MAX_TITLE = 511
const MAX_AUTHOR = 1024

/** The book a highlight is in, as Readwise files it; `articleUrl` is set for a saved article. */
export interface ReadwiseBook {
  title: string
  author: string
  articleUrl: string | null
}

/** One highlight in the body of Readwise's highlight create call. The colour isn't sent: the call doesn't take one. */
export interface ReadwiseHighlight {
  text: string
  title?: string
  author?: string
  note?: string
  category: 'books' | 'articles'
  source_url?: string
  source_type: 'folio'
  location?: number
  location_type?: 'order'
  highlighted_at: string
  highlight_url: string
}

/** The highlight's own address in Folio, which Readwise treats as its identity, so sending it again updates it. */
export const readwiseHighlightUrl = (origin: string, id: string) => `${origin}/account/highlights/${id}`

/** An article's address as Readwise's source, only for a web page: an emailed newsletter's mid: address isn't one. */
const webSource = (url: string) => (/^https?:\/\//i.test(url) ? { source_url: url } : {})

/**
 * One highlight as Readwise takes it. Its page's position in the book, plus one, keeps Readwise in reading order; a
 * highlight Folio can no longer place goes without one.
 */
export function toReadwiseHighlight(view: HighlightView, book: ReadwiseBook, origin: string): ReadwiseHighlight {
  return {
    text: view.text,
    ...(book.title ? { title: book.title.slice(0, MAX_TITLE) } : {}),
    ...(book.author ? { author: book.author.slice(0, MAX_AUTHOR) } : {}),
    ...(view.note ? { note: view.note } : {}),
    ...(book.articleUrl ? { category: 'articles', ...webSource(book.articleUrl) } : { category: 'books' }),
    source_type: 'folio',
    ...(view.place ? { location: view.place.position + 1, location_type: 'order' } : {}),
    highlighted_at: view.createdAt,
    highlight_url: readwiseHighlightUrl(origin, view.id),
  }
}
