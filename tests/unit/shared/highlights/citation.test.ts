import { describe, expect, it } from 'vitest'
import { type CitationSource, type CitationStyle, citation } from '~/shared/highlights/citation.ts'
import type { HighlightPlace } from '~/shared/highlights/group.ts'

const PRIDE: CitationSource = {
  kind: 'book',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  publisher: 'T. Egerton',
  year: 1813,
  url: null,
}

function place(chapterIndex: number, label: string): HighlightPlace {
  return {
    chapterIndex,
    chapterTitle: 'Chapter',
    chapter: 'chapter',
    page: 4,
    pageHref: '/read/book/chapter/4',
    href: '/read/book/chapter/4#highlight-a',
    label,
    position: 0,
    start: 0,
    end: 1,
  }
}

/** Chapter three, on Folio's fourth screen page, which a citation never names. */
const CHAPTER_3 = place(2, 'Ch. 3 · p. 4')
/** Printed page 12 of a book that has printed pages. */
const PAGE_12 = place(0, 'p. 12')

const text = (style: CitationStyle, source: CitationSource, at: HighlightPlace | null = CHAPTER_3) =>
  citation(style, source, at).text

describe('citation, APA', () => {
  it('writes a full book at a chapter, and at a printed page', () => {
    expect(text('apa', PRIDE)).toBe('Austen, J. (1813). Pride and Prejudice. T. Egerton. Chapter 3.')
    expect(text('apa', PRIDE, PAGE_12)).toBe('Austen, J. (1813). Pride and Prejudice. T. Egerton. p. 12.')
  })

  it('leaves out a missing publisher, says n.d. for a missing year, and cites the book alone for a missing place', () => {
    expect(text('apa', { ...PRIDE, publisher: null })).toBe('Austen, J. (1813). Pride and Prejudice. Chapter 3.')
    expect(text('apa', { ...PRIDE, year: null })).toBe('Austen, J. (n.d.). Pride and Prejudice. T. Egerton. Chapter 3.')
    expect(text('apa', { ...PRIDE, publisher: null, year: null })).toBe(
      'Austen, J. (n.d.). Pride and Prejudice. Chapter 3.',
    )
    expect(text('apa', PRIDE, null)).toBe('Austen, J. (1813). Pride and Prejudice. T. Egerton.')
  })

  it('starts with the title when there is no author', () => {
    expect(text('apa', { ...PRIDE, author: '' })).toBe('Pride and Prejudice. (1813). T. Egerton. Chapter 3.')
  })

  it('initials every given name, hyphenated ones by part, and keeps an initial already written', () => {
    expect(text('apa', { ...PRIDE, author: 'Mary Ann Evans' }, null)).toMatch(/^Evans, M. A. \(1813\)/)
    expect(text('apa', { ...PRIDE, author: 'Jean-Paul Sartre' }, null)).toMatch(/^Sartre, J.-P. \(1813\)/)
    expect(text('apa', { ...PRIDE, author: 'J.R.R. Tolkien' }, null)).toMatch(/^Tolkien, J.R.R. \(1813\)/)
    expect(text('apa', { ...PRIDE, author: 'Émile Zola' }, null)).toMatch(/^Zola, É. \(1813\)/)
  })

  it('initials a given name by its first letter, skipping marks and empty hyphen parts', () => {
    expect(text('apa', { ...PRIDE, author: '\u2018Abd Rahman' }, null)).toMatch(/^Rahman, A\. \(1813\)/)
    expect(text('apa', { ...PRIDE, author: 'Jean--Paul Sartre' }, null)).toMatch(/^Sartre, J\.-P\. \(1813\)/)
  })

  it('writes a name with a suffix or a lowercase particle as written', () => {
    expect(text('apa', { ...PRIDE, author: 'Martin Luther King Jr.' }, null)).toMatch(
      /^Martin Luther King Jr\. \(1813\)/,
    )
    expect(text('apa', { ...PRIDE, author: 'Henry VIII' }, null)).toMatch(/^Henry VIII\. \(1813\)/)
    expect(text('apa', { ...PRIDE, author: 'Miguel de Cervantes' }, null)).toMatch(/^Miguel de Cervantes\. \(1813\)/)
    expect(text('mla', { ...PRIDE, author: 'bell hooks' }, null)).toMatch(/^bell hooks\. Pride/)
    expect(text('apa', { ...PRIDE, author: 'Jinping Xi' }, null)).toMatch(/^Xi, J\. \(1813\)/)
  })

  it('writes an author with "and", "&", ";" or a comma, or of one word, as written, ending with a full stop', () => {
    for (const author of ['Jane Austen and Anne Brontë', 'Austen & Brontë', 'Austen; Brontë', 'Homer']) {
      expect(text('apa', { ...PRIDE, author }, null)).toBe(`${author}. (1813). Pride and Prejudice. T. Egerton.`)
    }
    expect(text('apa', { ...PRIDE, author: 'Austen, J.' }, null)).toBe(
      'Austen, J. (1813). Pride and Prejudice. T. Egerton.',
    )
  })

  it('cites an article by its address, with no place', () => {
    const article: CitationSource = {
      kind: 'article',
      title: 'On Reading',
      author: 'Ada Lovelace',
      publisher: null,
      year: null,
      url: 'https://example.com/on-reading',
    }
    expect(text('apa', article, CHAPTER_3)).toBe('Lovelace, A. (n.d.). On Reading. https://example.com/on-reading')
  })

  it('adds no full stop after a title that ends in one, or in a question or exclamation mark', () => {
    expect(text('apa', { ...PRIDE, title: 'What Is to Be Done?' }, null)).toBe(
      'Austen, J. (1813). What Is to Be Done? T. Egerton.',
    )
    expect(text('apa', { ...PRIDE, publisher: 'Penguin Inc.' }, null)).toBe(
      'Austen, J. (1813). Pride and Prejudice. Penguin Inc.',
    )
  })
})

