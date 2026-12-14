import { describe, expect, it } from 'vitest'
import { passageSnippet, searchBook } from '~/shared/content/book-search'
import type { ChapterBook, PagedBook } from '~/shared/content/schema'

const chapterBook: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: ['<p>There is one mind common to all individual men.</p>', '<p>Every man is an inlet to the same.</p>'],
    },
    {
      id: 'ch_2',
      slug: 'nature',
      title: 'Nature',
      pages: ['<p>To go into <em>solitude</em>, a man needs to retire.</p>'],
    },
  ],
}

const pagedBook: PagedBook = {
  kind: 'paged',
  slug: 'mystics',
  startPage: 7,
  endPage: 8,
  chapters: [{ id: 'ch_1', title: 'Rúmí', startPage: 7, endPage: 8, children: [] }],
  pages: [
    {
      pageNumber: 7,
      blocks: [
        {
          id: 'b',
          type: 'paragraph',
          alignment: 'justify',
          content: [
            { type: 'text', text: 'Listen to the reed, ' },
            { type: 'text', text: 'how it complains', gloss: 'x' },
          ],
        },
      ],
      footnotes: [],
    },
    {
      pageNumber: 8,
      blocks: [
        {
          id: 'c',
          type: 'paragraph',
          alignment: 'justify',
          content: [{ type: 'text', text: 'Of separation from the reed-bed.' }],
        },
      ],
      footnotes: [],
    },
  ],
}

describe('searchBook', () => {
  it('finds words across chapter pages and links to the screen page', () => {
    const results = searchBook(chapterBook, 'man')
    expect(results.map((r) => r.href)).toEqual(['/read/essays/history/2', '/read/essays/nature'])
    expect(results[0]?.chapterTitle).toBe('History')
  })

  it('strips markup and highlights the matched words in a snippet', () => {
    const [hit] = searchBook(chapterBook, 'solitude')
    expect(hit?.snippet.map((s) => s.text).join('')).toContain('To go into solitude, a man')
    expect(hit?.snippet.filter((s) => s.hit).map((s) => s.text)).toEqual(['solitude'])
  })

  it('requires every word of the query within one paragraph, ignoring accents', () => {
    expect(searchBook(chapterBook, 'MIND individual').map((r) => r.href)).toEqual(['/read/essays/history'])
    expect(searchBook(pagedBook, 'reed separation').map((r) => r.href)).toEqual(['/read/mystics/8'])
  })

  it('returns nothing for queries shorter than two characters', () => {
    expect(searchBook(chapterBook, 'a')).toEqual([])
  })

  it('caps the result count', () => {
    expect(searchBook(chapterBook, 'the', { limit: 1 })).toHaveLength(1)
  })

  describe('for X-Ray’s mentions', () => {
    const novel: ChapterBook = {
      kind: 'chapter',
      slug: 'novel',
      chapters: [
        {
          id: 'ch_1',
          slug: 'one',
          title: 'One',
          pages: [
            '<p>Mr. Darcy danced once. Darcy’s pride was noted.</p>',
            '<p>Hope was lost, and hope was found.</p>',
            '<p>Lady Catherine de Bourgh arrived.</p>',
          ],
        },
        {
          id: 'ch_2',
          slug: 'two',
          title: 'Two',
          pages: ['<p>Darcy and Mr. Bingley walked; darcy is a word here.</p>', '<p>The entail troubled them.</p>'],
        },
      ],
    }

    it('matches a phrase’s words next to each other, as whole words or with a possessive', () => {
      const hits = searchBook(novel, 'Mr. Darcy', { phrase: true })
      expect(hits.map((r) => r.href)).toEqual(['/read/novel/one'])
      expect(hits[0]?.snippet.filter((s) => s.hit).map((s) => s.text)).toEqual(['Mr. Darcy'])
      expect(searchBook(novel, 'Bingley Darcy', { phrase: true })).toEqual([])
      expect(searchBook(novel, 'Darc', { phrase: true })).toEqual([])
      expect(searchBook(novel, 'Darcy', { phrase: true }).map((r) => r.href)).toEqual([
        '/read/novel/one',
        '/read/novel/two',
      ])
    })

    it('matches a capitalised word of the query only where the text capitalises it too', () => {
      const hope = (capitals: boolean) =>
        searchBook(novel, 'Hope', { phrase: true, capitals }).flatMap((r) => r.snippet.filter((s) => s.hit))
      expect(hope(true).map((s) => s.text)).toEqual(['Hope'])
      expect(hope(false).map((s) => s.text)).toEqual(['Hope', 'hope'])
      expect(searchBook(novel, 'Lady Catherine de Bourgh', { phrase: true, capitals: true })).toHaveLength(1)
      expect(searchBook(novel, 'entail', { phrase: true, capitals: true })).toHaveLength(1)
    })

    it('stops at the page index given, inclusive', () => {
      expect(searchBook(novel, 'Darcy', { phrase: true, upTo: 2 }).map((r) => r.href)).toEqual(['/read/novel/one'])
      expect(searchBook(novel, 'Darcy', { phrase: true, upTo: 3 })).toHaveLength(2)
      expect(searchBook(pagedBook, 'reed', { upTo: 0 }).map((r) => r.href)).toEqual(['/read/mystics/7'])
    })
  })
})

