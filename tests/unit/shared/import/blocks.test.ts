import { describe, expect, it } from 'vitest'
import {
  ALT_MAX,
  checkBlock,
  checkBookUpload,
  checkChapterUpload,
  cleanText,
  LIST_DEPTH_MAX,
  NOTE_MARK_MAX,
  NOTE_PARAGRAPHS_MAX,
  NOTE_TEXT_MAX,
  UploadError,
} from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { MAX_CHAPTERS } from '~/shared/import/limits'
import { MATH_TEXT_MAX } from '~/shared/import/math'

const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return error instanceof UploadError ? error.code : `not an UploadError: ${error}`
  }
  return 'accepted'
}

const nested = (depth: number): unknown =>
  depth === 0
    ? { runs: [{ text: 'leaf' }] }
    : { runs: [], lists: [{ type: 'list', ordered: false, items: [nested(depth - 1)] }] }

describe('checkChapterUpload', () => {
  it('accepts every block type and returns them cleaned', () => {
    const chapter = checkChapterUpload({
      title: '  Café \u0007 ',
      blocks: [
        { type: 'heading', level: 3, runs: [{ text: 'Head' }] },
        { type: 'paragraph', runs: [{ text: 'a\tb\nc' }, { br: true }, { text: 'x', style: 'em' }] },
        { type: 'blockquote', paragraphs: [[{ text: 'q' }]] },
        { type: 'list', ordered: true, items: [{ runs: [{ text: 'i' }], lists: [] }] },
        { type: 'table', head: [[[{ text: 'h' }]]], body: [[[{ text: 'd', style: 'code' }]]] },
        { type: 'code', text: 'line 1\r\n\tline 2\u0000' },
      ],
    })
    expect(chapter.title).toBe('Café')
    expect(chapter.blocks[1]).toEqual({
      type: 'paragraph',
      runs: [{ text: 'a b c' }, { br: true }, { text: 'x', style: 'em' }],
    })
    expect(chapter.blocks[5]).toEqual({ type: 'code', text: 'line 1\n\tline 2' })
  })

  it('takes a link to a chapter by its place, from 1 to the most chapters a book has, but never a draft’s file', () => {
    const run = (value: unknown) => () => checkBlock({ type: 'paragraph', runs: [value] })
    expect(run({ text: 'To two', style: 'em', chapter: 2 })()).toEqual({
      type: 'paragraph',
      runs: [{ text: 'To two', style: 'em', chapter: 2 }],
    })
    expect(code(run({ text: 'x', chapter: MAX_CHAPTERS }))).toBe('accepted')
    expect(code(run({ text: 'x', chapter: MAX_CHAPTERS + 1 }))).toBe('invalid')
    expect(code(run({ text: 'x', chapter: 0 }))).toBe('invalid')
    expect(code(run({ text: 'x', chapter: 1.5 }))).toBe('invalid')
    expect(code(run({ text: 'x', chapter: '2' }))).toBe('invalid')
    expect(code(run({ text: 'x', link: 'two.md' }))).toBe('invalid')
  })

  it('rejects unknown block types, styles and fields', () => {
    expect(code(() => checkBlock({ type: 'html', html: '<script>' }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ text: 'x', style: 'a' }] }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ text: 'x', href: 'javascript:' }] }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [], class: 'x' }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'heading', level: 1, runs: [] }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ br: 'yes' }] }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ text: 42 }] }))).toBe('invalid')
    expect(code(() => checkBlock({ type: 'paragraph', runs: 'text' }))).toBe('invalid')
    expect(code(() => checkBlock(null))).toBe('invalid')
    expect(code(() => checkChapterUpload({ title: 'x', blocks: [], extra: 1 }))).toBe('invalid')
    expect(code(() => checkChapterUpload({ title: ' ', blocks: [] }))).toBe('invalid')
    expect(code(() => checkChapterUpload([]))).toBe('invalid')
  })

  it('keeps a code block’s language only when it is one Run code knows', () => {
    expect(checkBlock({ type: 'code', text: 'print(1)', lang: 'python' })).toEqual({
      type: 'code',
      text: 'print(1)',
      lang: 'python',
    })
    expect(checkBlock({ type: 'code', text: 'x' })).toEqual({ type: 'code', text: 'x' })
    for (const lang of ['ruby', 'js', '"><script>', '', 1, null])
      expect(code(() => checkBlock({ type: 'code', text: 'x', lang }))).toBe('invalid')
  })

  it('rejects oversized text', () => {
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ text: 'x'.repeat(50_000) }] }))).toBe('accepted')
    expect(code(() => checkBlock({ type: 'paragraph', runs: [{ text: 'x'.repeat(50_001) }] }))).toBe('too-long')
    expect(code(() => checkBlock({ type: 'code', text: 'x'.repeat(200_001) }))).toBe('too-long')
    expect(code(() => checkChapterUpload({ title: 't'.repeat(301), blocks: [] }))).toBe('too-long')
    const blocks = (n: number) => Array.from({ length: n }, () => ({ type: 'paragraph', runs: [{ text: 'x' }] }))
    expect(code(() => checkChapterUpload({ title: 'x', blocks: blocks(5000) }))).toBe('accepted')
    expect(code(() => checkChapterUpload({ title: 'x', blocks: blocks(5001) }))).toBe('too-long')
    const runs = Array.from({ length: 50_001 }, () => ({ text: 'x' }))
    expect(code(() => checkBlock({ type: 'paragraph', runs }))).toBe('too-long')
  })

  it('limits how deep lists nest', () => {
    const list = (depth: number) => ({ type: 'list', ordered: false, items: [nested(depth - 1)] })
    expect(code(() => checkBlock(list(LIST_DEPTH_MAX)))).toBe('accepted')
    expect(code(() => checkBlock(list(LIST_DEPTH_MAX + 1)))).toBe('too-long')
  })
})

