import '@tanstack/react-start/server-only'
import { PART_CHARS_MAX } from '~/shared/xray/limits'
import type { BookText, PageText } from '../ask/book-text.ts'

/** A page as X-Ray sends it: its heading, then its blocks; empty when it has no text. */
function pageText(page: PageText): string {
  const blocks = page.blocks.filter((b) => b.trim())
  return blocks.length ? `${page.heading}\n\n${blocks.join('\n\n')}` : ''
}

/**
 * A chapter's text as X-Ray sends it, in parts of at most PART_CHARS_MAX characters, split between pages: its pages
 * from the first up to `toPageIndex` (inclusive) when given, or to its end. A page too long for one part alone is cut
 * into parts of its own. No parts for a chapter with no text.
 */
export function chapterParts(text: BookText, chapterIndex: number, toPageIndex?: number): string[] {
  const chapter = text.chapters[chapterIndex]
  if (!chapter) return []
  const end = Math.min(chapter.firstPage + chapter.pageCount, (toPageIndex ?? Number.POSITIVE_INFINITY) + 1)
  const parts: string[] = []
  let part = ''
  const add = (page: string) => {
    const joined = part ? `${part}\n\n${page}` : page
    if (joined.length <= PART_CHARS_MAX) {
      part = joined
      return
    }
    if (part) parts.push(part)
    part = page
    while (part.length > PART_CHARS_MAX) {
      /** Never between the two halves of a surrogate pair. */
      const at = /[\uD800-\uDBFF]/.test(part[PART_CHARS_MAX - 1] as string) ? PART_CHARS_MAX - 1 : PART_CHARS_MAX
      parts.push(part.slice(0, at))
      part = part.slice(at)
    }
  }
  for (let pageIndex = chapter.firstPage; pageIndex < end; pageIndex++) {
    const sent = pageText(text.pages[pageIndex] as PageText)
    if (sent) add(sent)
  }
  if (part) parts.push(part)
  return parts
}
