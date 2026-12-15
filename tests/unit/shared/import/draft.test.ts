import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { BookBlock, DraftChapter } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { loadMammoth } from '~/shared/import/docx'
import {
  BOOK_ROOM,
  chapterRequest,
  chapterTargets,
  dropChapter,
  finishDraft,
  mergeIntoPrevious,
  openBook,
  openEpub,
  oversizedChapters,
  type PictureState,
  planPictures,
  previewPages,
  renameChapter,
  saveableChapters,
  sourceKind,
  splitOversized,
} from '~/shared/import/draft'
import { MAX_CHAPTER_BLOCKS, MAX_CHAPTER_REQUEST_BYTES, MAX_CHAPTERS } from '~/shared/import/limits'
import { makeDocx, makeEpub, makeFb2, makeZip, words } from '../../../fixtures/zip'

const para = (text: string) => ({ type: 'paragraph' as const, runs: [{ text }] })
const chapters: DraftChapter[] = [
  { title: 'One', blocks: [para('a')] },
  { title: 'Two', blocks: [para('b')] },
  { title: 'Three', blocks: [para('c')] },
]

describe('editing a draft', () => {
  it('renames and drops chapters', () => {
    expect(renameChapter(chapters, 1, 'Second').map((c) => c.title)).toEqual(['One', 'Second', 'Three'])
    expect(dropChapter(chapters, 0).map((c) => c.title)).toEqual(['Two', 'Three'])
  })

  it('merges a chapter into the previous one, keeping its title as a heading', () => {
    const merged = mergeIntoPrevious(chapters, 2)
    expect(merged.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(merged[1]?.blocks).toEqual([para('b'), { type: 'heading', level: 3, runs: [{ text: 'Three' }] }, para('c')])
    expect(mergeIntoPrevious(chapters, 0)).toEqual(chapters)
  })

  it('previews pages as the reader will show them', () => {
    expect(previewPages({ title: 'x', blocks: [para('<b>')] })).toEqual(['<p>&lt;b&gt;</p>'])
  })

  it('keeps the files a merged chapter starts, and gives a split chapter’s files to its first part', () => {
    const linked: DraftChapter[] = [
      { title: 'One', blocks: [para('a')], anchors: ['one.md'] },
      { title: 'Two', blocks: [para('b')], anchors: ['two.md', 'more.md'] },
    ]
    expect(mergeIntoPrevious(linked, 1)[0]?.anchors).toEqual(['one.md', 'two.md', 'more.md'])
    const big: DraftChapter = {
      title: 'Big',
      blocks: Array.from({ length: 40 }, (_, i) => para(`${i} ${words(100)}`)),
      anchors: ['big.md'],
    }
    const parts = splitOversized([big], { maxBytes: 12_000 })
    expect(parts[0]?.anchors).toEqual(['big.md'])
    expect(parts.slice(1).map((p) => p.anchors)).toEqual(parts.slice(1).map(() => undefined))
  })
})

describe('links between chapters', () => {
  const linked: DraftChapter[] = [
    {
      title: 'List',
      blocks: [
        {
          type: 'list',
          ordered: true,
          items: [{ runs: [{ text: 'Two', link: 'two.md' }, { text: ' and ' }, { text: 'gone', link: 'gone.md' }] }],
        },
      ],
      anchors: ['list.md'],
    },
    { title: 'Two', blocks: [para('b')], anchors: ['one.md', 'two.md'] },
  ]

  it('numbers each chapter’s files by the chapter’s place, from 1', () => {
    expect(chapterTargets(linked)).toEqual(
      new Map([
        ['list.md', 1],
        ['one.md', 2],
        ['two.md', 2],
      ]),
    )
  })

  it('saves a link as the place of its file’s chapter, keeps only the text of one to a file no chapter has, and leaves the files out', () => {
    expect(JSON.parse(chapterRequest(linked[0] as DraftChapter, chapterTargets(linked)))).toEqual({
      title: 'List',
      blocks: [
        {
          type: 'list',
          ordered: true,
          items: [{ runs: [{ text: 'Two', chapter: 2 }, { text: ' and ' }, { text: 'gone' }] }],
        },
      ],
    })
  })
})

describe('splitOversized', () => {
  it('cuts a chapter over the request limit into parts between blocks', () => {
    const big: DraftChapter = { title: 'Big', blocks: Array.from({ length: 40 }, (_, i) => para(`${i} ${words(100)}`)) }
    const parts = splitOversized([big], { maxBytes: 12_000 })
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.map((p) => p.title).slice(0, 3)).toEqual(['Big', 'Big (part 2)', 'Big (part 3)'])
    expect(parts.flatMap((p) => p.blocks)).toEqual(big.blocks)
    for (const part of parts) expect(new TextEncoder().encode(chapterRequest(part)).length).toBeLessThanOrEqual(12_000)
    expect(oversizedChapters(parts, 12_000)).toEqual([])
  })

  it('also cuts a chapter with more blocks than the server takes', () => {
    const many: DraftChapter = { title: 'Many', blocks: Array.from({ length: 7 }, (_, i) => para(`${i}`)) }
    expect(splitOversized([many], { maxBlocks: 3 }).map((p) => p.blocks.length)).toEqual([3, 3, 1])
  })

  it('leaves chapters under the limit alone, and reports a single block that can never fit', () => {
    expect(splitOversized(chapters, { maxBytes: 12_000 })).toEqual(chapters)
    expect(oversizedChapters([{ title: 'x', blocks: [para('y'.repeat(20_000))] }], 12_000)).toEqual([0])
  })
})