describe('checkBookUpload', () => {
  const book = { title: 'T', author: 'A', language: 'en', chapterCount: 3 }

  it('accepts metadata and a chapter count', () => {
    expect(checkBookUpload({ ...book, title: ' Trimmed ' }, 1000)).toEqual({
      ...book,
      title: 'Trimmed',
      details: NO_DETAILS,
      images: { count: 0, bytes: 0 },
      pageProgression: null,
      textDirection: null,
    })
  })

  it('accepts a page progression and a text direction of ltr, rtl or null', () => {
    for (const value of ['ltr', 'rtl', null] as const) {
      const upload = checkBookUpload({ ...book, pageProgression: value, textDirection: value }, 1000)
      expect(upload).toMatchObject({ pageProgression: value, textDirection: value })
    }
  })

  it('refuses any other page progression or text direction', () => {
    for (const value of ['auto', 'RTL', 'ttb', '', 1, true, {}]) {
      expect(
        code(() => checkBookUpload({ ...book, pageProgression: value }, 1000)),
        String(value),
      ).toBe('invalid')
      expect(
        code(() => checkBookUpload({ ...book, textDirection: value }, 1000)),
        String(value),
      ).toBe('invalid')
    }
  })

  it('takes the pictures a book declares, within 500 and 30 MB', () => {
    expect(checkBookUpload({ ...book, images: { count: 42, bytes: 5_000_000 } }, 1000).images).toEqual({
      count: 42,
      bytes: 5_000_000,
    })
    expect(checkBookUpload({ ...book, images: { count: 500, bytes: 30 * 1024 * 1024 } }, 1000).images.count).toBe(500)
    for (const images of [
      { count: 501, bytes: 600 },
      { count: 1, bytes: 30 * 1024 * 1024 + 1 },
      { count: 2, bytes: 1 },
      { count: 1, bytes: 921601 },
      { count: -1, bytes: 0 },
      { count: 1.5, bytes: 10 },
      { count: '1', bytes: 10 },
      { count: 1 },
      { count: 1, bytes: 10, extra: true },
      [1, 10],
    ])
      expect(
        code(() => checkBookUpload({ ...book, images }, 1000)),
        JSON.stringify(images),
      ).toBe('invalid')
  })

  it('accepts a start whose details carry an empty series, as the importer sends them', () => {
    expect(checkBookUpload({ ...book, series: null, seriesNumber: null }, 1000).details).toEqual(NO_DETAILS)
  })

  it('accepts the four details, cleaned and normalised, and empty ones as null', () => {
    const upload = checkBookUpload(
      {
        ...book,
        description: '<p>A <em>novel</em>.</p><p>Two.</p>',
        isbn: '0-14-143951-3',
        publisher: '  Penguin\tClassics ',
        publishedYear: 2003,
      },
      1000,
    )
    expect(upload.details).toEqual({
      description: 'A novel.\n\nTwo.',
      isbn: '9780141439518',
      publisher: 'Penguin Classics',
      publishedYear: 2003,
      series: null,
      seriesNumber: null,
    })
    const empty = checkBookUpload({ ...book, description: ' ', isbn: '', publisher: '', publishedYear: null }, 1000)
    expect(empty.details).toEqual(NO_DETAILS)
  })

  it('accepts a series, cleaned, and its number, rounded to two places', () => {
    const upload = checkBookUpload({ ...book, series: ' The\u202e  Expanse\u0007 ', seriesNumber: 1.5 }, 1000)
    expect(upload.details).toMatchObject({ series: 'The Expanse', seriesNumber: 1.5 })
    expect(checkBookUpload({ ...book, series: 'S', seriesNumber: 2.004 }, 1000).details.seriesNumber).toBe(2)
    expect(checkBookUpload({ ...book, series: 'S', seriesNumber: null }, 1000).details).toMatchObject({
      series: 'S',
      seriesNumber: null,
    })
    expect(checkBookUpload({ ...book, series: '  ', seriesNumber: null }, 1000).details.series).toBeNull()
    expect(checkBookUpload({ ...book, series: 's'.repeat(200) }, 1000).details.series).toHaveLength(200)
  })

  it('refuses a series too long or not text, a number out of range or not a number, and a number with no series', () => {
    for (const bad of [
      { series: 's'.repeat(201) },
      { series: 3 },
      { series: ['x'] },
      { series: 'S', seriesNumber: -1 },
      { series: 'S', seriesNumber: 10000 },
      { series: 'S', seriesNumber: '2' },
      { series: 'S', seriesNumber: 1e-7 },
      { seriesNumber: 2 },
      { series: ' ', seriesNumber: 2 },
    ])
      expect(
        code(() => checkBookUpload({ ...book, ...bad }, 1000)),
        JSON.stringify(bad),
      ).toBe('invalid')
  })

  it('refuses a bad ISBN, a long description or publisher, a future year and the wrong types', () => {
    const next = new Date().getUTCFullYear() + 1
    expect(checkBookUpload({ ...book, publishedYear: next }, 1000).details.publishedYear).toBe(next)
    expect(checkBookUpload({ ...book, description: 'a '.repeat(2000) }, 1000).details.description).toHaveLength(3999)
    for (const bad of [
      { isbn: '9780141439519' },
      { description: 'word '.repeat(801) },
      { publisher: 'p'.repeat(201) },
      { publishedYear: next + 1 },
      { publishedYear: 0 },
      { publishedYear: 1999.5 },
      { publishedYear: '1999' },
      { description: 3 },
      { isbn: 9780141439518 },
      { publisher: ['x'] },
    ])
      expect(code(() => checkBookUpload({ ...book, ...bad }, 1000))).toBe('invalid')
  })

  it('rejects bad metadata', () => {
    expect(code(() => checkBookUpload({ ...book, language: 'english' }, 1000))).toBe('invalid')
    expect(code(() => checkBookUpload({ ...book, author: '' }, 1000))).toBe('invalid')
    expect(code(() => checkBookUpload({ ...book, chapterCount: 0 }, 1000))).toBe('invalid')
    expect(code(() => checkBookUpload({ ...book, chapterCount: 1.5 }, 1000))).toBe('invalid')
    expect(code(() => checkBookUpload({ ...book, chapterCount: 1001 }, 1000))).toBe('too-long')
    expect(code(() => checkBookUpload({ ...book, owner: 'someone' }, 1000))).toBe('invalid')
  })
})

