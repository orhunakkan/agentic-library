import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Page } from '~/client/features/reader/Page'
import { BottomBar } from '~/client/features/reader/PageNav'
import { READER_THEMES } from '~/shared/sync/sync'
import { chapterFixture } from '../../../fixtures/books'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { readerViewAt } from '../../../support/client/reader-view'
import { mountAt } from '../../../support/client/router'

/** The reader's page and its bar, in the frame the Reader gives them, on the second of three pages. */
async function mountReaderPage() {
  const href = '/read/essays/history/2'
  const view = readerViewAt(chapterFixture, href)
  await mountAt(
    href,
    <div data-reader className="min-h-dvh bg-r-page text-r-ink">
      <Page
        view={view}
        turn="forward"
        onFootnote={vi.fn()}
        onSwipe={vi.fn()}
        onTap={() => false}
        areaRef={null}
        onRoot={vi.fn()}
      />
      <BottomBar
        view={view}
        goTo={vi.fn()}
        onShare={vi.fn()}
        progressMode="page"
        wordsPerMinute={null}
        onProgressMode={vi.fn()}
      />
    </div>,
  )
  await expect.element(page.getByText('h2', { exact: true })).toBeVisible()
}

describe.each(READER_THEMES)('the reader’s %s theme', (theme) => {
  it.each(['default', 'warm'] as const)('has no accessibility problems in the %s tone', async (tone) => {
    await page.viewport(1280, 800)
    const root = document.documentElement
    root.dataset.readerTheme = theme
    root.dataset.tone = tone
    onTestFinished(() => {
      delete root.dataset.readerTheme
      delete root.dataset.tone
    })
    await mountReaderPage()
    await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})
