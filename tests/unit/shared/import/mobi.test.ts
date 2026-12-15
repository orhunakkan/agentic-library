import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PUBLISHER_MAX } from '~/shared/import/limits'
import { type MobiParts, readMobiParts } from '~/shared/import/mobi'
import { words } from '../../../fixtures/zip'

const image = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const png = image('wide.png')

/** A Kindle book's parts with nothing in them but what a test gives. */
const parts = (given: Partial<MobiParts> = {}): MobiParts => ({
  title: 'Tides',
  authors: ['Ada Tester'],
  language: 'en',
  description: null,
  publisher: null,
  published: null,
  isbn: null,
  pageProgression: null,
  sections: [{ html: '<p>Hello.</p>', tocTitle: null }],
  pictures: new Map(),
  cover: null,
  ...given,
})

const section = (html: string, tocTitle: string | null = null) => ({ html, tocTitle })

describe('readMobiParts: chapters', () => {
  it('makes the headings into chapters, before the table of contents', async () => {
    const sections = ['Spring', 'Summer', 'Autumn'].map((season, i) =>
      section(`<h2>${season}</h2><p>${words(150)}</p>`, `Entry ${i + 1}`),
    )
    const book = await readMobiParts(parts({ sections }), 'tides.azw3')
    expect(book.chapters.map((c) => c.title)).toEqual(['Spring', 'Summer', 'Autumn'])
  })

  it('makes a chapter of each section the table of contents names when there are no headings', async () => {
    const sections = ['One', 'Two', 'Three'].map((title) => section(`<p><b>${title}</b></p><p>Text.</p>`, title))
    const book = await readMobiParts(parts({ sections }), 'tides.mobi')
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
    /** The bold paragraph that marks the chapter isn't repeated under its title. */
    expect(book.chapters[0]?.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'Text.' }] }])
  })

  it('joins a section the contents don’t name to the chapter before it, and leaves out what comes before the first', async () => {
    const sections = [
      section('<p>Title page.</p>'),
      section('<p>First.</p>', 'One'),
      section('<p>Still the first.</p>'),
      section('<p>Second.</p>', 'Two'),
    ]
    const { chapters } = await readMobiParts(parts({ sections }), 'tides.mobi')
    expect(chapters).toEqual([
      {
        title: 'One',
        blocks: [
          { type: 'paragraph', runs: [{ text: 'First.' }] },
          { type: 'paragraph', runs: [{ text: 'Still the first.' }] },
        ],
      },
      { title: 'Two', blocks: [{ type: 'paragraph', runs: [{ text: 'Second.' }] }] },
    ])
  })

  it('joins a section of more paragraphs than a call takes arguments', async () => {
    const sections = [section('<p>a</p>', 'One'), section('<p>b</p>'.repeat(150_000)), section('<p>c</p>', 'Two')]
    const { chapters } = await readMobiParts(parts({ sections }), 'tides.mobi')
    expect(chapters[0]?.blocks).toHaveLength(150_001)
  })

  it('doesn’t repeat a chapter’s title as its first heading, and drops a named section with no text', async () => {
    const sections = [
      section('<h2> One </h2><p>First.</p>', 'One'),
      section('', 'Empty'),
      section('<h2>Elsewhere</h2><p>Second.</p>', 'Two'),
    ]
    const { chapters } = await readMobiParts(parts({ sections }), 'tides.mobi')
    expect(chapters.map((c) => [c.title, c.blocks.map((b) => b.type)])).toEqual([
      ['One', ['paragraph']],
      ['Two', ['heading', 'paragraph']],
    ])
  })

  it('makes one chapter without headings or a table of contents', async () => {
    const sections = [section('<p>One.</p>'), section('<p>Two.</p>', 'Only one entry')]
    const book = await readMobiParts(parts({ sections }), 'tides.mobi')
    expect(book.chapters).toMatchObject([{ title: 'Tides', blocks: [{}, {}] }])
  })
})