describe('citation, MLA', () => {
  it('writes a full book at a chapter, and at a printed page', () => {
    expect(text('mla', PRIDE)).toBe('Austen, Jane. Pride and Prejudice. T. Egerton, 1813, ch. 3.')
    expect(text('mla', PRIDE, PAGE_12)).toBe('Austen, Jane. Pride and Prejudice. T. Egerton, 1813, p. 12.')
  })

  it('leaves out a missing publisher, year or place with its comma', () => {
    expect(text('mla', { ...PRIDE, publisher: null })).toBe('Austen, Jane. Pride and Prejudice. 1813, ch. 3.')
    expect(text('mla', { ...PRIDE, year: null })).toBe('Austen, Jane. Pride and Prejudice. T. Egerton, ch. 3.')
    expect(text('mla', { ...PRIDE, publisher: null, year: null })).toBe('Austen, Jane. Pride and Prejudice. ch. 3.')
    expect(text('mla', { ...PRIDE, publisher: null, year: null }, null)).toBe('Austen, Jane. Pride and Prejudice.')
  })

  it('starts with the title when there is no author, and writes an unusual author as written', () => {
    expect(text('mla', { ...PRIDE, author: '' })).toBe('Pride and Prejudice. T. Egerton, 1813, ch. 3.')
    expect(text('mla', { ...PRIDE, author: 'Austen and Brontë' }, null)).toBe(
      'Austen and Brontë. Pride and Prejudice. T. Egerton, 1813.',
    )
    expect(text('mla', { ...PRIDE, author: 'Homer' }, null)).toBe('Homer. Pride and Prejudice. T. Egerton, 1813.')
    expect(text('mla', { ...PRIDE, author: 'Austen, J.' }, null)).toBe(
      'Austen, J. Pride and Prejudice. T. Egerton, 1813.',
    )
  })

  it('cites an article in quotation marks with its address', () => {
    const article: CitationSource = {
      kind: 'article',
      title: 'On Reading',
      author: 'Ada Lovelace',
      publisher: null,
      year: null,
      url: 'https://example.com/on-reading',
    }
    expect(text('mla', article)).toBe('Lovelace, Ada. "On Reading." https://example.com/on-reading.')
    expect(text('mla', { ...article, title: 'Why Read?' })).toBe(
      'Lovelace, Ada. "Why Read?" https://example.com/on-reading.',
    )
    expect(text('mla', { ...article, title: 'Mr.' })).toBe('Lovelace, Ada. "Mr." https://example.com/on-reading.')
    expect(text('chicago', { ...article, title: 'Mr.' })).toBe('Ada Lovelace, "Mr.," https://example.com/on-reading.')
  })
})