describe('saveableChapters', () => {
  it('names a chapter with no title by its place, drops an empty one, and splits one too large', () => {
    const big: DraftChapter = {
      title: 'Big',
      blocks: Array.from({ length: MAX_CHAPTER_BLOCKS + 1 }, (_, i) => para(`${i}`)),
    }
    const saved = saveableChapters([
      { title: '  ', blocks: [para('a')] },
      { title: 'Empty', blocks: [] },
      { title: 'Three', blocks: [para('c')] },
      big,
    ])
    expect(saved.ok && saved.chapters.map((c) => c.title)).toEqual(['Chapter 1', 'Three', 'Big', 'Big (part 2)'])
  })

  it('refuses a book with no chapter left, too many, or a block that can never fit', () => {
    expect(saveableChapters([{ title: 'Empty', blocks: [] }])).toEqual({ ok: false, problem: 'none' })
    const many = Array.from({ length: MAX_CHAPTERS + 1 }, (_, i) => ({ title: `${i}`, blocks: [para('x')] }))
    expect(saveableChapters(many)).toEqual({ ok: false, problem: 'too-many' })
    expect(saveableChapters(many.slice(1)).ok).toBe(true)
    const huge = { title: 'Huge', blocks: [para('y'.repeat(MAX_CHAPTER_REQUEST_BYTES))] }
    expect(saveableChapters([huge])).toEqual({ ok: false, problem: 'oversized' })
  })
})

