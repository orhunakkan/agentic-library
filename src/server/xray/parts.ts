import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import { PART_CHARS_MAX } from '~/shared/xray/limits'
import type { BookText, PageText } from '../ask/book-text.ts'

/** A page as X-Ray sends it: its heading, then its blocks; empty when it has no text. */
function pageText(page: PageText): string {
  const blocks = page.blocks.filter((b) => b.trim())
  return blocks.length ? `${page.heading}\n\n${blocks.join('\n\n')}` : ''
}

/** The chapter's pages with text, from its first up to `toPageIndex` (inclusive) when given, or to its end. */
function chapterPages(text: BookText, chapterIndex: number, toPageIndex?: number): string[] {
  const chapter = text.chapters[chapterIndex]
  if (!chapter) return []
  const end = Math.min(chapter.firstPage + chapter.pageCount, (toPageIndex ?? Number.POSITIVE_INFINITY) + 1)
  const pages: string[] = []
  for (let pageIndex = chapter.firstPage; pageIndex < end; pageIndex++) {
    const sent = pageText(text.pages[pageIndex] as PageText)
    if (sent) pages.push(sent)
  }
  return pages
}

/**
 * A chapter's text as X-Ray sends it, in parts of at most `maxChars` characters, split between pages: its pages from
 * the first up to `toPageIndex` (inclusive) when given, or to its end. A page too long for one part alone is cut into
 * parts of its own. No parts for a chapter with no text.
 */
export function chapterParts(
  text: BookText,
  chapterIndex: number,
  toPageIndex?: number,
  maxChars = PART_CHARS_MAX,
): string[] {
  const parts: string[] = []
  let part = ''
  for (const page of chapterPages(text, chapterIndex, toPageIndex)) {
    const joined = part ? `${part}\n\n${page}` : page
    if (joined.length <= maxChars) {
      part = joined
      continue
    }
    if (part) parts.push(part)
    part = page
    while (part.length > maxChars) {
      /** Never between the two halves of a surrogate pair. */
      const at = /[\uD800-\uDBFF]/.test(part[maxChars - 1] as string) ? maxChars - 1 : maxChars
      parts.push(part.slice(0, at))
      part = part.slice(at)
    }
  }
  if (part) parts.push(part)
  return parts
}

/** A chapter's whole text up to `toPageIndex` as X-Ray sends it, before it is split into parts. */
export function chapterText(text: BookText, chapterIndex: number, toPageIndex?: number): string {
  return chapterPages(text, chapterIndex, toPageIndex).join('\n\n')
}

/**
 * The SHA-256, in hex, of a chapter's text up to `toPageIndex` as X-Ray sends it, however it is split: a row whose
 * hash no longer matches was built from text the book no longer has.
 */
export function chapterHash(text: BookText, chapterIndex: number, toPageIndex?: number): string {
  return createHash('sha256')
    .update(chapterText(text, chapterIndex, toPageIndex))
    .digest('hex')
}