describe('passageSnippet', () => {
  const marked = (snippet: { text: string; hit: boolean }[]) =>
    snippet.map((part) => (part.hit ? `[${part.text}]` : part.text)).join('')

  it('marks the words of the query as prefixes, with accents folded, in the first block holding them all', () => {
    const text = 'A café on the corner.\n\nThe Café was full, and the crème was cold.'
    expect(marked(passageSnippet(text, 'cafe crem'))).toBe('The [Café] was full, and the [crème] was cold.')
  })

  it('marks a hyphenated word by any of its parts, as Postgres indexes them', () => {
    expect(marked(passageSnippet('Trust thyself: self-reliance is the aversion of conformity.', 'reli'))).toBe(
      'Trust thyself: [self-reliance] is the aversion of conformity.',
    )
    expect(marked(passageSnippet('Ishmael’s story begins.', 'story ishmael'))).toBe('[Ishmael’s] [story] begins.')
  })

  it('falls back to the first block with any word, then to the first block’s opening words, unmarked', () => {
    const text = 'Nothing here.\n\nOnly the whale.\n\nThe whale and the sea.'
    expect(marked(passageSnippet(text, 'whale ship'))).toBe('Only the [whale].')
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ')
    expect(passageSnippet(`${long}\n\nMore.`, 'absent')).toEqual([
      { text: `${Array.from({ length: 16 }, (_, i) => `w${i}`).join(' ')}…`, hit: false },
    ])
  })

  it('keeps words around the first hit, with ellipses where it cuts', () => {
    const words = Array.from({ length: 40 }, (_, i) => `w${i}`)
    words[20] = 'target'
    const snippet = marked(passageSnippet(words.join(' '), 'targ'))
    expect(snippet).toBe(`…w10 w11 w12 w13 w14 w15 w16 w17 w18 w19 [target] ${words.slice(21, 37).join(' ')}…`)
  })

  it('is empty for an empty page', () => {
    expect(passageSnippet('', 'anything')).toEqual([])
  })
})

describe('words with combining marks', () => {
  const marked = (snippet: { text: string; hit: boolean }[]) =>
    snippet.map((part) => (part.hit ? `[${part.text}]` : part.text)).join('')
  /** "résumé" stored decomposed, as e followed by a combining acute accent. */
  const resume = 'résumé'.normalize('NFD')

  it('keeps a decomposed accent inside its word, so a passage marks it', () => {
    expect(marked(passageSnippet(`First block.\n\nHer ${resume} was long.`, 'resume'))).toBe(
      `Her [${resume}] was long.`,
    )
  })

  it('marks a word written with vowel signs, as Hindi is', () => {
    expect(marked(passageSnippet('पहला।\n\nमैं हिन्दी पढ़ता हूँ', 'हिन्दी'))).toBe('मैं [हिन्दी] पढ़ता हूँ')
  })

  it('finds a decomposed word inside one book', () => {
    const book: ChapterBook = {
      kind: 'chapter',
      slug: 'cv',
      chapters: [{ id: 'ch_1', slug: 'one', title: 'One', pages: [`<p>Her ${resume} was long.</p>`] }],
    }
    expect(searchBook(book, 'resume was').map((hit) => marked(hit.snippet))).toEqual([`Her [${resume}] [was] long.`])
  })
})
