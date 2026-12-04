import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BookBlock } from '~/shared/import/blocks'
import { readFb2 } from '~/shared/import/fb2'
import { makeFb2, makeZip, words } from '../../../fixtures/zip'

const image = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const section = (title: string, inner = `<p>${words(150)}</p>`) =>
  `<section><title><p>${title}</p></title>${inner}</section>`
const blocksOf = async (body: string, notes?: string) =>
  (await readFb2(makeFb2({ body, notes }), 'x.fb2')).chapters.flatMap((c) => c.blocks)

describe('readFb2', () => {
  it('makes top-level sections chapters, and the sections in them subheadings', async () => {
    const body = `<title><p>A Test Book</p></title>${section('One', `<p>${words(150)}</p>${section('One, part two', '<p>More.</p>')}`)}${section('Two')}${section('Three')}`
    const book = await readFb2(makeFb2({ body }), 'book.fb2')
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
    expect(book.chapters[0]?.blocks.slice(1)).toEqual([
      { type: 'heading', level: 3, runs: [{ text: 'One, part two' }] },
      { type: 'paragraph', runs: [{ text: 'More.' }] },
    ])
    expect(JSON.stringify(book.chapters)).not.toContain('A Test Book')
  })

  it('joins a title of several paragraphs into one heading', async () => {
    const book = await readFb2(
      makeFb2({ body: '<section><title><p>Part I</p><p>The Return</p></title><p>Text.</p></section>' }),
      'x.fb2',
    )
    expect(book.chapters[0]?.blocks[0]).toEqual({ type: 'heading', level: 3, runs: [{ text: 'Part I The Return' }] })
  })

  it('reads styles, subtitles, epigraphs, citations and tables, and drops empty lines', async () => {
    const blocks = await blocksOf(
      '<section><epigraph><p>Quoted.</p><text-author>Someone</text-author></epigraph>' +
        '<p><emphasis>Leaning</emphasis> and <strong>bold</strong>.</p><empty-line/><subtitle>* * *</subtitle>' +
        '<cite><p>Cited.</p></cite><table><tr><th>Head</th></tr><tr><td>Cell</td></tr></table></section>',
    )
    expect(blocks).toEqual<BookBlock[]>([
      { type: 'blockquote', paragraphs: [[{ text: 'Quoted.' }], [{ text: 'Someone' }]] },
      {
        type: 'paragraph',
        runs: [{ text: 'Leaning', style: 'em' }, { text: ' and ' }, { text: 'bold', style: 'strong' }, { text: '.' }],
      },
      /** The only heading of a book of one chapter is its top subheading. */
      { type: 'heading', level: 3, runs: [{ text: '* * *' }] },
      { type: 'blockquote', paragraphs: [[{ text: 'Cited.' }]] },
      { type: 'table', head: [], body: [[[{ text: 'Head' }]], [[{ text: 'Cell' }]]] },
    ])
  })

  it('reads the text of a named style, with the markup inside it', async () => {
    const blocks = await blocksOf(
      '<section><p>Hello <style name="x">styled <emphasis>here</emphasis></style> end</p></section>',
    )
    expect(blocks).toEqual<BookBlock[]>([
      { type: 'paragraph', runs: [{ text: 'Hello styled ' }, { text: 'here', style: 'em' }, { text: ' end' }] },
    ])
  })

  it('makes each stanza of a poem a paragraph with a line break after each line', async () => {
    const blocks = await blocksOf(
      '<section><poem><title><p>Song</p></title><stanza><v>First line,</v><v>second line.</v></stanza><stanza><v>Again.</v></stanza></poem></section>',
    )
    expect(blocks).toEqual<BookBlock[]>([
      { type: 'paragraph', runs: [{ text: 'Song', style: 'strong' }] },
      { type: 'paragraph', runs: [{ text: 'First line,' }, { br: true }, { text: 'second line.' }] },
      { type: 'paragraph', runs: [{ text: 'Again.' }] },
    ])
  })

  it('turns a link to a note into the note, as an EPUB footnote is', async () => {
    const blocks = await blocksOf(
      '<section><p>A claim<a l:href="#n1" type="note">[1]</a> and <a l:href="https://example.com">a link</a>.</p></section>',
      '<title><p>Notes</p></title><section id="n1"><title><p>1</p></title><p>The source.</p><p>More of it.</p></section>',
    )
    expect(blocks).toEqual<BookBlock[]>([
      {
        type: 'paragraph',
        runs: [
          { text: 'A claim' },
          { note: '[1]', body: [[{ text: 'The source.' }], [{ text: 'More of it.' }]] },
          { text: ' and a link.' },
        ],
      },
    ])
  })

  it('keeps pictures from its binaries, and its cover page as the cover', async () => {
    const wide = image('wide.png')
    const cover = image('cover.jpg')
    const book = await readFb2(
      makeFb2({
        body: '<section><p>Before.</p><image l:href="#map.png" title="The map"/><image l:href="#gone.png"/></section>',
        cover: 'cover.jpg',
        binaries: [
          { id: 'map.png', type: 'image/png', data: wide },
          { id: 'cover.jpg', type: 'image/jpeg', data: cover },
        ],
      }),
      'x.fb2',
    )
    expect(book.pictures).toEqual([
      { key: 'map.png', bytes: wide, type: 'image/png' },
      { key: 'gone.png', problem: 'missing' },
    ])
    expect(book.chapters[0]?.blocks.slice(1)).toEqual([
      { type: 'image', image: 1, alt: '', caption: [{ text: 'The map' }] },
      { type: 'image', image: 2, alt: '' },
    ])
    expect(book.cover).toMatchObject({ bytes: cover, from: 'fb2', info: { type: 'image/jpeg', width: 400 } })
  })

  it('has no cover when its cover page names no picture it holds', async () => {
    const book = await readFb2(makeFb2({ body: '<section><p>x</p></section>', cover: 'nothing.jpg' }), 'x.fb2')
    expect(book.cover).toBeNull()
  })

  it('takes its details from the description, naming each author', async () => {
    const book = await readFb2(
      makeFb2({
        title: 'The Twelve Chairs',
        authors: [
          { first: 'Ilya', last: 'Ilf' },
          { first: 'Yevgeny', middle: 'Petrovich', last: 'Petrov' },
          { nickname: 'Odessa' },
        ],
        lang: 'ru',
        annotation: '<p>A hunt for <emphasis>chairs</emphasis>.</p><p>Twelve of them.</p>',
        sequence: { name: 'Ostap Bender', number: '1' },
        publisher: 'Zemlya i Fabrika',
        year: '1928',
        isbn: '978-0-14-143951-8',
        body: '<section><p>x</p></section>',
      }),
      'chairs.fb2',
    )
    expect(book).toMatchObject({
      title: 'The Twelve Chairs',
      author: 'Ilya Ilf, Yevgeny Petrovich Petrov, Odessa',
      language: 'ru',
    })
    expect(book.details).toEqual({
      description: 'A hunt for chairs.\n\nTwelve of them.',
      isbn: '9780141439518',
      publisher: 'Zemlya i Fabrika',
      publishedYear: 1928,
      series: 'Ostap Bender',
      seriesNumber: 1,
    })
  })

  it('falls back to the file name and English with no title or language', async () => {
    const book = await readFb2(
      makeFb2({ title: '', lang: '', authors: [], body: '<section><p>x</p></section>' }),
      'old_book.fb2',
    )
    expect(book).toMatchObject({ title: 'old book', author: '', language: 'en' })
  })

  it('reads a file in the Windows-1251 its declaration names', async () => {
    const fb2 = makeFb2({
      title: 'Война и мир',
      authors: [{ first: 'Лев', last: 'Толстой' }],
      lang: 'ru',
      body: '<section><p>Ну, князь. Ёлка.</p></section>',
      encoding: 'windows-1251',
    })
    const book = await readFb2(fb2, 'war.fb2')
    expect(book).toMatchObject({ title: 'Война и мир', author: 'Лев Толстой' })
    expect(book.chapters[0]?.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'Ну, князь. Ёлка.' }] }])
  })

  it('reads the first .fb2 in a .fb2.zip', async () => {
    const fb2 = makeFb2({ title: 'Zipped', body: '<section><p>Inside.</p></section>' })
    const zip = makeZip([
      { name: '__MACOSX/._book.fb2', data: 'junk' },
      { name: 'readme.txt', data: 'Not the book.' },
      { name: 'book.FB2', data: fb2 },
    ])
    const book = await readFb2(zip, 'book.fb2.zip')
    expect(book).toMatchObject({ title: 'Zipped', chapters: [{ blocks: [{ runs: [{ text: 'Inside.' }] }] }] })
    await expect(readFb2(makeZip([{ name: 'a.txt', data: 'x' }]), 'none.fb2.zip')).rejects.toThrow(/no .fb2 file/)
  })

  it('refuses a file with no FictionBook body', async () => {
    await expect(readFb2(new TextEncoder().encode('<html><p>Not FB2</p></html>'), 'x.fb2')).rejects.toThrow(/<body>/)
  })
})
