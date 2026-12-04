import { describe, expect, it } from 'vitest'
import type { DraftChapter } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { decodeText, readTextFile } from '~/shared/import/text'
import { words } from '../../../fixtures/zip'

const utf8 = (text: string) => new TextEncoder().encode(text)
const texts = (chapter: DraftChapter | undefined) =>
  (chapter?.blocks ?? []).map((b) => (b.type === 'paragraph' || b.type === 'heading' ? b.runs : b))

describe('decodeText', () => {
  it('reads UTF-8, with or without its byte-order mark', () => {
    expect(decodeText(utf8('Café\n'))).toBe('Café\n')
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('Café')]))).toBe('Café')
  })

  it('reads UTF-16 in either byte order from its byte-order mark', () => {
    const little = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0xe9, 0x00])
    const big = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0xe9])
    expect(decodeText(little)).toBe('Hé')
    expect(decodeText(big)).toBe('Hé')
  })

  it('falls back to Windows-1252 when the bytes are not UTF-8', () => {
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x6f, 0x6b, 0x94]))).toBe('Café “ok”')
  })

  it('makes every line end a newline', () => {
    expect(decodeText(utf8('one\r\ntwo\rthree\n'))).toBe('one\ntwo\nthree\n')
  })
})

describe('readTextFile', () => {
  it('joins the lines of a paragraph and splits paragraphs at blank lines', () => {
    const book = readTextFile(
      utf8('It was a bright\ncold day in April.\n\n  \nThe clocks were\nstriking thirteen.\n'),
      'day.txt',
    )
    expect(book).toMatchObject({ title: 'day', author: '', language: 'en', details: NO_DETAILS, cover: null })
    expect(book.chapters).toEqual([
      {
        title: 'day',
        blocks: [
          { type: 'paragraph', runs: [{ text: 'It was a bright cold day in April.' }] },
          { type: 'paragraph', runs: [{ text: 'The clocks were striking thirteen.' }] },
        ],
      },
    ])
  })

  it('reads a file with no blank line one paragraph per line', () => {
    const book = readTextFile(utf8('First line.\nSecond line.\r\nThird line.'), 'lines.txt')
    expect(book.chapters[0]?.blocks).toHaveLength(3)
    expect(texts(book.chapters[0])[2]).toEqual([{ text: 'Third line.' }])
  })

  it('finds chapters from CHAPTER lines and Roman numerals', () => {
    const body = (n: number) => `${words(60, `w${n}`)}\n${words(60, `w${n}`)}`
    const text = [
      'A short preface.',
      'CHAPTER I.',
      body(1),
      'CHAPTER II. The Return',
      body(2),
      'III',
      body(3),
      'Chapter one is mentioned in this long sentence, which is a paragraph and not a heading at all.',
    ].join('\n\n')
    const book = readTextFile(utf8(text), 'novel.txt')
    expect(book.chapters.map((c) => c.title)).toEqual(['CHAPTER I.', 'CHAPTER II. The Return', 'III'])
    expect(book.chapters[2]?.blocks.at(-1)).toMatchObject({ type: 'paragraph' })
  })

  it('takes a paragraph that starts with a heading word as a heading only when it is one line', () => {
    const book = readTextFile(utf8('Part of the reason\nwas the rain.\n\nPart Two'), 'x.txt')
    expect(book.chapters[0]?.blocks).toEqual([
      { type: 'paragraph', runs: [{ text: 'Part of the reason was the rain.' }] },
      { type: 'heading', level: 3, runs: [{ text: 'Part Two' }] },
    ])
  })

  it('reads a chapter label with its title on the next line as one heading, as Gutenberg often writes them', () => {
    const chapter = (label: string, title: string) => `${label}\n${title}\n\n${words(150)}\n\n`
    const text =
      chapter('CHAPTER I.', 'Down the Rabbit-Hole') +
      chapter('CHAPTER II.', 'The Pool of Tears') +
      chapter('III', 'A Caucus-Race')
    const book = readTextFile(utf8(text), 'alice.txt')
    expect(book.chapters.map((c) => c.title)).toEqual([
      'CHAPTER I. Down the Rabbit-Hole',
      'CHAPTER II. The Pool of Tears',
      'III A Caucus-Race',
    ])
  })

  it('keeps two lines as a paragraph when the first is more than a chapter label', () => {
    const book = readTextFile(
      utf8(
        'Chapter and verse\nwere quoted.\n\nBook 2: The Sea\nand what came after it in a very long line of text indeed.',
      ),
      'x.txt',
    )
    expect(book.chapters[0]?.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph'])
  })

  it('keeps a book with no headings as one chapter named for the file', () => {
    const book = readTextFile(utf8(`${words(300)}\n\n${words(300)}`), 'my_long-essay.txt')
    expect(book.title).toBe('my long essay')
    expect(book.chapters.map((c) => c.title)).toEqual(['my long essay'])
    expect(book.chapters[0]?.blocks).toHaveLength(2)
  })

  it('cleans control characters out of the text', () => {
    const book = readTextFile(utf8('Bell\u0007 and\ttab.'), 'x.txt')
    expect(texts(book.chapters[0])).toEqual([[{ text: 'Bell and tab.' }]])
  })

  it('reads a Project Gutenberg file’s details and keeps only the book between its markers', () => {
    const text = [
      'The Project Gutenberg eBook of Pride and Prejudice',
      '',
      'This ebook is for the use of anyone anywhere.',
      '',
      'Title: Pride and Prejudice',
      '',
      'Author: Jane Austen',
      '',
      'Release date: June 1, 1998 [eBook #1342]',
      '',
      'Language: French',
      '',
      '*** START OF THE PROJECT GUTENBERG EBOOK PRIDE AND PREJUDICE ***',
      '',
      'It is a truth universally acknowledged.',
      '',
      '*** END OF THE PROJECT GUTENBERG EBOOK PRIDE AND PREJUDICE ***',
      '',
      'Updated editions will replace the previous one.',
    ].join('\r\n')
    const book = readTextFile(utf8(text), 'pg1342.txt')
    expect(book).toMatchObject({ title: 'Pride and Prejudice', author: 'Jane Austen', language: 'fr' })
    expect(texts(book.chapters[0])).toEqual([[{ text: 'It is a truth universally acknowledged.' }]])
  })

  it('reads an older Gutenberg marker, and a language it has no tag for as English', () => {
    const text = 'Title: Kalevala\nLanguage: Latin\n\n*** START OF THIS PROJECT GUTENBERG EBOOK KALEVALA ***\n\nRuno.\n'
    const book = readTextFile(utf8(text), 'kalevala.txt')
    expect(book).toMatchObject({ title: 'Kalevala', author: '', language: 'en' })
    expect(texts(book.chapters[0])).toEqual([[{ text: 'Runo.' }]])
  })

  it.each([
    ['English', 'en'],
    ['German', 'de'],
    ['Spanish', 'es'],
    ['Italian', 'it'],
    ['Portuguese', 'pt'],
    ['Dutch', 'nl'],
    ['Finnish', 'fi'],
  ])('tags a Gutenberg book in %s as %s', (name, tag) => {
    const text = `Language: ${name}\n*** START OF THE PROJECT GUTENBERG EBOOK X ***\nText.`
    expect(readTextFile(utf8(text), 'x.txt').language).toBe(tag)
  })

  it('leaves the details alone when Title lines are not in a Gutenberg header', () => {
    const book = readTextFile(utf8('Title: Not a header\n\nSome text.'), 'plain.txt')
    expect(book.title).toBe('plain')
    expect(book.chapters[0]?.blocks).toHaveLength(2)
  })
})