describe('readMobiParts: text and pictures', () => {
  it('keeps text a Mobipocket file leaves outside any paragraph', async () => {
    const html = [
      'Bare words.<p>In a paragraph.</p>',
      '<div align="justify">In a <i>div</i>.<h3>Inside</h3>After it.</div>',
      '<font size="2"><p>In a font.</p>Loose <b>bold</b></font>',
    ].join('')
    const { chapters } = await readMobiParts(parts({ sections: [section(html)] }), 'tides.mobi')
    expect(chapters[0]?.blocks).toEqual([
      { type: 'paragraph', runs: [{ text: 'Bare words.' }] },
      { type: 'paragraph', runs: [{ text: 'In a paragraph.' }] },
      { type: 'paragraph', runs: [{ text: 'In a ' }, { text: 'div', style: 'em' }, { text: '.' }] },
      { type: 'heading', level: 3, runs: [{ text: 'Inside' }] },
      { type: 'paragraph', runs: [{ text: 'After it.' }] },
      { type: 'paragraph', runs: [{ text: 'In a font.' }] },
      { type: 'paragraph', runs: [{ text: 'Loose ' }, { text: 'bold', style: 'strong' }] },
    ])
  })

  it('keeps everything in a blockquote, which MOBI 6 files use to indent', async () => {
    const quote = (...texts: string[]) => ({
      type: 'blockquote',
      paragraphs: texts.map((words) => [{ text: words }]),
    })
    const blocksOf = async (html: string) =>
      (await readMobiParts(parts({ sections: [section(html)], pictures: new Map([['mobi/1', png]]) }), 'a.mobi'))
        .chapters[0]?.blocks
    expect(await blocksOf('<blockquote>Only text.</blockquote>')).toEqual([quote('Only text.')])
    expect(await blocksOf('<blockquote>Loose.<p>One.</p> <br> <p>Two.</p></blockquote>')).toEqual([
      quote('Loose.', 'One.', 'Two.'),
    ])
    expect(await blocksOf('<blockquote><div>In a div.</div><font><p>In a font.</p></font></blockquote>')).toEqual([
      quote('In a div.', 'In a font.'),
    ])
    expect(await blocksOf('<blockquote><p>a</p><blockquote><p>b</p></blockquote><p>c</p></blockquote>')).toEqual([
      quote('a'),
      quote('b'),
      quote('c'),
    ])
    const mixed = '<h2>Chapter</h2><p>Text.</p><ul><li>Item</li></ul><a><img src="mobi/1" alt="A view"></a>'
    expect(await blocksOf(`<blockquote>${mixed}</blockquote>`)).toEqual([
      { type: 'heading', level: 3, runs: [{ text: 'Chapter' }] },
      quote('Text.'),
      { type: 'list', ordered: false, items: [{ runs: [{ text: 'Item' }] }] },
      { type: 'image', image: 1, alt: 'A view' },
    ])
  })

  it('keeps a picture it was given, and lists one it wasn’t as missing', async () => {
    const html = '<p>Before.</p><img src="mobi/2" alt="A wide view"><p><img src="mobi/7"></p>'
    const pictures = new Map([['mobi/2', png]])
    const book = await readMobiParts(parts({ sections: [section(html)], pictures }), 'tides.mobi')
    expect(book.pictures).toEqual([
      { key: 'mobi/2', bytes: png, type: 'image/png' },
      { key: 'mobi/7', problem: 'missing' },
    ])
    expect(book.chapters[0]?.blocks[1]).toEqual({ type: 'image', image: 1, alt: 'A wide view' })
  })
})

describe('readMobiParts: details', () => {
  it('takes the details the file gives', async () => {
    const book = await readMobiParts(
      parts({
        authors: ['Ada Tester', ' Ben\nWriter '],
        language: 'pt_BR',
        description: '<p>About <i>tides</i>.</p>',
        publisher: `  Tester Press ${'x'.repeat(PUBLISHER_MAX)}`,
        published: '2019-06-01T00:00:00+00:00',
        isbn: '0-14-143951-3',
        pageProgression: 'rtl',
      }),
      'file.azw3',
    )
    expect(book).toMatchObject({
      title: 'Tides',
      author: 'Ada Tester, Ben Writer',
      language: 'pt-BR',
      pageProgression: 'rtl',
      details: { description: 'About tides.', publishedYear: 2019, isbn: '9780141439518', series: null },
    })
    expect(book.details.publisher).toHaveLength(PUBLISHER_MAX)
    expect(book.details.publisher).toMatch(/^Tester Press x/)
  })

  it('falls back on the file’s name, no author and English', async () => {
    const book = await readMobiParts(
      parts({ title: ' ', authors: ['', ' '], language: 'not a language', isbn: '123' }),
      'old_tale.mobi',
    )
    expect(book).toMatchObject({ title: 'old tale', author: '', language: 'en', pageProgression: null })
    expect(book.details.isbn).toBeNull()
  })

  it('keeps a cover that is an image, and drops one that isn’t or is too large', async () => {
    const cover = image('cover.jpg')
    const kept = await readMobiParts(parts({ cover }), 'tides.mobi')
    expect(kept.cover).toMatchObject({ bytes: cover, from: 'mobi', info: { type: 'image/jpeg', width: 400 } })
    const dropped = await readMobiParts(parts({ cover: image('not-an-image.jpg') }), 'tides.mobi')
    expect(dropped.cover).toBeNull()
    const huge = new Uint8Array(10 * 1024 * 1024 + 1)
    huge.set(cover)
    expect((await readMobiParts(parts({ cover: huge }), 'tides.mobi')).cover).toBeNull()
  })

  it('reads a book with no sections as one without chapters', async () => {
    const book = await readMobiParts(parts({ sections: [] }), 'tides.mobi')
    expect(book.chapters).toEqual([])
  })
})
