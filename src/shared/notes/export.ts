/** The kinds of file a note can be exported as: every page as a PDF, or one page as a PNG or an SVG. */
export const EXPORT_FORMATS = ['pdf', 'png', 'svg'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** The longest file name, before the page number and extension, in characters. */
const NAME_MAX = 80

/** Control characters and the characters Windows, macOS or Linux won't take in a file name. */
const UNSAFE = /[\p{Cc}/\\:*?"<>|]/gu

/** Spaces, dots and dashes at either end: a leading dot hides a file, and Windows drops trailing dots and spaces. */
const trimEnds = (text: string): string => text.replace(/^[\s.-]+|[\s.-]+$/gu, '')

/**
 * The name of an exported note's file: the note's name (its title, or the day it was made) made safe for a file,
 * with ` - page 3` for one page and the format's extension, as `Lecture 4.pdf` or `Lecture 4 - page 2.png`. A name
 * with nothing left once cleaned is `note`.
 */
export function exportFileName(name: string, format: ExportFormat, pageNumber?: number): string {
  const cleaned = trimEnds(name.replace(UNSAFE, '-').replace(/\s+/gu, ' '))
  const base = trimEnds(Array.from(cleaned).slice(0, NAME_MAX).join('')) || 'note'
  return `${base}${pageNumber === undefined ? '' : ` - page ${pageNumber}`}.${format}`
}
