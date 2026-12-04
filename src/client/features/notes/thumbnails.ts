import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'
import { readNote } from './notes-client'

/** Each note's first page by `id:revision`, or the request for it under way, so a thumbnail is fetched once a revision. */
const pages = new Map<string, Promise<NotePage | null>>()

export function forgetThumbnails(): void {
  pages.clear()
}

/**
 * The page a thumbnail draws, the note's first, or null when it couldn't be read; a failed read is tried again next
 * time. A note with no page yet, made while the release before pages was still running, draws blank.
 */
export function thumbnailPage(id: string, revision: number): Promise<NotePage | null> {
  const key = `${id}:${revision}`
  let page = pages.get(key)
  if (!page) {
    page = readNote(id, { first: true }).then((result) => {
      if (result.ok) return result.value.pages[0]?.page ?? EMPTY_PAGE
      pages.delete(key)
      return null
    })
    pages.set(key, page)
  }
  return page
}
