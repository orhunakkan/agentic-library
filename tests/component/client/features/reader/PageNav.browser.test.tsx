import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { BottomBar } from '~/client/features/reader/PageNav'
import type { ProgressMode } from '~/client/features/reader/prefs'
import { chapterFixture } from '../../../../fixtures/books'
import { readerViewAt } from '../../../../support/client/reader-view'
import { mountAt } from '../../../../support/client/router'

/** What a page's Run buttons ask for the examples above one, which nothing here presses. */
vi.mock('~/server/functions', () => ({ getChapterListings: vi.fn() }))

const LONG_TITLE = 'The Conduct of Life, with Notes on Fate, Power, Wealth and Culture'

/**
 * The bar on the second page of a chapter of `pages` pages, in a window `width` px wide. From 900 px the Contents rail
 * takes 288 px of it. With `chapterLinks`, the links go to chapters with long titles rather than to pages.
 */
async function mountBar(
  pages: number,
  width: number,
  {
    chapterLinks = false,
    mode = 'page',
    askOpen = false,
  }: { chapterLinks?: boolean; mode?: ProgressMode; askOpen?: boolean } = {},
) {
  await page.viewport(width, 800)
  if (askOpen) {
    document.documentElement.dataset.readerAsk = 'open'
    onTestFinished(() => {
      delete document.documentElement.dataset.readerAsk
    })
  }
  const href = '/read/essays/history/2'
  const view = readerViewAt(chapterFixture, href)
  const dots = Array.from({ length: pages }, (_, i) => ({ href: `/read/essays/history/${i + 1}`, current: i === 1 }))
  await mountAt(
    href,
    <BottomBar
      view={{
        ...view,
        nav: chapterLinks
          ? {
              ...view.nav,
              dots,
              prev: { kind: 'chapter', href: '/read/essays/fate', title: LONG_TITLE },
              next: { kind: 'chapter', href: '/read/essays/power', title: LONG_TITLE },
            }
          : { ...view.nav, dots },
      }}
      progression="ltr"
      goTo={vi.fn()}
      onShare={vi.fn()}
      progressMode={mode}
      wordsPerMinute={250}
      onProgressMode={vi.fn()}
    />,
  )
  await expect.element(page.getByRole('navigation', { name: 'Page navigation' })).toBeVisible()
}

const dotsList = () => page.getByTestId('reader-page-dots')
const rect = (element: Element) => element.getBoundingClientRect()
const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

describe('the page dots', () => {
  it('give each page a 24 px square to tap, and still look like dots', async () => {
    await mountBar(3, 1280)
    const dots = page.getByTestId('reader-page-dot').elements()
    expect(dots).toHaveLength(3)
    for (const dot of dots) expect([rect(dot).width, rect(dot).height]).toEqual([24, 24])
    for (const [a, b] of [
      [dots[0], dots[1]],
      [dots[1], dots[2]],
    ] as const)
      expect(a && b && overlaps(rect(a), rect(b))).toBe(false)
    /** What shows is the content box: 6 px dots, and an 18 px pill for the current page. */
    const shown = dots.map((dot) => {
      const style = getComputedStyle(dot)
      return [style.backgroundClip, style.width, style.height]
    })
    expect(shown).toEqual([
      ['content-box', '6px', '6px'],
      ['content-box', '18px', '6px'],
      ['content-box', '6px', '6px'],
    ])
  })

  it.each([
    [20, 1600, false, 'page'],
    [14, 1300, false, 'page'],
    [14, 1300, true, 'page'],
    [6, 800, false, 'page'],
    [6, 800, true, 'page'],
    [6, 1300, false, 'time'],
    [10, 1600, true, 'time'],
  ] as const)(
    'show all %i of a chapter’s dots in a %i px window (chapter links: %s, showing %s), clear of everything else',
    async (pages, width, chapterLinks, mode) => {
      await mountBar(pages, width, { chapterLinks, mode })
      await expect.element(dotsList()).toBeVisible()
      expect(page.getByRole('list', { name: 'Pages in this chapter' }).elements()).toHaveLength(1)
      const list = rect(dotsList().element())
      for (const testId of ['reader-previous-page', 'reader-progress-mode', 'reader-next-page'])
        expect([testId, overlaps(list, rect(page.getByTestId(testId).element()))]).toEqual([testId, false])
      const share = page.getByTestId('reader-share').element()
      if (getComputedStyle(share).display !== 'none') expect(overlaps(list, rect(share))).toBe(false)
    },
  )

  it.each([
    [21, 'page'],
    [11, 'time'],
  ] as const)('leave out %i dots showing %s, which no bar has room for', async (pages, mode) => {
    await mountBar(pages, 1600, { mode })
    expect(page.getByTestId('reader-progress-mode').element()).toBeVisible()
    expect(dotsList().query()).toBeNull()
  })

  it.each<[number, number, ProgressMode]>([
    [18, 1200, 'page'],
    [10, 780, 'page'],
    [6, 680, 'page'],
    [6, 1200, 'time'],
  ])(
    'hide a chapter’s %i dots in a %i px window showing %s, which has no room for them all',
    async (pages, width, mode) => {
      await mountBar(pages, width, { mode })
      await expect.element(dotsList()).not.toBeVisible()
    },
  )

  it.each([
    ['time left, with the Contents rail', 6, 948, 'time', false],
    ['time left, at the most dots', 22, 1600, 'time', false],
    ['the page, with the rail and Ask open', 3, 1024, 'page', true],
    ['time left, on a phone', 3, 360, 'time', false],
    ['the page, on a 320 px phone', 3, 320, 'page', false],
    ['time left, on a 320 px phone', 3, 320, 'time', false],
  ] as const)('keep both page links inside the bar, showing %s', async (_, pages, width, mode, askOpen) => {
    await mountBar(pages, width, { mode, askOpen })
    const bar = rect(page.getByRole('navigation', { name: 'Page navigation' }).element())
    for (const testId of ['reader-previous-page', 'reader-next-page']) {
      const link = rect(page.getByTestId(testId).element())
      expect([testId, link.left >= bar.left, link.right <= bar.right]).toEqual([testId, true, true])
    }
    const dots = dotsList().query()
    if (dots && getComputedStyle(dots).display !== 'none')
      for (const testId of ['reader-previous-page', 'reader-progress-mode', 'reader-next-page'])
        expect([testId, overlaps(rect(dots), rect(page.getByTestId(testId).element()))]).toEqual([testId, false])
  })
})
