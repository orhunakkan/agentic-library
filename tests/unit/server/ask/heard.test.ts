import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type BookText, bookText } from '~/server/ask/book-text'
import { justHeard, textUpTo, transcriptText } from '~/server/ask/heard'
import type { TranscriptPiece } from '~/server/audiobooks/transcripts'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { sentenceSpans } from '~/shared/read-aloud/sentences'

/** A book of one chapter with these pages. */
const bookOf = (...pages: string[]) =>
  ({ kind: 'chapter', slug: 'b', chapters: [{ slug: 'one', title: 'One', pages }] }) as unknown as ChapterBook

/** Ask's blocks of page `pageIndex`, cut where the page's own text has just said `sentence`. */
function cutAfter(book: ChapterBook, pageIndex: number, sentence: string): string[] {
  const at = (bookPages(book)[pageIndex]?.text ?? '').indexOf(sentence)
  expect(at, `"${sentence}" is on the page`).toBeGreaterThanOrEqual(0)
  return cutAt(book, pageIndex, at + sentence.length).pages[pageIndex]?.blocks ?? []
}

const cutAt = (book: ChapterBook, pageIndex: number, end: number) =>
  textUpTo(bookText(book), pageIndex, book.chapters.flatMap((chapter) => chapter.pages)[pageIndex] ?? '', end)

describe('textUpTo', () => {
  const page = [
    '<h3>The Harbour</h3>',
    '<p>It was quiet. The boats slept.</p>',
    '<ol><li>1 lantern was lit.</li><li>Another went out. Nobody saw.</li></ol>',
    '<p>She ran <code>tide()</code> twice. Then it rained.</p>',
    '<pre>let tide = 1;\nlet wind = 2;</pre>',
    '<p>The storm came.</p>',
  ].join('')

  it('ends a page in the middle of a paragraph, with the heading before it', () => {
    expect(cutAfter(bookOf(page), 0, 'It was quiet.')).toEqual(['The Harbour\n\nIt was quiet.'])
  })

  it('ends it inside a list, keeping the markers Ask adds', () => {
    expect(cutAfter(bookOf(page), 0, 'Another went out.')).toEqual([
      'The Harbour\n\nIt was quiet. The boats slept.',
      '1. 1 lantern was lit.\n2. Another went out.',
    ])
  })

  it('ends it after code in a line, and after a listing', () => {
    expect(cutAfter(bookOf(page), 0, 'twice.').at(-1)).toBe('She ran `tide()` twice.')
    expect(cutAfter(bookOf(page), 0, 'let wind = 2;').join('\n')).not.toContain('storm')
  })

  it('finds its way past furigana, which is no part of the page’s text', () => {
    const book = bookOf('<p><ruby>漢字<rt data-highlight-skip>かんじ</rt></ruby>を読む。次の文。</p>')
    expect(cutAfter(book, 0, '漢字を読む。')).toEqual(['漢字を読む。'])
  })

  it('keeps the page whole when its last sentence is being narrated', () => {
    const book = bookOf(page, '<p>The next page.</p>')
    expect(cutAfter(book, 0, 'The storm came.')).toEqual(bookText(book).pages[0]?.blocks)
  })

  it('holds no page after the place, and leaves the text it was given as it was', () => {
    const text = bookText(bookOf(page, '<p>The next page.</p>'))
    const before = JSON.stringify(text)
    const cut = textUpTo(text, 0, page, 'The HarbourIt was quiet.'.length)
    expect(cut.pages[0]?.blocks).toEqual(['The Harbour\n\nIt was quiet.'])
    expect(cut.pages).toHaveLength(1)
    expect(cut.chapters).toEqual(text.chapters)
    expect(JSON.stringify(text)).toBe(before)
  })

  it.each([
    ['TeX', 'data-tex="\\alpha \\leq \\frac{x}{2}"', '$\\alpha \\leq \\frac{x}{2}$'],
    ['words of the book’s own', 'alttext="alpha is at most half of x"', 'alpha is at most half of x'],
  ])('finds its way past a formula written as %s', (_, attribute, written) => {
    const formula = `<math ${attribute}><mi>α</mi><mo>≤</mo><mi>x</mi><mn>2</mn></math>`
    const book = bookOf(
      `<p>We know that ${formula} holds. The proof is short. So is ${formula}</p><p>The end is near.</p>`,
    )
    expect(cutAfter(book, 0, 'The proof is short.')).toEqual([`We know that ${written} holds. The proof is short.`])
    /** A sentence that ends with a formula has it whole, and one cut inside a formula goes up to it. */
    const end = (bookPages(book)[0]?.text ?? '').indexOf('The end')
    expect(cutAt(book, 0, end).pages[0]?.blocks).toEqual([
      `We know that ${written} holds. The proof is short. So is ${written}`,
    ])
    expect(cutAt(book, 0, end - 1).pages[0]?.blocks).toEqual([
      `We know that ${written} holds. The proof is short. So is`,
    ])
  })

  it('gives nothing after the place when what is said there is said again later', () => {
    const tex = 'data-tex="\\alpha_1 + \\alpha_2 = \\beta"'
    const butler = bookOf(
      `<p>Take <math ${tex}><mi>α1+α2=β</mi></math>. Good.</p><p>The butler did it. In short, α1+α2=β is his number.</p>`,
    )
    expect(cutAfter(butler, 0, 'Good.').join(' ')).not.toContain('butler')
    const area = bookOf(
      '<p>We have <math alttext="area"><mi>A=wh</mi></math>.</p><p>A week later = when he hanged.</p>',
    )
    expect(cutAfter(area, 0, 'A=wh.')).toEqual(['We have area.'])
  })

  it('counts characters as the page’s text does, entities and all', () => {
    const book = bookOf('<p>Fish &amp; chips &lt;3 &#8220;hot&#8221;. Then rain.</p>')
    expect(cutAfter(book, 0, '“hot”.')).toEqual(['Fish & chips <3 “hot”.'])
  })
})