describe('openBook', () => {
  it('reads a file by its extension', async () => {
    expect(sourceKind('Book.EPUB')).toBe('epub')
    expect(sourceKind('notes.markdown')).toBe('markdown')
    expect(sourceKind('site.zip')).toBe('zip')
    expect(sourceKind('paper.PDF')).toBe('pdf')
    expect(sourceKind('notes.txt')).toBe('text')
    expect(sourceKind('page.HTM')).toBe('html')
    expect(sourceKind('page.html')).toBe('html')
    expect(sourceKind('page.xhtml')).toBe('html')
    expect(sourceKind('Report.DOCX')).toBe('docx')
    expect(sourceKind('book.fb2')).toBe('fb2')
    expect(sourceKind('book.fb2.zip')).toBe('fb2')
    expect(sourceKind('book.FB2.ZIP')).toBe('fb2')
    expect(sourceKind('book.mobi')).toBe('mobi')
    expect(sourceKind('Book.AZW3')).toBe('mobi')
    expect(sourceKind('book.azw')).toBe('mobi')
    for (const name of ['old.doc', 'book.prc', 'book.azw4', 'notes']) expect(sourceKind(name)).toBeNull()
    const book = await openBook('notes.md', new TextEncoder().encode('# Notes\n\nHello.'))
    expect(book).toMatchObject({ title: 'Notes', language: 'en', chapters: [{ title: 'Notes' }] })
  })

  it('reads a plain text file and a web page', async () => {
    const text = await openBook('notes.txt', new TextEncoder().encode('Hello.\n\nGoodbye.'))
    expect(text).toMatchObject({ title: 'notes', chapters: [{ title: 'notes', blocks: [{}, {}] }] })
    const html = await openBook('page.HTM', new TextEncoder().encode('<title>A Page</title><p>Hello.</p>'))
    expect(html).toMatchObject({ title: 'A Page', chapters: [{ title: 'A Page' }] })
  })

  it('reads a FictionBook file, zipped or not', async () => {
    const fb2 = makeFb2({ title: 'Tale', body: '<section><p>Once.</p></section>' })
    expect(await openBook('tale.fb2', fb2)).toMatchObject({ title: 'Tale', chapters: [{ title: 'Tale' }] })
    const zipped = await openBook('tale.fb2.zip', makeZip([{ name: 'tale.fb2', data: fb2 }]))
    expect(zipped).toMatchObject({ title: 'Tale' })
  })

  it('leaves PDFs and Kindle books to their browser readers', async () => {
    await expect(openBook('paper.pdf', new Uint8Array(1))).rejects.toThrow('pdf-open.ts')
    await expect(openBook('novel.azw3', new Uint8Array(1))).rejects.toThrow('mobi-open.ts')
  })

  it('loads the Word converter only to read a Word document', async () => {
    const mammoth = vi.fn(loadMammoth)
    await openBook('notes.txt', new TextEncoder().encode('Hello.'), { mammoth })
    expect(mammoth).not.toHaveBeenCalled()
    const book = await openBook('report.docx', makeDocx({ paragraphs: [{ runs: ['Hello.'] }] }), { mammoth })
    expect(mammoth).toHaveBeenCalledOnce()
    expect(book).toMatchObject({ title: 'report', chapters: [{ blocks: [{ runs: [{ text: 'Hello.' }] }] }] })
  })

  it('carries the file’s cover and details into the draft', async () => {
    const cover = new Uint8Array(readFileSync(new URL('../../../fixtures/images/cover.jpg', import.meta.url)))
    const epub = makeEpub({
      files: [{ name: 'a.xhtml', body: `<h2>One</h2><p>${words(320)}</p>` }],
      cover: { name: 'cover.jpg', data: cover },
      description: 'About it.',
      isbn: '9780141439518',
    })
    const book = await openBook('book.epub', epub)
    expect(book.cover).toMatchObject({ from: 'epub', info: { type: 'image/jpeg', width: 400, height: 600 } })
    expect(book.details).toEqual({
      description: 'About it.',
      isbn: '9780141439518',
      publisher: null,
      publishedYear: null,
      series: null,
      seriesNumber: null,
    })
  })

  it('explains what went wrong', async () => {
    await expect(openBook('old.doc', new Uint8Array(1))).rejects.toThrow(
      'Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.',
    )
    await expect(openBook('broken.epub', new Uint8Array(10))).rejects.toThrow(/couldn’t be read/)
    /** mammoth's own message ends in a question mark, and gains no full stop after it. */
    await expect(openBook('fake.docx', makeZip([{ name: 'a.txt', data: 'x' }]))).rejects.toThrow(/\?$/)
    await expect(openBook('empty.md', new TextEncoder().encode('   '))).rejects.toThrow(
      'No text was found in this file.',
    )
  })
})

describe('finishDraft', () => {
  const book = { title: 'T', author: 'A', language: 'en', details: NO_DETAILS, cover: null, pictures: [] }

  it('cuts chapters too large for one upload into parts', () => {
    const many = { title: 'Long', blocks: Array.from({ length: 5001 }, (_, i) => para(`p${i}`)) }
    const finished = finishDraft({ ...book, chapters: [many] })
    expect(finished.chapters.map((c) => [c.title, c.blocks.length])).toEqual([
      ['Long', 5000],
      ['Long (part 2)', 1],
    ])
    expect(finished).toMatchObject({ title: 'T', author: 'A', language: 'en', cover: null, pictures: [] })
  })

  it('refuses a book with no text', () => {
    expect(() => finishDraft({ ...book, chapters: [] })).toThrow('No text was found in this file.')
  })

  it('keeps the page progression, and sets the direction the text shows when the language disagrees', () => {
    const hebrew = 'זהו טקסט עברי ארוך מספיק כדי לקרוא את כיוונו מן האותיות בלבד בלי שום תג שפה'
    const finished = finishDraft({ ...book, chapters: [{ title: 'One', blocks: [para(hebrew)] }] })
    expect(finished).toMatchObject({ language: 'en', pageProgression: null, textDirection: 'rtl' })

    const tagged = finishDraft({
      ...book,
      language: 'he',
      chapters: [{ title: 'One', blocks: [para(hebrew)] }],
      pageProgression: 'rtl',
    })
    expect(tagged).toMatchObject({ pageProgression: 'rtl', textDirection: null })
  })

  it('keeps an EPUB’s spine, and leaves it out for a book that has none', () => {
    const chapters = [{ title: 'One', blocks: [para('text')] }]
    const spine = ['OEBPS/a.xhtml', 'OEBPS/b.xhtml']
    expect(finishDraft({ ...book, chapters, spine }).spine).toEqual(spine)
    expect(finishDraft({ ...book, chapters })).not.toHaveProperty('spine')
  })

  it('is not how a PDF is opened: that is the browser’s pdf-open.ts', async () => {
    await expect(openBook('paper.pdf', new Uint8Array(1))).rejects.toThrow(/does not read PDFs/)
  })
})

