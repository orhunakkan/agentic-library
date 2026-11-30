import type { NotePage } from '~/shared/notes/format'
import { readNote } from './notes-client'

/** Each note's page by `id:revision`, or the request for it under way, so a thumbnail is fetched once a revision. */
const pages = new Map<string, Promise<NotePage | null>>()

export function forgetThumbnails(): void {
  pages.clear()
}

/** The page a thumbnail draws, or null when it couldn't be read; a failed read is tried again next time. */
export function thumbnailPage(id: string, revision: number): Promise<NotePage | null> {
  const key = `${id}:${revision}`
  let page = pages.get(key)
  if (!page) {
    page = readNote(id).then((result) => {
      if (result.ok) return result.value.page
      pages.delete(key)
      return null
    })
    pages.set(key, page)
  }
  return page
}