describe('textUpTo on real books', () => {
  const letters = (text: string) => text.replace(/\s+/g, '')

  it.each(['pride-and-prejudice', 'the-prophet', 'fixture-code-book'])(
    'cuts every page of %s at each sentence',
    (slug) => {
      const book = JSON.parse(readFileSync(`tests/fixtures/content/books/${slug}.json`, 'utf8')) as ChapterBook
      const text = bookText(book)
      const pages = book.chapters.flatMap((chapter) => chapter.pages)
      for (const [pageIndex, page] of bookPages(book).entries()) {
        const whole = letters((text.pages[pageIndex]?.blocks ?? []).join(''))
        for (const [, end] of sentenceSpans(page.text, 'en')) {
          const cut = textUpTo(text, pageIndex, pages[pageIndex] ?? '', end).pages[pageIndex]?.blocks ?? []
          const given = letters(cut.join(''))
          const heard = letters(page.text.slice(0, end))
          expect(given.length, page.href).toBeGreaterThanOrEqual(heard.length)
          /** What is left out is at least what hasn't been heard, give or take the fence that closes a cut listing. */
          const unheard = letters(page.text).length - heard.length
          expect(whole.length - given.length, page.href).toBeGreaterThanOrEqual(unheard - 3)
        }
      }
    },
  )
})

const ID = '3f2b8c1e-5f0a-4b6e-9c7d-1a2b3c4d5e6f'

/** Words said one after another from `fromMs`, half a second each. */
const said = (text: string, fromMs: number, stepMs = 500) =>
  text
    .split(' ')
    .map((word, i) => ({ text: word, startMs: fromMs + i * stepMs, endMs: fromMs + i * stepMs + stepMs - 100 }))

const piece = (
  fileN: number,
  words: TranscriptPiece['words'],
  over: Partial<TranscriptPiece> = {},
): TranscriptPiece => ({
  fileN,
  startMs: 0,
  endMs: 1_000_000,
  done: true,
  timed: true,
  words,
  ...over,
})

/** Two audio chapters in the first file, the second from ten minutes on, and a third in a file of its own. */
const audiobook = {
  id: ID,
  language: 'en',
  chapters: [
    { position: 1, title: 'Calm', fileN: 1, startMs: 0, durationMs: 600_000 },
    { position: 2, title: 'The Storm', fileN: 1, startMs: 600_000, durationMs: 600_000 },
    { position: 3, title: 'After', fileN: 2, startMs: 0, durationMs: 600_000 },
  ],
}
const pieces = [
  piece(1, [
    ...said('It was quiet. The boats slept.', 0),
    ...said('The rain came at noon. It stayed.', 240_000),
    ...said('Thunder broke. Everyone ran.', 600_000),
  ]),
  piece(2, said('The sun rose again.', 0)),
]

const pagesOf = (text: BookText) => text.pages.map(({ label, blocks }) => [label, blocks])

