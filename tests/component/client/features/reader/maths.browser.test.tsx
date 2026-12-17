import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PageBody } from '~/client/features/reader/Page'
import { buildReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import { paginate } from '~/shared/import/paginate'
import { renderBlocks } from '~/shared/import/render'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { mountAt } from '../../../../support/client/router'

/** What a page's Run buttons ask for the examples above one, which nothing here presses. */
vi.mock('~/server/functions', () => ({ getChapterListings: vi.fn() }))

/** A chapter page as the server renders an EPUB paragraph with a fraction in the middle of it. */
const [html = ''] = paginate(
  renderBlocks([
    {
      type: 'paragraph',
      runs: [
        { text: 'Take ' },
        {
          math: [
            {
              tag: 'mfrac',
              children: [
                { tag: 'mn', children: ['1'] },
                { tag: 'mn', children: ['2'] },
              ],
            },
          ],
          alt: 'one half',
        },
        { text: ' of the cake.' },
      ],
    },
  ]),
)

const book: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [{ id: 'ch_1', slug: 'history', title: 'History', pages: [html] }],
}

describe('a chapter page with maths', () => {
  it('lays the formula out natively, with the words around it intact', async () => {
    const view = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, book, 'history')
    if (!view) throw new Error('no view')
    await mountAt(
      '/read/essays/history',
      <div className="prose-reader">
        <PageBody view={view} onFootnote={() => {}} onRoot={() => {}} />
      </div>,
    )
    const paragraph = page.getByText(/Take/)
    await expect.element(paragraph).toBeVisible()
    const math = paragraph.element().querySelector('math')
    expect(math).toBeInstanceOf(MathMLElement)
    expect(math?.getBoundingClientRect().height).toBeGreaterThan(0)
    expect(math?.querySelector('mfrac')?.getBoundingClientRect().height).toBeGreaterThan(
      math?.querySelector('mn')?.getBoundingClientRect().height ?? Number.POSITIVE_INFINITY,
    )
    expect(paragraph.element().textContent).toBe('Take 12 of the cake.')
  })
})
