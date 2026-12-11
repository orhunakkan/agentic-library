import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { BottomBar } from '~/client/features/reader/PageNav'
import { chapterFixture } from '../../../../fixtures/books'
import { readerViewAt } from '../../../../support/client/reader-view'
import { mountAt } from '../../../../support/client/router'

const LONG_TITLE = 'The Conduct of Life, with Notes on Fate, Power, Wealth and Culture'

/**
 * The bar on the second page of a chapter of `pages` pages, in a window `width` px wide. From 900 px the Contents rail
 * takes 288 px of it. With `chapterLinks`, the links go to chapters with long titles rather than to pages.
 */
async function mountBar(pages: number, width: number, { chapterLinks = false } = {}) {
  await page.viewport(width, 800)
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
      goTo={vi.fn()}
      onShare={vi.fn()}
      progressMode="page"
      wordsPerMinute={null}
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
    [22, 1600, false],
    [14, 1200, false],
    [14, 1200, true],
    [6, 720, false],
    [6, 720, true],
  ])(
    'show all %i of a chapter’s dots in a %i px window (chapter links: %s), clear of everything else',
    async (pages, width, chapterLinks) => {
      await mountBar(pages, width, { chapterLinks })
      await expect.element(dotsList()).toBeVisible()
      expect(page.getByRole('list', { name: 'Pages in this chapter' }).elements()).toHaveLength(1)
      const list = rect(dotsList().element())
      for (const testId of ['reader-previous-page', 'reader-progress-mode', 'reader-next-page'])
        expect([testId, overlaps(list, rect(page.getByTestId(testId).element()))]).toEqual([testId, false])
      const share = page.getByTestId('reader-share').element()
      if (getComputedStyle(share).display !== 'none') expect(overlaps(list, rect(share))).toBe(false)
    },
  )

  it('leave out a chapter of more than 22 pages’ dots, which no bar has room for', async () => {
    await mountBar(23, 1600)
    expect(page.getByTestId('reader-progress-mode').element()).toBeVisible()
    expect(dotsList().query()).toBeNull()
  })

  it.each([
    [18, 1200],
    [10, 780],
    [6, 680],
  ])('hide a chapter’s %i dots in a %i px window, which has no room for them all', async (pages, width) => {
    await mountBar(pages, width)
    await expect.element(dotsList()).not.toBeVisible()
  })
})
