import { readFileSync } from 'node:fs'
import { parse } from 'node-html-parser'
import { describe, expect, it } from 'vitest'
import { buildEpub, type EpubSource } from '~/server/book-files/epub'
import { isVertical } from '~/shared/content/direction'
import type { BookBlock, MathRun, Run } from '~/shared/import/blocks'
import { readEpub } from '~/shared/import/epub'
import { readZip } from '~/shared/import/zip'
import { PAGES_BOOK_ID, paragraph, prose, SQUARE, storedPages } from '../../../support/shared/book-pages'

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const PNG = fixture('tiny.png')
const WIDE = fixture('wide.png')
const JPEG = fixture('cover.jpg')
const MODIFIED = new Date(Date.UTC(2026, 11, 8, 14, 30, 42, 500))
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)

/** A chapter of real length: a section heading, prose, a claim with a note and a formula, and maybe a picture. */
function chapterBlocks(n: number, picture?: number): BookBlock[] {
  const claim: Run[] = [
    { text: `Claim ${n}` },
    { note: '1', body: [[{ text: `The note on claim ${n}.` }]] },
    { text: ' holds, as ' },
    SQUARE,
    { text: ' shows.' },
  ]
  return [
    prose(250, `chapter${n}`),
    { type: 'heading', level: 3, runs: [{ text: `Section ${n}` }] },
    prose(250, `section${n}`),
    paragraph(...claim),
    ...(picture
      ? [
          {
            type: 'image' as const,
            image: picture,
            alt: `Picture ${picture}`,
            caption: [{ text: `Caption ${picture}` }],
          },
        ]
      : []),
    prose(400, `end${n}`),
  ]
}

const CHAPTERS = [
  { title: 'The First Chapter', blocks: chapterBlocks(1, 1) },
  { title: 'The Second Chapter', blocks: chapterBlocks(2) },
  { title: 'The Third Chapter', blocks: chapterBlocks(3, 2) },
]

function source(overrides: Partial<EpubSource> = {}): EpubSource {
  return {
    id: PAGES_BOOK_ID,
    title: 'A Book & Its <Chapters>',
    author: 'Ada Tester',
    language: 'en',
    direction: 'ltr',
    vertical: false,
    description: 'A first paragraph.\n\nA second, with “quotes” & ampersands.',
    isbn: '9780306406157',
    publisher: 'Folio Press',
    publishedYear: 2019,
    articleUrl: null,
    chapters: CHAPTERS.map((chapter) => ({ title: chapter.title, pages: storedPages(chapter.blocks, [1, 2, 3]) })),
    images: new Map([
      [1, { mediaType: 'image/png', bytes: PNG }],
      [2, { mediaType: 'image/png', bytes: WIDE }],
      [3, { mediaType: 'image/png', bytes: PNG }],
    ]),
    cover: { mediaType: 'image/jpeg', bytes: JPEG },
    ...overrides,
  }
}

/** A maths run as the importer reads it back: the downloaded file keeps no TeX. */
const withoutTex = (blocks: readonly BookBlock[]) =>
  JSON.parse(JSON.stringify(blocks), (key, value) => (key === 'tex' ? undefined : value)) as BookBlock[]

