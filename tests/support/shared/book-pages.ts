import type { BookBlock, Run } from '~/shared/import/blocks'
import { paginate } from '~/shared/import/paginate'
import { type RenderContext, renderBlocks } from '~/shared/import/render'

export const PAGES_BOOK_ID = '0b9e3a64-5c1f-4d1e-9a51-6f3f8f6ad8e2'

/** The address a stored page gives picture `n` of the book. */
export const storedImageSrc = (n: number, bookId = PAGES_BOOK_ID) => `/account/books/${bookId}/images/${n}`

/**
 * A chapter's pages as the server stores them: its blocks rendered with `renderBlocks`, pictures at their account
 * address in book `bookId`, and split with `paginate`. `pictures` lists the numbers of the pictures the book has,
 * each 640 by 480.
 */
export function storedPages(
  blocks: readonly BookBlock[],
  pictures: readonly number[] = [],
  bookId = PAGES_BOOK_ID,
): string[] {
  const context: RenderContext = {
    imageSrc: (n) => storedImageSrc(n, bookId),
    imageSize: (n) => (pictures.includes(n) ? { width: 640, height: 480 } : null),
  }
  return paginate(renderBlocks(blocks, context))
}

export const paragraph = (...runs: Run[]): BookBlock => ({ type: 'paragraph', runs })

/** `count` words of filler, so a chapter is long enough to read as one. */
export const prose = (count: number, word = 'lorem'): BookBlock =>
  paragraph({ text: Array.from({ length: count }, () => word).join(' ') })

/** A formula as the importer reads one: x² with its alt text and TeX. */
export const SQUARE: Run = {
  math: [
    {
      tag: 'msup',
      children: [
        { tag: 'mi', children: ['x'] },
        { tag: 'mn', children: ['2'] },
      ],
    },
  ],
  alt: 'x squared',
  tex: 'x^2',
}

/** One block of each kind the renderer writes, with a picture, a note, maths, a chapter link and a line break. */
export const EVERY_KIND: readonly BookBlock[] = [
  { type: 'heading', level: 3, runs: [{ text: 'A section' }] },
  paragraph({ text: 'One line' }, { br: true }, { text: 'and the next, with ' }, { text: 'stress', style: 'em' }),
  paragraph(
    { text: 'A claim' },
    { note: '1', body: [[{ text: 'The note’s first paragraph.' }], [{ text: 'See ' }, { text: 'two', chapter: 2 }]] },
    { text: ' and a formula ' },
    SQUARE,
    { text: ', then ' },
    { text: 'the next chapter', chapter: 2 },
    { text: ' and a lost one', chapter: 9 },
  ),
  { type: 'heading', level: 4, runs: [{ text: 'A subsection' }] },
  { type: 'image', image: 1, alt: 'A map', caption: [{ text: 'The map' }] },
  { type: 'image', image: 2, alt: '', caption: [{ text: 'A lost picture’s caption' }] },
  { type: 'image', image: 3, alt: 'No caption' },
  { type: 'code', text: 'print("<hi> & bye")', lang: 'python' },
  { type: 'blockquote', paragraphs: [[{ text: 'Quoted' }]] },
  { type: 'list', ordered: false, items: [{ runs: [{ text: 'An item' }] }] },
  { type: 'table', head: [[[{ text: 'Head' }]]], body: [[[{ text: 'Cell' }]]] },
]
