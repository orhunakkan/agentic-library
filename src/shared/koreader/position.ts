/** A book as KOReader's places are mapped onto it: its chapters' page counts and its linked file. */
export interface KoBook {
  pageCounts: number[]
  format: 'epub' | 'pdf'
  /** EPUB: the chapter each spine item starts in, from 0, or null; null when there is no map. */
  fragments: (number | null)[] | null
  /** PDF: the file's page count, or null when it isn't known. */
  pdfPages: number | null
}

/** A place in Folio: the chapter's index, from 0, and the screen page in it, from 1. */
export interface FolioPlace {
  chapterIndex: number
  page: number
}

/** A place as KOReader's sync plugin sends and takes it. */
export interface KoreaderPlace {
  progress: string
  percentage: number
}

const total = (book: KoBook) => book.pageCounts.reduce((sum, count) => sum + count, 0)

/** The index of a chapter's first page among all the book's pages, counted from 0. */
const chapterStart = (book: KoBook, chapterIndex: number) =>
  book.pageCounts.slice(0, chapterIndex).reduce((sum, count) => sum + count, 0)

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** The place of a page counted from 0 across the whole book. */
function placeAt(book: KoBook, index: number): FolioPlace {
  let left = index
  for (const [chapterIndex, count] of book.pageCounts.entries()) {
    if (left < count) return { chapterIndex, page: left + 1 }
    left -= count
  }
  const last = book.pageCounts.length - 1
  return { chapterIndex: Math.max(0, last), page: Math.max(1, book.pageCounts[last] ?? 1) }
}

/** The spine item, from 1, that a KOReader XPointer names: `DocFragment[N]`, or `#_doc_fragment_n` for N = n + 1. */
function spineItem(progress: string): number | null {
  const pointer = /DocFragment\[(\d+)\]/.exec(progress)
  if (pointer) return Number(pointer[1])
  const jump = /#_doc_fragment_(\d+)/.exec(progress)
  return jump ? Number(jump[1]) + 1 : null
}

/** The pages, counted from 0, that a spine item's place can be in: its chapter up to the next a later item starts. */
function spineRange(book: KoBook, fragments: readonly (number | null)[], item: number): [number, number] | null {
  const chapter = fragments[item - 1]
  if (typeof chapter !== 'number' || chapter >= book.pageCounts.length) return null
  const later = fragments.slice(item).filter((c): c is number => typeof c === 'number' && c > chapter)
  const end = later.length ? chapterStart(book, Math.min(...later)) - 1 : total(book) - 1
  return [chapterStart(book, chapter), Math.max(chapterStart(book, chapter), end)]
}

/**
 * Where a place KOReader sent is in Folio. The percentage gives a page across the whole book (one that isn't a number
 * from 0 to 1 counts as 0). For an EPUB with a spine map, the spine item KOReader names gives the chapter, and that
 * page is kept within it. For a PDF, KOReader's page number gives the same share of Folio's pages.
 */
export function toFolio(book: KoBook, progress: string, percentage: number): FolioPlace {
  const pages = total(book)
  const share = Number.isFinite(percentage) && percentage >= 0 && percentage <= 1 ? percentage : 0
  let index = Math.min(pages - 1, Math.floor(share * pages))
  if (book.format === 'epub' && book.fragments) {
    const item = spineItem(progress)
    const range = item && item >= 1 ? spineRange(book, book.fragments, item) : null
    if (range) index = clamp(index, range[0], range[1])
  } else if (book.format === 'pdf' && book.pdfPages && /^\d+$/.test(progress.trim())) {
    const pdfPage = Math.max(1, Number(progress.trim()))
    index = Math.min(pages - 1, Math.floor(((pdfPage - 1) / book.pdfPages) * pages))
  }
  return placeAt(book, Math.max(0, index))
}

/**
 * Where a Folio place is for KOReader: its share of the book, rounded to 4 places, and for an EPUB the start of the
 * last spine item that starts at or before its chapter (the first item when none does, or there is no map), or for a
 * PDF the page at that share.
 */
export function toKoreader(book: KoBook, place: FolioPlace): KoreaderPlace {
  const pages = Math.max(1, total(book))
  const index = clamp(chapterStart(book, place.chapterIndex) + place.page - 1, 0, pages - 1)
  const percentage = Math.round((index / pages) * 10_000) / 10_000
  if (book.format === 'pdf') {
    const pdfPages = book.pdfPages ?? 1
    return { progress: String(clamp(1 + Math.floor((index / pages) * pdfPages), 1, pdfPages)), percentage }
  }
  const { chapterIndex } = placeAt(book, index)
  let item = 1
  for (const [k, chapter] of (book.fragments ?? []).entries())
    if (typeof chapter === 'number' && chapter <= chapterIndex) item = k + 1
  return { progress: `/body/DocFragment[${item}].0`, percentage }
}
