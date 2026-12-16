import { type PagePosition, pageOf } from '~/shared/content/position'
import { labelOf, positionOf, type ReaderView } from '~/shared/content/reader-view'

/** Where the reader is asking from: a page they are reading, or a moment they are hearing in the player. */
export interface AskPlace {
  kind: 'reading' | 'listening'
  /** The slug of the book the conversation is about. */
  book: string
  chapterIndex: number
  /** The page number, of the chapter or the printed page; 0 when listening. */
  page: number
  position: PagePosition | null
  /** How far into the book answers draw on: the page's label, or when listening the whole line that says so. */
  scope: string
  /** Whether the page shows code, which offers to explain it. */
  hasCode: boolean
}

/** The place of a page in the reader. */
export function askPlaceOf(view: ReaderView): AskPlace {
  const position = positionOf(view)
  return {
    kind: 'reading',
    book: view.book.slug,
    chapterIndex: view.chapterIndex,
    page: pageOf(position),
    position,
    scope: labelOf(view),
    hasCode: view.page.kind === 'chapter' && view.page.html.includes('<pre>'),
  }
}
