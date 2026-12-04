import type { NoteLinkView } from '~/shared/notes/contract'

/** A book's attached notes as the reader's Notes panel lists them, each group in reading order. */
export interface SplitNoteLinks {
  /** On the page the reader is on. */
  here: NoteLinkView[]
  /** On other pages of the book. */
  elsewhere: NoteLinkView[]
  /** On a page the book doesn't have any more. */
  missing: NoteLinkView[]
}

/** Splits a book's attached notes, in reading order, by whether they are on the page at `pageHref`. */
export function splitNoteLinks(links: readonly NoteLinkView[], pageHref: string): SplitNoteLinks {
  const split: SplitNoteLinks = { here: [], elsewhere: [], missing: [] }
  for (const link of links) {
    if (!link.place) split.missing.push(link)
    else if (link.place.pageHref === pageHref) split.here.push(link)
    else split.elsewhere.push(link)
  }
  return split
}