describe('buildEpub', () => {
  it('builds a book the EPUB importer reads back with its details, chapters, notes, maths, pictures and cover', async () => {
    expect(CHAPTERS.every((chapter) => storedPages(chapter.blocks, [1, 2]).length > 1)).toBe(true)
    const book = await readEpub(buildEpub(source(), MODIFIED))
    expect(book).toMatchObject({
      title: 'A Book & Its <Chapters>',
      author: 'Ada Tester',
      language: 'en',
      pageProgression: null,
      details: {
        description: 'A first paragraph.\n\nA second, with “quotes” & ampersands.',
        isbn: '9780306406157',
        publisher: 'Folio Press',
        publishedYear: 2019,
      },
      chapterLevel: 1,
    })
    expect(book.chapters.map((c) => c.title)).toEqual(CHAPTERS.map((c) => c.title))

    const pictureBytes = (n: number) => {
      const picture = book.pictures[n - 1]
      return picture && 'bytes' in picture ? picture.bytes : null
    }
    for (const [i, chapter] of book.chapters.entries()) {
      const expected = withoutTex(CHAPTERS[i]?.blocks ?? [])
      const images = chapter.blocks.filter((b) => b.type === 'image')
      const strip = (blocks: readonly BookBlock[]) => blocks.map((b) => (b.type === 'image' ? { ...b, image: 0 } : b))
      expect(strip(chapter.blocks)).toEqual(strip(expected))
      expect(images.map((b) => pictureBytes(b.image))).toEqual(
        expected.flatMap((b) => (b.type === 'image' ? [b.image === 1 ? PNG : WIDE] : [])),
      )
    }
    const claim = book.chapters[0]?.blocks.find((b) => b.type === 'paragraph' && b.runs.some((r) => 'note' in r))
    expect(claim?.type === 'paragraph' && claim.runs.find((r): r is MathRun => 'math' in r)?.alt).toBe('x squared')
    expect(book.cover?.bytes).toEqual(JPEG)
    expect(book.cover?.info.type).toBe('image/jpeg')
  })

  it('puts mimetype first and stored, and lists every other file in the package and nothing else', async () => {
    const epub = buildEpub(source(), MODIFIED)
    expect(text(epub.subarray(30, 38))).toBe('mimetype')
    expect(new DataView(epub.buffer, epub.byteOffset).getUint16(8, true)).toBe(0)
    expect(text(epub.subarray(38, 58))).toBe('application/epub+zip')

    const files = await readZip(epub)
    expect([...files.keys()]).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/toc.ncx',
      'OEBPS/style.css',
      'OEBPS/cover.xhtml',
      'OEBPS/images/cover.jpg',
      'OEBPS/text/chapter-0001.xhtml',
      'OEBPS/text/chapter-0002.xhtml',
      'OEBPS/text/chapter-0003.xhtml',
      'OEBPS/images/1.png',
      'OEBPS/images/2.png',
    ])
    const opf = parse(text(files.get('OEBPS/content.opf')))
    const listed = opf.querySelectorAll('manifest item').map((item) => `OEBPS/${item.getAttribute('href')}`)
    expect(listed.sort()).toEqual(
      [...files.keys()].filter((name) => name.startsWith('OEBPS/') && !name.endsWith('.opf')).sort(),
    )
  })

  it('describes the package as EPUB 3 with its identifiers, modified time, cover and maths', async () => {
    const files = await readZip(buildEpub(source(), MODIFIED))
    const opf = text(files.get('OEBPS/content.opf'))
    expect(opf).toContain('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"')
    expect(opf).toContain(`<dc:identifier id="book-id">urn:uuid:${PAGES_BOOK_ID}</dc:identifier>`)
    expect(opf).toContain('<dc:identifier id="isbn">urn:isbn:9780306406157</dc:identifier>')
    expect(opf).toContain('<dc:title>A Book &amp; Its &lt;Chapters&gt;</dc:title>')
    expect(opf).toContain('<meta property="dcterms:modified">2026-12-08T14:30:42Z</meta>')
    expect(opf).toContain('<meta name="cover" content="cover-image"/>')
    expect(opf).toContain(
      '<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
    )
    expect(opf).toContain('href="text/chapter-0001.xhtml" media-type="application/xhtml+xml" properties="mathml"/>')
    expect(opf).toMatch(/<spine toc="ncx"><itemref idref="cover"\/><itemref idref="chapter-0001"\/>/)
    expect(opf).not.toContain('dc:source')

    const nav = text(files.get('OEBPS/nav.xhtml'))
    expect(nav).toContain('<li><a href="text/chapter-0002.xhtml">The Second Chapter</a></li>')
    const ncx = text(files.get('OEBPS/toc.ncx'))
    expect(ncx).toContain(
      '<navPoint id="nav-3" playOrder="3"><navLabel><text>The Third Chapter</text></navLabel><content src="text/chapter-0003.xhtml"/></navPoint>',
    )
    expect(text(files.get('OEBPS/cover.xhtml'))).toContain(
      '<img src="images/cover.jpg" alt="A Book &amp; Its &lt;Chapters&gt;"/>',
    )
  })

  it('writes each chapter as an XHTML document in the book’s language, its title its top heading', async () => {
    const files = await readZip(buildEpub(source({ language: 'ar', direction: 'rtl' }), MODIFIED))
    const chapter = text(files.get('OEBPS/text/chapter-0002.xhtml'))
    expect(chapter).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<!DOCTYPE html>\n<html /)
    expect(chapter).toContain('xmlns:epub="http://www.idpf.org/2007/ops" lang="ar" xml:lang="ar" dir="rtl">')
    expect(chapter).toContain('<link rel="stylesheet" type="text/css" href="../style.css"/>')
    expect(chapter).toContain('<body><h1>The Second Chapter</h1><p>')
    expect(chapter).toMatch(/href="#note-\d+-1"/)
    expect(text(files.get('OEBPS/content.opf'))).toContain('<spine toc="ncx" page-progression-direction="rtl">')
  })

  it('writes a vertical book so that readers set it vertically, and Folio reads it back as one, with its furigana', async () => {
    const pages = storedPages([paragraph({ text: '漢字', ruby: 'かんじ' }, { text: 'を読む。'.repeat(80) })])
    const chapters = [{ title: '一', pages }]
    const epub = buildEpub(source({ language: 'ja', vertical: true, chapters, cover: null }), MODIFIED)
    const files = await readZip(epub)
    expect(text(files.get('OEBPS/content.opf'))).toContain('<spine toc="ncx" page-progression-direction="rtl">')
    expect(text(files.get('OEBPS/text/chapter-0001.xhtml'))).not.toContain('dir=')
    const css = text(files.get('OEBPS/style.css'))
    expect(css).toContain('html { -epub-writing-mode: vertical-rl; writing-mode: vertical-rl; }')
    expect(css).toMatch(/table, pre, figure[^{]*\{ -epub-writing-mode: horizontal-tb; writing-mode: horizontal-tb; \}/)

    const book = await readEpub(epub)
    expect(
      isVertical({ ...book, textDirection: null, pageProgression: book.pageProgression ?? null, vertical: false }),
    ).toBe(true)
    expect(book.chapters.flatMap((chapter) => chapter.blocks)).toContainEqual(
      expect.objectContaining({ runs: expect.arrayContaining([{ text: '漢字', ruby: 'かんじ' }]) }),
    )
  })

  it('writes no vertical style for any other book', async () => {
    const files = await readZip(buildEpub(source(), MODIFIED))
    expect(text(files.get('OEBPS/style.css'))).not.toContain('writing-mode')
  })

  it('points a chapter link at its chapter’s file', async () => {
    const pages = storedPages([
      paragraph({ text: 'See ' }, { text: 'the third', chapter: 3 }, { text: ' or ' }, { text: 'none', chapter: 4 }),
    ])
    const chapters = [...source().chapters]
    chapters[0] = { title: 'Links', pages }
    const files = await readZip(buildEpub(source({ chapters }), MODIFIED))
    expect(text(files.get('OEBPS/text/chapter-0001.xhtml'))).toContain(
      '<p>See <a href="chapter-0003.xhtml">the third</a> or <span>none</span></p>',
    )
  })

  it('leaves out the cover page and image when the book has no cover', async () => {
    const epub = buildEpub(source({ cover: null }), MODIFIED)
    const files = await readZip(epub)
    expect([...files.keys()].filter((name) => name.includes('cover'))).toEqual([])
    const opf = text(files.get('OEBPS/content.opf'))
    expect(opf).not.toMatch(/cover/)
    expect(opf).toMatch(/<spine toc="ncx"><itemref idref="chapter-0001"\/>/)
    expect((await readEpub(epub)).cover).toBeNull()
  })

  it('leaves out pictures no page uses, and says which pictures it has in PNG or JPEG', async () => {
    const images = new Map(source().images)
    images.set(1, { mediaType: 'image/jpeg', bytes: JPEG })
    const files = await readZip(buildEpub(source({ images }), MODIFIED))
    expect([...files.keys()].filter((name) => /images\/\d/.test(name))).toEqual([
      'OEBPS/images/1.jpg',
      'OEBPS/images/2.png',
    ])
    expect(text(files.get('OEBPS/content.opf'))).toContain(
      '<item id="image-1" href="images/1.jpg" media-type="image/jpeg"/>',
    )
  })

  it('names an article’s address as its source, and leaves out details the book doesn’t have', async () => {
    const article = source({
      author: '',
      description: null,
      isbn: null,
      publisher: null,
      publishedYear: null,
      articleUrl: 'https://example.com/a?b=1&c=2',
      chapters: [{ title: 'An Article', pages: storedPages([prose(200)]) }],
    })
    const opf = text((await readZip(buildEpub(article, MODIFIED))).get('OEBPS/content.opf'))
    expect(opf).toContain('<dc:source>https://example.com/a?b=1&amp;c=2</dc:source>')
    expect(opf).not.toMatch(/dc:creator|dc:description|dc:publisher|dc:date|urn:isbn/)
    expect(opf).not.toContain('properties="mathml"')
  })
})
