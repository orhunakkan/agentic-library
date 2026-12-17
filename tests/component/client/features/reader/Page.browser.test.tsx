import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PageBody } from '~/client/features/reader/Page'
import { RunCodeContext } from '~/client/features/run-code/RunButtons'
import type { RunTarget } from '~/client/features/run-code/RunDialog'
import { readerParams } from '~/shared/content/position'
import { buildReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import type { RunLang } from '~/shared/run-code/langs'
import { type ChapterListing, chapterListings } from '~/shared/run-code/listings'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { mountAt } from '../../../../support/client/router'

type Asked = { data: { book: string; chapter: number; lang: RunLang } }
const getChapterListings = vi.hoisted(() => vi.fn<(options: Asked) => Promise<ChapterListing[]>>())
vi.mock('~/server/functions', () => ({ getChapterListings }))

const listing = (lang: RunLang, code: string) => `<pre data-lang="${lang}">${code}</pre>`
const book: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'ch_1', slug: 'words', title: 'Words', pages: ['<p>No code.</p>'] },
    {
      id: 'ch_2',
      slug: 'plots',
      title: 'Plots',
      pages: [
        listing('javascript', 'let a') + listing('python', 'a = 1') + listing('sql', 'select 1'),
        listing('python', 'print(a)'),
      ],
    },
  ],
}

/** Puts the page at `href` up, presses the Run button of its `number`th listing, and gives what it opens. */
async function openListing(href: string, number: number): Promise<RunTarget> {
  const params = readerParams(href)
  const view =
    params && buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, book, params.part, params.n)
  if (!view) throw new Error(`No page at ${href}`)
  const opened: RunTarget[] = []
  await mountAt(
    href,
    <RunCodeContext.Provider value={{ open: (target) => opened.push(target) }}>
      <div style={{ position: 'relative' }}>
        <PageBody view={view} onFootnote={() => {}} onRoot={() => {}} />
      </div>
    </RunCodeContext.Provider>,
  )
  await page
    .getByTestId('run-open')
    .nth(number - 1)
    .click()
  const [target] = opened
  if (!target) throw new Error('Nothing opened')
  return target
}

describe('a page’s Run buttons', () => {
  beforeEach(() => {
    /** As the server answers: the chapter's listings in one language. */
    getChapterListings.mockImplementation(async ({ data }) => {
      const chapter = book.chapters[data.chapter]
      if (!chapter) throw new Error('Not found')
      return chapterListings(data.book, chapter).filter((found) => found.lang === data.lang)
    })
  })

  it('give the listings above in the same language, from the chapter’s earlier pages too', async () => {
    const target = await openListing('/read/essays/plots/2', 1)
    expect(target).toMatchObject({ key: '/read/essays/plots/2#1', code: 'print(a)', lang: 'python' })
    /** Nothing is fetched until the reader asks for the examples above. */
    expect(getChapterListings).not.toHaveBeenCalled()
    expect(await target.above?.()).toEqual([
      { key: '/read/essays/plots#2', page: 1, number: 2, lang: 'python', code: 'a = 1' },
    ])
    expect(getChapterListings).toHaveBeenCalledExactlyOnceWith({ data: { book: 'essays', chapter: 1, lang: 'python' } })
  })

  it('give none to the chapter’s first listing', async () => {
    expect((await openListing('/read/essays/plots', 1)).above).toBeUndefined()
  })

  it('give an empty list to the first listing in its own language', async () => {
    expect(await (await openListing('/read/essays/plots', 3)).above?.()).toEqual([])
  })

  it('give a failure when the listings can’t be fetched', async () => {
    getChapterListings.mockRejectedValue(new Error('offline'))
    const target = await openListing('/read/essays/plots', 2)
    await expect(target.above?.()).rejects.toThrow('offline')
  })
})