describe('planPictures', () => {
  const pic = (image: number, caption?: string): BookBlock =>
    caption ? { type: 'image', image, alt: '', caption: [{ text: caption }] } : { type: 'image', image, alt: '' }
  const ok = (bytes = 100): PictureState => ({ ok: true, bytes, width: 400, height: 300 })
  const states: Record<number, PictureState> = {
    1: ok(),
    2: ok(),
    3: { ok: false, problem: 'remote' },
    4: { ok: false, problem: 'small' },
    5: ok(),
    6: { ok: false, problem: 'unreadable' },
  }
  const state = (n: number) => states[n]
  const book: DraftChapter[] = [
    { title: 'One', blocks: [para('a'), pic(2), pic(3, 'From the web'), pic(4), pic(2)] },
    { title: 'Two', blocks: [pic(1), pic(6), pic(0, 'Listing 1')] },
    { title: 'Three', blocks: [pic(5), pic(3)] },
  ]

  it('numbers the kept pictures by first appearance, the same picture twice as one', () => {
    const plan = planPictures(book, state, BOOK_ROOM(250 * 1024 * 1024))
    expect(plan.uploads).toEqual([2, 1, 5])
    expect(plan.bytes).toBe(300)
    expect(plan.chapters.map((c) => c.blocks)).toEqual([
      [para('a'), pic(1), pic(0, 'From the web'), pic(1)],
      [pic(2), pic(0, 'Listing 1')],
      [pic(3)],
    ])
    expect(plan.leftOut).toEqual({ remote: 1, large: 0, unreadable: 1, missing: 0, book: 0, room: 0 })
    expect(plan.numbers).toEqual(
      new Map([
        [2, 1],
        [1, 2],
        [5, 3],
      ]),
    )
  })

  it('counts only the chapters kept, dropped or merged', () => {
    const merged = mergeIntoPrevious(dropChapter(book, 0), 1)
    const plan = planPictures(merged, state, BOOK_ROOM(250 * 1024 * 1024))
    expect(plan.uploads).toEqual([1, 5])
    expect(plan.leftOut).toMatchObject({ remote: 1, unreadable: 1 })
  })

  it('leaves out pictures past the book’s count and bytes, then past the account’s room, in book order', () => {
    expect(planPictures(book, state, { count: 2, bytes: 1000, userBytesLeft: 1000 })).toMatchObject({
      uploads: [2, 1],
      leftOut: { book: 1, room: 0 },
    })
    expect(planPictures(book, state, { count: 10, bytes: 250, userBytesLeft: 1000 })).toMatchObject({
      uploads: [2, 1],
      leftOut: { book: 1 },
    })
    const roomy = planPictures(book, state, { count: 10, bytes: 1000, userBytesLeft: 150 })
    expect(roomy).toMatchObject({ uploads: [2], leftOut: { book: 0, room: 2 } })
    expect(roomy.chapters[1]?.blocks).toEqual([pic(0, 'Listing 1')])
  })

  it('counts a picture the browser never got to as unreadable', () => {
    expect(
      planPictures([{ title: 'T', blocks: [pic(9)] }], () => undefined, BOOK_ROOM(250 * 1024 * 1024)).leftOut
        .unreadable,
    ).toBe(1)
  })

  it('renders the preview with the pictures it is given', () => {
    const pages = previewPages(
      { title: 'T', blocks: [pic(1)] },
      { imageSrc: () => 'blob:x', imageSize: () => ({ width: 10, height: 10 }) },
    )
    expect(pages[0]).toContain('<img src="blob:x"')
    expect(previewPages({ title: 'T', blocks: [pic(1, 'Cap')] })[0]).toBe(
      '<figure><figcaption>Cap</figcaption></figure>',
    )
  })
})