describe('transcriptText', () => {
  it('makes a chapter of each audio chapter and a page of every two minutes with words', async () => {
    const text = await transcriptText(audiobook, pieces, { episode: 3, ms: 600_000 })
    expect(pagesOf(text)).toEqual([
      ['Ch. 1 · 0:00', ['It was quiet. The boats slept.']],
      ['Ch. 1 · 4:00', ['The rain came at noon. It stayed.']],
      ['Ch. 2 · 0:00', ['Thunder broke. Everyone ran.']],
      ['Ch. 3 · 0:00', ['The sun rose again.']],
    ])
    expect(text.chapters).toEqual([
      { title: 'Calm', slug: '1', firstPage: 0, pageCount: 2 },
      { title: 'The Storm', slug: '2', firstPage: 2, pageCount: 1 },
      { title: 'After', slug: '3', firstPage: 3, pageCount: 1 },
    ])
    expect(text.pages[1]).toMatchObject({
      heading: 'Chapter 1: Calm, from 4:00',
      href: `/account/books/${ID}?listen=1&at=240`,
      chapterIndex: 0,
      printedPage: null,
    })
  })

  it('stops at the last word that ended by the place, with nothing of the chapters after it', async () => {
    const text = await transcriptText(audiobook, pieces, { episode: 2, ms: 1_000 })
    expect(text.pages.at(-1)?.blocks).toEqual(['Thunder broke.'])
    expect(text.chapters.map((chapter) => chapter.title)).toEqual(['Calm', 'The Storm'])
    expect((await transcriptText(audiobook, pieces, { episode: 2, ms: 800 })).pages.at(-1)?.blocks).toEqual(['Thunder'])
    expect((await transcriptText(audiobook, pieces, { episode: 1, ms: 100 })).pages).toEqual([])
  })

  it('leaves out a word begun in the chapter before and still being said', async () => {
    const across = [piece(1, [...said('All slept.', 598_000), { text: 'Boom', startMs: 599_900, endMs: 600_400 }])]
    expect((await transcriptText(audiobook, across, { episode: 2, ms: 100 })).pages.at(-1)?.blocks).toEqual([
      'All slept.',
    ])
    expect((await transcriptText(audiobook, across, { episode: 2, ms: 500 })).pages.at(-1)?.blocks).toEqual([
      'All slept. Boom',
    ])
  })

  it('counts the words of a piece without times of their own only once the piece is over', async () => {
    const untimed = [
      piece(1, said('It was quiet.', 0), { timed: false, startMs: 0, endMs: 20_000 }),
      piece(1, said('The king is dead.', 20_000), { timed: false, startMs: 20_000, endMs: 40_000 }),
    ]
    const blocksAt = async (ms: number) =>
      (await transcriptText(audiobook, untimed, { episode: 1, ms })).pages.flatMap((page) => page.blocks)
    expect(await blocksAt(19_999)).toEqual([])
    expect(await blocksAt(39_999)).toEqual(['It was quiet.'])
    expect(await blocksAt(40_000)).toEqual(['It was quiet. The king is dead.'])
  })

  it('puts a sentence said across two minutes on the page it begins on', async () => {
    const words = said('The wind rose and fell and rose. Then calm.', 118_000)
    const text = await transcriptText(audiobook, [piece(1, words)], { episode: 1, ms: 600_000 })
    expect(pagesOf(text)).toEqual([
      ['Ch. 1 · 0:00', ['The wind rose and fell and rose.']],
      ['Ch. 1 · 2:00', ['Then calm.']],
    ])
  })

  it('keeps blocks to whole sentences of about 600 characters, even where no sentence ends', async () => {
    const sentences = Array.from({ length: 40 }, (_, i) => `Wave number ${i} broke on the shore.`).join(' ')
    const blocks = (await transcriptText(audiobook, [piece(1, said(sentences, 0, 100))], { episode: 1, ms: 600_000 }))
      .pages[0]?.blocks
    expect(blocks?.join(' ')).toBe(sentences)
    expect(blocks?.every((block) => block.length <= 600 && block.endsWith('.'))).toBe(true)
    const unpunctuated = Array.from({ length: 400 }, (_, i) => `wave${i}`).join(' ')
    const runOn = await transcriptText(audiobook, [piece(1, said(unpunctuated, 0, 100))], { episode: 1, ms: 600_000 })
    expect(runOn.pages.flatMap((page) => page.blocks).join(' ')).toBe(unpunctuated)
    expect(runOn.pages.flatMap((page) => page.blocks).every((block) => block.length <= 600)).toBe(true)
  })

  it('joins the words of a script written without spaces', async () => {
    const words = ['海', 'は', '静か。'].map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 90 }))
    const text = await transcriptText({ ...audiobook, language: 'ja' }, [piece(1, words)], { episode: 1, ms: 1_000 })
    expect(text.pages[0]?.blocks).toEqual(['海は静か。'])
  })
})

describe('justHeard', () => {
  const textOf = (...pages: string[][]) =>
    ({ kind: 'chapter', chapters: [], pages: pages.map((blocks) => ({ blocks })) }) as unknown as BookText

  it('is all of a short text, across its pages', () => {
    expect(justHeard(textOf(['It was quiet.'], ['The boats slept.', 'Nobody came.']), 'en')).toBe(
      'It was quiet.\n\nThe boats slept.\n\nNobody came.',
    )
  })

  it('starts at a sentence when there is more, or at a word when no sentence ends', () => {
    const waves = Array.from({ length: 40 }, (_, i) => `Wave ${i} broke on the shore.`).join(' ')
    expect(justHeard(textOf([waves]), 'en')).toMatch(/^Wave \d+ broke.*Wave 39 broke on the shore\.$/)
    const runOn = justHeard(textOf([Array.from({ length: 400 }, (_, i) => `wave${i}`).join(' ')]), 'en')
    expect(runOn).toMatch(/^wave\d+ .* wave399$/)
    expect(runOn.length).toBeLessThanOrEqual(800)
  })
})