describe('cleanText', () => {
  it('normalises to NFC and strips control and bidi-override characters', () => {
    expect(cleanText('é')).toBe('é')
    expect(cleanText('a‮b⁦c\u0085d')).toBe('abcd')
    expect(cleanText('keep\nlines', true)).toBe('keep\nlines')
    expect(cleanText('keep\nlines')).toBe('keep lines')
  })

  it('strips U+FFFE and U+FFFF, which XML can’t hold, so a downloaded EPUB stays well-formed', () => {
    expect(cleanText('a\ufffeb\uffffc')).toBe('abc')
    expect(cleanText('a\ufffeb', true)).toBe('ab')
  })
})

describe('image blocks', () => {
  const image = (fields: Record<string, unknown>) => ({ type: 'image', image: 1, alt: 'A map', ...fields })

  it('takes a picture with its alt text and caption, cleaned', () => {
    expect(checkBlock(image({ alt: ' A\u0007  map\n', caption: [{ text: 'The\tharbour' }] }))).toEqual({
      type: 'image',
      image: 1,
      alt: 'A map',
      caption: [{ text: 'The harbour' }],
    })
    expect(checkBlock(image({ image: 500 }))).toEqual({ type: 'image', image: 500, alt: 'A map' })
    expect(checkBlock(image({ caption: [{ text: ' ' }] }))).toEqual({ type: 'image', image: 1, alt: 'A map' })
    expect(checkBlock(image({ image: 0, caption: [{ text: 'Figure 1' }] }))).toMatchObject({ image: 0 })
  })

  it.each([
    ['a number over 500', { image: 501 }, 'invalid'],
    ['a negative number', { image: -1 }, 'invalid'],
    ['a fraction', { image: 1.5 }, 'invalid'],
    ['a string', { image: '1' }, 'invalid'],
    ['no picture and no caption', { image: 0 }, 'invalid'],
    ['no picture and an empty caption', { image: 0, caption: [{ text: '  ' }] }, 'invalid'],
    ['an unknown field', { src: 'x.png' }, 'invalid'],
    ['alt that is not text', { alt: 1 }, 'invalid'],
    ['alt over 1,000 characters', { alt: 'a'.repeat(1001) }, 'too-long'],
    [
      'a caption over 2,000 characters',
      { caption: [{ text: 'a'.repeat(1500) }, { text: 'b'.repeat(501) }] },
      'too-long',
    ],
    ['a caption that is not runs', { caption: 'Figure 1' }, 'invalid'],
  ])('refuses %s', (_, fields, problem) => {
    expect(code(() => checkBlock(image(fields)))).toBe(problem)
  })

  it('refuses a missing alt', () => {
    expect(code(() => checkBlock({ type: 'image', image: 1 }))).toBe('invalid')
  })
})

