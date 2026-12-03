import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type BookText, bookText } from '~/server/ask/book-text'
import { chapterHash, chapterParts } from '~/server/xray/parts'
import type { ChapterBook } from '~/shared/content/schema'
import { PART_CHARS_MAX } from '~/shared/xray/limits'

const pride = bookText(
  JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook,
)

/** A book of one chapter whose pages each hold one block of `chars` letters, the page's number repeated. */
function bookOf(pageChars: number[]): BookText {
  return {
    kind: 'chapter',
    chapters: [{ title: 'Only', slug: 'only', firstPage: 0, pageCount: pageChars.length }],
    pages: pageChars.map((chars, i) => ({
      href: `/read/b/only/${i + 1}`,
      label: `p. ${i + 1}`,
      heading: `Chapter 1: Only, page ${i + 1}`,
      chapterIndex: 0,
      printedPage: null,
      blocks: [String(i % 10).repeat(chars)],
    })),
  }
}

describe('chapterParts', () => {
  it('sends a short chapter as one part, each page under its heading', () => {
    const parts = chapterParts(pride, 2)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatch(/^Chapter 3: Chapter 3, page 1\n\n/)
    expect(parts[0]).toContain('\n\nChapter 3: Chapter 3, page 3\n\n')
    expect(parts[0]).not.toContain('Chapter 4')
  })

  it('splits a chapter larger than one part at page boundaries', () => {
    const third = Math.floor(PART_CHARS_MAX / 3)
    const parts = chapterParts(bookOf([third, third, third, third, third]), 0)
    /** Three pages and their headings are over a part, so two go in each. */
    expect(parts).toHaveLength(3)
    expect(parts.every((p) => p.length <= PART_CHARS_MAX)).toBe(true)
    expect(parts[0]).toContain('page 2\n\n')
    expect(parts[0]).not.toContain('page 3\n\n')
    expect(parts[1]).toMatch(/^Chapter 1: Only, page 3\n\n/)
    expect(parts[2]).toMatch(/^Chapter 1: Only, page 5\n\n/)
  })

  it('cuts a single page larger than one part into parts of its own', () => {
    const parts = chapterParts(bookOf([10, PART_CHARS_MAX * 2, 10]), 0)
    expect(parts.length).toBeGreaterThanOrEqual(3)
    expect(parts.every((p) => p.length <= PART_CHARS_MAX)).toBe(true)
    expect(parts.join('')).toContain('page 3\n\n2222222222')
  })

  it('never cuts between the two halves of a character outside the BMP', () => {
    const book = bookOf([1])
    const heading = (book.pages[0] as { heading: string }).heading
    /** The heading, its two newlines and the filler fill all but the part's last place, where the first emoji starts. */
    const filler = 'a'.repeat(PART_CHARS_MAX - heading.length - 3)
    ;(book.pages[0] as { blocks: string[] }).blocks = [`${filler}${'😀'.repeat(10)}`]
    const parts = chapterParts(book, 0)
    expect(parts[0]?.endsWith('a')).toBe(true)
    expect(parts[1]?.startsWith('😀')).toBe(true)
  })

  it('splits into smaller parts when asked to, for a model with a small context', () => {
    const parts = chapterParts(bookOf([400, 400, 400]), 0, undefined, 1_000)
    expect(parts).toHaveLength(2)
    expect(parts.every((p) => p.length <= 1_000)).toBe(true)
  })

  it('stops at the given page index, inclusive', () => {
    const [part] = chapterParts(pride, 2, pride.chapters[2]?.firstPage as number)
    expect(part).toContain('Chapter 3: Chapter 3, page 1')
    expect(part).not.toContain('Chapter 3: Chapter 3, page 2')
  })

  it('answers no parts for a chapter with no text, or none at all', () => {
    expect(chapterParts(bookOf([0, 0]), 0)).toEqual([])
    expect(chapterParts(pride, 999)).toEqual([])
  })
})

describe('chapterHash', () => {
  it('is the SHA-256 of the chapter’s text in hex, the same however it is split', () => {
    const book = bookOf([400, 400, 400])
    expect(chapterHash(book, 0)).toMatch(/^[0-9a-f]{64}$/)
    expect(chapterHash(book, 0)).toBe(chapterHash(structuredClone(book), 0))
  })

  it('changes with the text, and with the page a partial chapter stops at', () => {
    const book = bookOf([400, 400, 400])
    const changed = structuredClone(book)
    ;(changed.pages[1] as { blocks: string[] }).blocks = ['A different page.']
    expect(chapterHash(changed, 0)).not.toBe(chapterHash(book, 0))
    expect(chapterHash(book, 0, 1)).not.toBe(chapterHash(book, 0))
    expect(chapterHash(book, 0, 2)).toBe(chapterHash(book, 0))
  })
})