describe('citation, Chicago', () => {
  it('writes a full book at a chapter, and at a printed page', () => {
    expect(text('chicago', PRIDE)).toBe('Jane Austen, Pride and Prejudice (T. Egerton, 1813), chap. 3.')
    expect(text('chicago', PRIDE, PAGE_12)).toBe('Jane Austen, Pride and Prejudice (T. Egerton, 1813), 12.')
  })

  it('leaves out a missing publisher or year, and the brackets when both are missing', () => {
    expect(text('chicago', { ...PRIDE, publisher: null })).toBe('Jane Austen, Pride and Prejudice (1813), chap. 3.')
    expect(text('chicago', { ...PRIDE, year: null })).toBe('Jane Austen, Pride and Prejudice (T. Egerton), chap. 3.')
    expect(text('chicago', { ...PRIDE, publisher: null, year: null })).toBe(
      'Jane Austen, Pride and Prejudice, chap. 3.',
    )
    expect(text('chicago', PRIDE, null)).toBe('Jane Austen, Pride and Prejudice (T. Egerton, 1813).')
  })

  it('starts with the title when there is no author, and keeps the author as written', () => {
    expect(text('chicago', { ...PRIDE, author: '' })).toBe('Pride and Prejudice (T. Egerton, 1813), chap. 3.')
    expect(text('chicago', { ...PRIDE, author: 'Homer' }, null)).toBe('Homer, Pride and Prejudice (T. Egerton, 1813).')
    expect(text('chicago', { ...PRIDE, author: 'Austen and Brontë' }, null)).toBe(
      'Austen and Brontë, Pride and Prejudice (T. Egerton, 1813).',
    )
  })

  it('cites an article in quotation marks with its address, and no author', () => {
    const article: CitationSource = {
      kind: 'article',
      title: 'On Reading',
      author: 'Ada Lovelace',
      publisher: null,
      year: null,
      url: 'https://example.com/on-reading',
    }
    expect(text('chicago', article)).toBe('Ada Lovelace, "On Reading," https://example.com/on-reading.')
    expect(text('chicago', { ...article, author: '' })).toBe('"On Reading," https://example.com/on-reading.')
    expect(text('chicago', { ...article, title: 'Why Read?' })).toBe(
      'Ada Lovelace, "Why Read?" https://example.com/on-reading.',
    )
  })
})

describe('citation, whitespace', () => {
  it('is one line, with each run of spaces and line breaks in the book’s details made one space', () => {
    const source = {
      ...PRIDE,
      title: 'Pride and\n  Prejudice',
      author: ' Jane\tAusten ',
      publisher: 'T.\r\nEgerton',
    }
    expect(text('mla', source)).toBe('Austen, Jane. Pride and Prejudice. T. Egerton, 1813, ch. 3.')
    expect(citation('chicago', source, CHAPTER_3).markdown).toBe(
      'Jane Austen, *Pride and Prejudice* (T. Egerton, 1813), chap. 3.',
    )
  })
})

describe('citation, Markdown', () => {
  it('puts a book title in italics and escapes what Markdown would read', () => {
    const source = { ...PRIDE, title: 'Pride *and* Prejudice', author: 'Jane [Austen]', publisher: 'T_Egerton' }
    expect(citation('apa', source, CHAPTER_3).markdown).toBe(
      '\\[Austen\\], J. (1813). *Pride \\*and\\* Prejudice*. T\\_Egerton. Chapter 3.',
    )
    expect(citation('mla', PRIDE, CHAPTER_3).markdown).toBe(
      'Austen, Jane. *Pride and Prejudice*. T. Egerton, 1813, ch. 3.',
    )
    expect(citation('chicago', PRIDE, PAGE_12).markdown).toBe(
      'Jane Austen, *Pride and Prejudice* (T. Egerton, 1813), 12.',
    )
  })

  it('makes an article’s address an autolink, and escapes one an autolink can’t hold', () => {
    const article: CitationSource = {
      kind: 'article',
      title: 'On_Reading',
      author: '',
      publisher: null,
      year: null,
      url: 'https://example.com/a_b?c=1',
    }
    expect(citation('mla', article, null).markdown).toBe('"On\\_Reading." <https://example.com/a_b?c=1>.')
    expect(citation('apa', { ...article, url: 'https://example.com/<b>' }, null).markdown).toBe(
      '*On\\_Reading*. (n.d.). https://example.com/\\<b\\>',
    )
  })
})