describe('note runs', () => {
  const paragraph = (run: unknown) => () => checkBlock({ type: 'paragraph', runs: [{ text: 'Said' }, run] })
  const note = (mark: unknown, body: unknown) => paragraph({ note: mark, body })

  it('takes a note with its marker and paragraphs, cleaned', () => {
    expect(note(' 1\t', [[{ text: 'A\nnote' }, { br: true }, { text: 'more', style: 'em', chapter: 2 }]])()).toEqual({
      type: 'paragraph',
      runs: [
        { text: 'Said' },
        { note: '1', body: [[{ text: 'A note' }, { br: true }, { text: 'more', style: 'em', chapter: 2 }]] },
      ],
    })
    expect(code(note('*'.repeat(NOTE_MARK_MAX), [[{ text: 'x' }]]))).toBe('accepted')
  })

  it('never takes a note inside a note', () => {
    expect(code(note('1', [[{ text: 'x' }, { note: '2', body: [[{ text: 'y' }]] }]]))).toBe('invalid')
  })

  it('needs a marker of 1 to 16 characters', () => {
    expect(code(note('  ', [[{ text: 'x' }]]))).toBe('invalid')
    expect(code(note('', [[{ text: 'x' }]]))).toBe('invalid')
    expect(code(note(1, [[{ text: 'x' }]]))).toBe('invalid')
    expect(code(note('*'.repeat(NOTE_MARK_MAX + 1), [[{ text: 'x' }]]))).toBe('too-long')
  })

  it('needs 1 to 20 paragraphs and at most 10,000 characters of text', () => {
    const paragraphs = (n: number) => Array.from({ length: n }, () => [{ text: 'x' }])
    expect(code(note('1', paragraphs(NOTE_PARAGRAPHS_MAX)))).toBe('accepted')
    expect(code(note('1', paragraphs(NOTE_PARAGRAPHS_MAX + 1)))).toBe('too-long')
    expect(code(note('1', []))).toBe('invalid')
    expect(code(note('1', [[{ text: 'x'.repeat(NOTE_TEXT_MAX) }]]))).toBe('accepted')
    expect(
      code(note('1', [[{ text: 'x'.repeat(NOTE_TEXT_MAX / 2) }], [{ text: 'x'.repeat(NOTE_TEXT_MAX / 2 + 1) }]])),
    ).toBe('too-long')
  })

  it('rejects any other field on a note', () => {
    expect(code(paragraph({ note: '1', body: [[{ text: 'x' }]], href: '#n1' }))).toBe('invalid')
    expect(code(paragraph({ note: '1' }))).toBe('invalid')
    expect(code(paragraph({ note: '1', body: 'x' }))).toBe('invalid')
  })
})