describe('notes in a draft', () => {
  const noted = (n: number): BookBlock => ({
    type: 'paragraph',
    runs: [
      { text: `Said ${n}` },
      { note: `${n}`, body: [[{ text: `Note ${n} ` }, { text: 'see two', link: 'two.md' }]] },
    ],
  })

  it('keeps each note with its reference when chapters merge, drop or split', () => {
    const draft: DraftChapter[] = [
      { title: 'One', blocks: [noted(1)] },
      { title: 'Two', blocks: [noted(2)] },
      { title: 'Three', blocks: [noted(3)] },
    ]
    expect(mergeIntoPrevious(draft, 1)[0]?.blocks).toEqual([
      noted(1),
      { type: 'heading', level: 3, runs: [{ text: 'Two' }] },
      noted(2),
    ])
    expect(dropChapter(draft, 0).map((c) => c.blocks)).toEqual([[noted(2)], [noted(3)]])
    const big: DraftChapter = { title: 'Big', blocks: Array.from({ length: 40 }, (_, i) => noted(i)) }
    const parts = splitOversized([big], { maxBytes: 2_000 })
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.flatMap((p) => p.blocks)).toEqual(big.blocks)
  })

  it('saves a link inside a note as the place of its file’s chapter', () => {
    const request = JSON.parse(chapterRequest({ title: 'One', blocks: [noted(1)] }, new Map([['two.md', 2]])))
    expect(request.blocks[0].runs[1]).toEqual({
      note: '1',
      body: [[{ text: 'Note 1 ' }, { text: 'see two', chapter: 2 }]],
    })
  })
})

describe('maths in an imported Markdown book', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)

  it('never loads Temml for a book without maths', async () => {
    let loads = 0
    const maths = async () => {
      loads++
      return () => null
    }
    await openBook('plain.md', bytes('# Plain\n\nNo maths here.'), { maths })
    expect(loads).toBe(0)
    await openBook('money.md', bytes('# Money\n\nIt costs $5.'), { maths })
    expect(loads).toBe(1)
  })

  it('loads Temml for a ZIP of Markdown with maths in it', async () => {
    let loads = 0
    const maths = async () => {
      loads++
      return () => null
    }
    await openBook('book.zip', makeZip([{ name: 'a.md', data: '# A\n\nSee $x$.' }]), { maths })
    expect(loads).toBe(1)
  })
})

describe('openEpub', () => {
  const readAlong = () =>
    new File([readFileSync(new URL('../../../fixtures/imports/read-along.epub', import.meta.url))], 'read-along.epub')

  it('reads an EPUB from its file, with its narration, as openBook reads its bytes', async () => {
    const file = readAlong()
    const { draft, overlay } = await openEpub(file)
    expect(draft).toEqual(await openBook(file.name, new Uint8Array(await file.arrayBuffer())))
    expect(overlay?.clips).toHaveLength(10)
    expect(overlay?.audio[0]?.entry.blob()?.size).toBe(overlay?.audio[0]?.bytes)
  })

  it('holds the EPUB to the source limit without its audio, and says so when it is over', async () => {
    const file = readAlong()
    const audio = 27_020 + 27_019
    await expect(openEpub(file, { maxSourceBytes: file.size - audio })).resolves.toMatchObject({
      draft: { title: 'The Narrated Harbour' },
    })
    await expect(openEpub(file, { maxSourceBytes: file.size - audio - 1 })).rejects.toThrow(
      `This EPUB is larger than ${((file.size - audio - 1) / (1024 * 1024)).toLocaleString('en-GB')} MB, not counting its narration.`,
    )
    const epub = makeEpub({ files: [{ name: 'a.xhtml', body: `<p>${words(300)}</p>` }] })
    const plain = new File([epub as Uint8Array<ArrayBuffer>], 'plain.epub')
    await expect(openEpub(plain, { maxSourceBytes: plain.size - 1 })).rejects.toThrow(/larger than .* MB\.$/)
  })

  it('leaves only the narration’s own audio out of the limit, not any stored file named like audio', async () => {
    const extra = new Uint8Array(5000)
    const epub = makeEpub({
      files: [{ name: 'a.xhtml', body: `<p>${words(300)}</p>` }],
      assets: [{ name: 'extra.mp3', data: extra, store: true }],
    })
    const file = new File([epub as Uint8Array<ArrayBuffer>], 'extra.epub')
    await expect(openEpub(file, { maxSourceBytes: file.size - 1 })).rejects.toThrow(/larger than/)
  })

  it('names a ZIP64 EPUB as too large to read, and a damaged one as unreadable', async () => {
    const bytes = new Uint8Array(await readAlong().arrayBuffer())
    new DataView(bytes.buffer).setUint32(bytes.length - 22 + 16, 0xffffffff, true)
    await expect(openEpub(new File([bytes], 'big.epub'))).rejects.toThrow('This EPUB is too large to read (over 4 GB).')
    await expect(openEpub(new File(['not a zip'], 'bad.epub'))).rejects.toThrow(
      /^This file couldn’t be read: not a ZIP file/,
    )
  })
})
