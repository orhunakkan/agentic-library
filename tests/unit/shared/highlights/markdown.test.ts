import { describe, expect, it } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { HighlightView } from '~/shared/highlights/group.ts'
import {
  type ExportAllBook,
  exportAllFileName,
  exportFileName,
  frontMatter,
  toMarkdown,
  toMarkdownAll,
} from '~/shared/highlights/markdown.ts'

const origin = 'https://agenticlibrary.app'
const now = new Date('2026-11-04T23:30:00.000Z')

function highlight(
  id: string,
  text: string,
  place: { chapterIndex: number; title: string; label: string; position: number } | null,
  note: string | null = null,
): HighlightView {
  return {
    id,
    color: 'yellow',
    style: 'fill',
    note,
    tags: [],
    text,
    status: place ? 'ok' : 'missing',
    place: place && {
      chapterIndex: place.chapterIndex,
      chapterTitle: place.title,
      chapter: 'chapter-3',
      page: 2,
      pageHref: '/read/pride-and-prejudice/chapter-3/2',
      href: `/read/pride-and-prejudice/chapter-3/2#highlight-${id}`,
      label: place.label,
      position: place.position,
      start: 0,
      end: text.length,
    },
    createdAt: '2026-11-04T10:00:00.000Z',
    updatedAt: '2026-11-04T10:00:00.000Z',
  }
}