describe('maths runs', () => {
  const paragraph = (run: unknown) => () => checkBlock({ type: 'paragraph', runs: [{ text: 'So' }, run] })
  const x = [{ tag: 'mi', children: ['x'] }]

  it('takes a formula, with display, the book’s alt text and the Markdown TeX when given', () => {
    expect(paragraph({ math: x, display: true, alt: ' x\nsquared ', tex: 'x^2\n' })()).toEqual({
      type: 'paragraph',
      runs: [{ text: 'So' }, { math: x, display: true, alt: 'x squared', tex: 'x^2\n' }],
    })
    expect(paragraph({ math: x })()).toEqual({ type: 'paragraph', runs: [{ text: 'So' }, { math: x }] })
  })

  it('takes a formula inside a note', () => {
    expect(code(paragraph({ note: '1', body: [[{ text: 'See ' }, { math: x }]] }))).toBe('accepted')
  })

  it('rejects an element or attribute outside the allowlist, and a bad display', () => {
    expect(code(paragraph({ math: [{ tag: 'script', children: ['x'] }] }))).toBe('invalid')
    expect(code(paragraph({ math: [{ tag: 'mi', attrs: { href: 'x' }, children: [] }] }))).toBe('invalid')
    expect(code(paragraph({ math: x, display: false }))).toBe('invalid')
    expect(code(paragraph({ math: x, style: 'x' }))).toBe('invalid')
  })

  it('caps the alt text at 1,000 characters and the TeX at the formula’s text cap', () => {
    expect(code(paragraph({ math: x, alt: 'a'.repeat(ALT_MAX + 1) }))).toBe('too-long')
    expect(code(paragraph({ math: x, tex: 'a'.repeat(MATH_TEXT_MAX + 1) }))).toBe('too-long')
    expect(code(paragraph({ math: [{ tag: 'mi', children: ['x'.repeat(MATH_TEXT_MAX + 1)] }] }))).toBe('too-long')
  })
})

describe('readings', () => {
  const run = (value: unknown) => () => checkBlock({ type: 'paragraph', runs: [value] })

  it('takes a reading over a run’s text, cleaned, with a style and a link to a chapter', () => {
    expect(run({ text: '漢字', ruby: ' かん\tじ\u0007 ', style: 'em', chapter: 2 })()).toEqual({
      type: 'paragraph',
      runs: [{ text: '漢字', ruby: 'かん じ', style: 'em', chapter: 2 }],
    })
  })

  it('needs 1 to 100 characters of text, and never on code', () => {
    expect(code(run({ text: '漢', ruby: 'か'.repeat(100) }))).toBe('accepted')
    expect(code(run({ text: '漢', ruby: 'か'.repeat(101) }))).toBe('too-long')
    expect(code(run({ text: '漢', ruby: ' ' }))).toBe('invalid')
    expect(code(run({ text: '漢', ruby: 1 }))).toBe('invalid')
    expect(code(run({ text: '漢', ruby: 'かん', style: 'code' }))).toBe('invalid')
  })
})
