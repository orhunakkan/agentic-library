import { describe, expect, it } from 'vitest'
import { findPassage, MAX_MATCHES } from '~/shared/highlights/find-passage'
import { type BookPage, chapterPageText } from '~/shared/highlights/page-text'

/** Pages as a book has them, from each one's HTML. */
const pages = (...htmls: string[]): BookPage[] =>
  htmls.map((html, i) => ({
    chapterIndex: 0,
    chapterTitle: 'One',
    chapterSlug: 'one',
    page: i + 1,
    href: `/read/book/one/${i + 1}`,
    label: `Ch. 1 · p. ${i + 1}`,
    text: chapterPageText(html),
  }))

/** The book's own text where `text` was found, which must be on page `pageIndex`. */
function foundText(book: BookPage[], text: string, context = {}, pageIndex = 0): string | undefined {
  const result = findPassage(book, text, context)
  if (!('found' in result)) throw new Error(JSON.stringify(result))
  expect(result.found.pageIndex).toBe(pageIndex)
  return book[pageIndex]?.text.slice(result.found.start, result.found.end)
}

describe('findPassage', () => {
  it('finds a passage on a later page, by offsets that cut out the book’s own text', () => {
    const book = pages('<p>Call me Ishmael.</p>', '<p>Some <em>years</em> ago</p>')
    expect(findPassage(book, 'years', {})).toEqual({ found: { pageIndex: 1, start: 5, end: 10 } })
    expect(foundText(book, 'Some years ago', {}, 1)).toBe('Some years ago')
  })

  it('finds a passage over a paragraph break, where the page’s text has no space', () => {
    const book = pages('<p>The end.</p><p>A start.</p>')
    expect(foundText(book, 'end.\n\nA start')).toBe('end.A start')
    expect(foundText(pages('<p>one\n   two</p>'), 'one two')).toBe('one\n   two')
  })

  it('reads curly quotes as straight ones, and en and em dashes as hyphens, either way round', () => {
    const curly = pages('<p>“It’s late”—he said, 9–10.</p>')
    expect(foundText(curly, '"It\'s late"-he said, 9-10')).toBe('“It’s late”—he said, 9–10')
    const straight = pages('<p>"It\'s late"-he said</p>')
    expect(foundText(straight, '“It’s late”—he said')).toBe('"It\'s late"-he said')
  })

  it('looks past soft hyphens and no-break spaces, in the book or in the text', () => {
    expect(foundText(pages('<p>An ex\u00adcel\u00adlent&nbsp;day</p>'), 'excellent day')).toBe(
      'ex\u00adcel\u00adlent\u00a0day',
    )
    expect(foundText(pages('<p>An excellent day</p>'), 'ex\u00adcellent\u00a0day')).toBe('excellent day')
  })

  it('keeps case, and leaves the space around a passage out of it', () => {
    const book = pages('<p>The cat. the cat.</p>')
    expect(findPassage(book, ' the cat ', {})).toEqual({ found: { pageIndex: 0, start: 9, end: 16 } })
  })

  it('keeps its offsets right after characters of two code units', () => {
    expect(foundText(pages('<p>😀 — 😀 smile 😀</p>'), 'smile 😀')).toBe('smile 😀')
  })

  it('answers none for words the book lacks, words split between two pages, and nothing but space', () => {
    const book = pages('<p>The end of one</p>', '<p>page is here</p>')
    for (const text of ['whale', 'one page', ' \u00ad\n', ''])
      expect(findPassage(book, text, {}), text).toEqual({ none: true })
  })

  it('answers every place of a repeated passage with the text around it, and one of them when given that', () => {
    const book = pages('<p>He sat down. She sat down.</p>', '<p>They sat down again.</p>')
    const result = findPassage(book, 'sat down', {})
    if (!('many' in result)) throw new Error('not many')
    expect(result.many).toEqual([
      { pageIndex: 0, start: 3, end: 11, before: 'He ', after: '. She sat down.' },
      { pageIndex: 0, start: 17, end: 25, before: 'He sat down. She ', after: '.' },
      { pageIndex: 1, start: 5, end: 13, before: 'They ', after: ' again.' },
    ])
    for (const { pageIndex, start, end, before, after } of result.many)
      expect(findPassage(book, 'sat down', { before, after })).toEqual({ found: { pageIndex, start, end } })
    expect(findPassage(book, 'sat down', { before: 'She' })).toEqual({ found: { pageIndex: 0, start: 17, end: 25 } })
    expect(findPassage(book, 'sat down', { after: 'again' })).toEqual({ found: { pageIndex: 1, start: 5, end: 13 } })
  })

  it('needs the context to sit directly against the passage', () => {
    const book = pages('<p>He slowly sat down.</p>')
    expect(findPassage(book, 'sat down', { before: 'He' })).toEqual({ none: true })
    expect(findPassage(book, 'sat down', { before: 'slowly', after: '!' })).toEqual({ none: true })
  })

  it('tells apart a match whose surroundings end another’s, when given exactly its own', () => {
    const book = pages('<p>Amen.</p>', '<p>So be it. Amen. Go.</p>', '<p>it. Amen. Go.</p>')
    expect(findPassage(book, 'Amen.', { before: '', after: '' })).toEqual({ found: { pageIndex: 0, start: 0, end: 5 } })
    expect(findPassage(book, 'Amen.', { before: 'it. ', after: ' Go.' })).toEqual({
      found: { pageIndex: 2, start: 4, end: 9 },
    })
    expect(findPassage(book, 'Amen.', { before: 'it.' })).toHaveProperty('many')
  })

  it('tells such a match apart when the text before it was cut short of half a character', () => {
    const smiles = '😀'.repeat(99)
    const book = pages(`<p>😀😀${smiles} word!</p>`, `<p>z${smiles} word!</p>`)
    const result = findPassage(book, 'word', {})
    expect('many' in result && result.many.map((match) => match.before)).toEqual([`${smiles} `, `z${smiles} `])
    expect(findPassage(book, 'word', { before: `${smiles} `, after: '!' })).toEqual({
      found: { pageIndex: 0, start: 203, end: 207 },
    })
  })

  it('gives at most 200 characters either side, never half a character, and at most ten matches', () => {
    const book = pages(`<p>${'a'.repeat(50)}${'😀'.repeat(150)}b word c${'d'.repeat(300)}</p>`, '<p>word</p>')
    const result = findPassage(book, 'word', {})
    if (!('many' in result)) throw new Error('not many')
    const [first] = result.many
    expect(first?.before).toBe(`${'😀'.repeat(99)}b `)
    expect(first?.after).toHaveLength(200)
    expect(first?.before.isWellFormed()).toBe(true)
    const many = findPassage(pages('<p>no no no no no no no no no no no no</p>'), 'no', {})
    expect('many' in many && many.many).toHaveLength(MAX_MATCHES)
  })

  it('finds every overlapping place, and one that starts inside a false start', () => {
    const starts = (html: string, text: string) => {
      const result = findPassage(pages(html), text, {})
      return 'many' in result ? result.many.map((match) => match.start) : result
    }
    expect(starts('<p>xababab</p>', 'abab')).toEqual([1, 3])
    expect(starts('<p>aabaabaaab</p>', 'aabaaa')).toEqual({ found: { pageIndex: 0, start: 3, end: 9 } })
  })

  /**
   * A search that goes over the text again from each place takes ten seconds over the longest book, with the server
   * held up meanwhile. Its time grows with the passage's length and this one's doesn't, however slow the machine.
   */
  it.each<[string, (length: number) => [text: string, around: string | undefined]]>([
    ['of one letter', (length) => ['a'.repeat(length), undefined]],
    ['with all of the text in reach either side', (length) => ['a'.repeat(length), 'a'.repeat(Math.min(200, length))]],
    ['with a little less of that text', (length) => ['a'.repeat(length), 'a'.repeat(Math.min(199, length))]],
    ['that almost matches everywhere', (length) => [`${'a'.repeat(length / 2)}b${'a'.repeat(length / 2)}`, undefined]],
  ])('takes no longer over a long passage than a short one: one %s, in a book of nothing else', (_what, passage) => {
    const book = pages(...Array.from({ length: 4 }, () => `<pre>${'a'.repeat(400_000)}</pre>`))
    const timed = (length: number) => {
      const [text, around] = passage(length)
      const started = performance.now()
      expect(findPassage(book, text, { before: around, after: around })).not.toHaveProperty('found')
      return performance.now() - started
    }
    const short = timed(40)
    expect(timed(3_998)).toBeLessThan(5 * short + 200)
  })
})