const book = { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen' }

/** A place at the top of chapter one's first page. */
const CHAPTER_ONE = { chapterIndex: 0, title: 'One', label: 'Ch. 1 · p. 1', position: 0 }

describe('toMarkdown', () => {
  it('writes the documented file: chapters, quoted passages, notes, links and the missing ones last', async () => {
    const md = toMarkdown(
      book,
      [
        highlight('gone', 'A passage the book no longer has.', null),
        highlight(
          '6f1c',
          'Mr. Bingley was good looking and gentlemanlike; he had a pleasant countenance, and easy, unaffected manners.',
          { chapterIndex: 2, title: 'Chapter 3', label: 'Ch. 3 · p. 2', position: 5 },
          'The first impression everyone shares.',
        ),
      ],
      { origin, now },
    )
    await expect(md).toMatchFileSnapshot('./__snapshots__/one-book.md')
  })

  it('quotes every line, blank ones too, and escapes lines that start with a Markdown marker', () => {
    const md = toMarkdown(
      book,
      [
        highlight(
          'a',
          '# not a heading\n\n- not a list\n  * nor this\n> nor a quote\n+ plus\n1. one\nplain',
          CHAPTER_ONE,
        ),
      ],
      { origin, now },
    )
    expect(md).toContain(
      '> \\# not a heading\n>\n> \\- not a list\n>   \\* nor this\n> \\> nor a quote\n> \\+ plus\n> 1\\. one\n> plain',
    )
  })

  it('keeps a note’s line breaks as written', () => {
    const md = toMarkdown(book, [highlight('a', 'x', CHAPTER_ONE, 'line one\nline two')], { origin, now })
    expect(md).toContain('> x\n\nline one\nline two\n\n[Ch. 1 · p. 1]')
  })

  it('writes a highlight’s tags as Obsidian tags on a line after the note', () => {
    const tagged = { ...highlight('a', 'x', CHAPTER_ONE, 'A note.'), tags: ['stoicism', 'to-research', 'café'] }
    const md = toMarkdown(book, [tagged], { origin, now })
    expect(md).toContain('> x\n\nA note.\n\n#stoicism #to-research #café\n\n[Ch. 1 · p. 1]')
    const unnoted = toMarkdown(book, [{ ...highlight('a', 'x', CHAPTER_ONE), tags: ['quotes'] }], { origin, now })
    expect(unnoted).toContain('> x\n\n#quotes\n\n[Ch. 1 · p. 1]')
  })

  it('separates highlights with rules, says one highlight in the singular, and handles none', () => {
    const one = toMarkdown(book, [highlight('a', 'x', CHAPTER_ONE)], { origin, now })
    expect(one).toContain('Jane Austen · 1 highlight ·')
    expect(one.match(/^---$/gm)).toHaveLength(2)
    const two = toMarkdown(
      book,
      [highlight('a', 'x', CHAPTER_ONE), highlight('b', 'y', { ...CHAPTER_ONE, position: 1 })],
      {
        origin,
        now,
      },
    )
    expect(two.match(/^---$/gm)).toHaveLength(3)
    expect(toMarkdown({ slug: 't', title: 'T', author: '' }, [], { origin, now })).toMatch(
      /\n---\n\n# T\n\n0 highlights · exported from Folio on 2026-11-04\n\nNo highlights yet\.\n$/,
    )
  })

  it('starts with properties that keep an awkward title one string and leave out an empty author', () => {
    const md = toMarkdown(
      { slug: privateBookSlug('11111111-1111-4111-8111-111111111111'), title: 'Notes: "Draft" #2', author: '' },
      [],
      { origin, now },
    )
    expect(md).toMatch(/^---\ntitle: "Notes: \\"Draft\\" #2"\nsource: "https:\/\/agenticlibrary\.app\//)
    expect(md).not.toContain('author:')
    expect(md).toContain('\nexported: 2026-11-04\n')
    expect(md).toContain('\n# Notes: "Draft" \\#2\n')
  })

  it('escapes passages and chapter titles for Obsidian, but leaves notes as written', () => {
    const md = toMarkdown(
      book,
      [
        highlight(
          'a',
          'A #tag, [[a link]], $x$, %%hidden%%, ==marked==, ^block, &lt; <b>bold</b> *a* _b_ `c` ~d~ a|b \\ done',
          { chapterIndex: 0, title: 'One *two* #three', label: 'Ch. 1 · p. 1', position: 0 },
          'A **bold** note with a #tag.',
        ),
      ],
      { origin, now },
    )
    expect(md).toContain(
      '> A \\#tag, \\[\\[a link\\]\\], \\$x\\$, \\%\\%hidden\\%\\%, \\=\\=marked\\=\\=, \\^block, \\&lt; \\<b\\>bold\\</b\\> \\*a\\* \\_b\\_ \\`c\\` \\~d\\~ a\\|b \\\\ done',
    )
    expect(md).toContain('## 1. One \\*two\\* \\#three')
    expect(md).toContain('\n\nA **bold** note with a #tag.\n\n')
  })
})

describe('frontMatter', () => {
  it('writes strings as JSON, numbers and dates bare, and lists one per line', () => {
    expect(
      frontMatter([
        ['a', 'x: y'],
        ['n', 3],
        ['d', { date: now }],
        ['l', ['p', 'q']],
      ]),
    ).toBe('---\na: "x: y"\nn: 3\nd: 2026-11-04\nl:\n  - "p"\n  - "q"\n---')
  })
})

describe('toMarkdownAll', () => {
  const at = (chapterIndex: number) => ({ chapterIndex, title: `Chapter ${chapterIndex + 1}`, label: 'p', position: 0 })
  const all = (over: Partial<ExportAllBook> & { slug: string }): ExportAllBook => ({
    title: over.slug,
    author: '',
    removed: false,
    highlights: [highlight(`${over.slug}-1`, 'x', at(0))],
    ...over,
  })

  it('orders books by title, case, accents and numbers considered, with removed books last', () => {
    const md = toMarkdownAll(
      [
        all({
          slug: 'old-book',
          title: 'A book no longer in the library',
          removed: true,
          highlights: [highlight('m', 'y', null)],
        }),
        all({ slug: 'book-10', title: 'Book 10' }),
        all({ slug: 'emile', title: 'Émile' }),
        all({ slug: 'book-2', title: 'book 2' }),
        all({ slug: 'zebra', title: 'Zebra' }),
        all({ slug: 'apple', title: 'apple' }),
      ],
      { origin, now },
    )
    const headings = md.match(/^## .*$/gm)
    expect(headings).toEqual([
      '## apple',
      '## book 2',
      '## Book 10',
      '## Émile',
      '## Zebra',
      '## A book no longer in the library',
    ])
  })

  it('writes the documented file: properties, counts, a section per book, ### chapters, no rule between books', async () => {
    const md = toMarkdownAll(
      [
        all({
          slug: 'pride-and-prejudice',
          title: 'Pride and Prejudice',
          author: 'Jane Austen',
          highlights: [highlight('p1', 'First.', at(5), 'A note.'), highlight('p2', 'Second.', at(6))],
        }),
        all({
          slug: 'old-book-slug',
          title: 'A book no longer in the library',
          removed: true,
          highlights: [highlight('m', 'Gone.', null, 'Kept.')],
        }),
      ],
      { origin, now },
    )
    await expect(md).toMatchFileSnapshot('./__snapshots__/all-books.md')
  })

  it('says "No highlights yet." once when there are no books', () => {
    const md = toMarkdownAll([], { origin, now })
    expect(md).toMatch(
      /\n# Folio highlights\n\n0 books · 0 highlights · 0 notes · exported from Folio on 2026-11-04\n\nNo highlights yet\.\n$/,
    )
    expect(md).toContain('\nbooks: 0\n')
  })
})

describe('citations in Markdown', () => {
  const source = {
    kind: 'book' as const,
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    publisher: 'T. Egerton',
    year: 1813,
    url: null,
  }

  it('ends each highlight with a Cite line in the chosen style, and names the style in the properties', () => {
    const md = toMarkdown(
      { ...book, source },
      [highlight('a', 'x', { ...CHAPTER_ONE, chapterIndex: 2 }, 'A note.'), highlight('gone', 'y', null)],
      { origin, now, cite: 'mla' },
    )
    expect(md).toContain('\nnotes: 1\ncite: "mla"\ntags:\n')
    expect(md).toContain(
      '> x\n\nA note.\n\n[Ch. 1 · p. 1](https://agenticlibrary.app/read/pride-and-prejudice/chapter-3/2#highlight-a)\n\nCite: Austen, Jane. *Pride and Prejudice*. T. Egerton, 1813, ch. 3.\n',
    )
    expect(md).toContain('> y\n\nCite: Austen, Jane. *Pride and Prejudice*. T. Egerton, 1813.\n')
  })

  it('cites a book with no source by its title and author alone', () => {
    const md = toMarkdown(book, [highlight('a', 'x', CHAPTER_ONE)], { origin, now, cite: 'apa' })
    expect(md).toContain('\n\nCite: Austen, J. (n.d.). *Pride and Prejudice*. Chapter 1.\n')
  })

  it('cites each book of all of them by its own source, and a removed book not at all', () => {
    const md = toMarkdownAll(
      [
        {
          ...book,
          source: { ...source, publisher: null },
          removed: false,
          highlights: [highlight('a', 'x', CHAPTER_ONE)],
        },
        {
          slug: 'gone-book',
          title: 'A book no longer in the library',
          author: '',
          removed: true,
          highlights: [highlight('m', 'y', null)],
        },
      ],
      { origin, now, cite: 'chicago' },
    )
    expect(md).toContain('\nnotes: 0\ncite: "chicago"\ntags:\n')
    expect(md).toContain('\n\nCite: Jane Austen, *Pride and Prejudice* (1813), chap. 1.\n')
    expect(md.match(/^Cite: /gm)).toHaveLength(1)
  })

  it('writes no Cite line and no cite property when no style is chosen', () => {
    const md = toMarkdown({ ...book, source }, [highlight('a', 'x', CHAPTER_ONE)], { origin, now, cite: null })
    expect(md).toBe(toMarkdown(book, [highlight('a', 'x', CHAPTER_ONE)], { origin, now }))
    expect(md).not.toContain('Cite:')
    expect(md).not.toContain('cite:')
  })
})

describe('exportAllFileName', () => {
  it('is folio-highlights with the UTC date and the format’s extension', () => {
    expect(exportAllFileName(now, 'md')).toBe('folio-highlights-2026-11-04.md')
    expect(exportAllFileName(now, 'csv')).toBe('folio-highlights-2026-11-04.csv')
    expect(exportAllFileName(now, 'json')).toBe('folio-highlights-2026-11-04.json')
  })
})

describe('exportFileName', () => {
  it('uses the slug for a catalogue book and the title for a private one', () => {
    expect(exportFileName('pride-and-prejudice', 'Pride and Prejudice', 'md')).toBe('pride-and-prejudice-highlights.md')
    expect(exportFileName(privateBookSlug('6f1c0000-0000-4000-8000-000000000000'), 'Field Notes: Spring', 'csv')).toBe(
      'field-notes-spring-highlights.csv',
    )
    expect(exportFileName(privateBookSlug('6f1c0000-0000-4000-8000-000000000000'), '???', 'json')).toBe(
      'book-highlights.json',
    )
  })
})
