import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import { customTokens, THEME_TOKENS } from '~/client/features/reader/custom-theme'
import { Page } from '~/client/features/reader/Page'
import { BottomBar } from '~/client/features/reader/PageNav'
import { DEFAULT_PREFS, type ReaderPrefs } from '~/client/features/reader/prefs'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import { FootnoteSheet } from '~/client/features/reader/Sheets'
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

type Tone = 'default' | 'warm'

/** Puts the reader's theme and tone on the page, as the Reader does, until the test finishes. */
async function showTheme(theme: string, tone: Tone) {
  await page.viewport(1280, 800)
  const root = document.documentElement
  root.dataset.readerTheme = theme
  root.dataset.tone = tone
  onTestFinished(() => {
    delete root.dataset.readerTheme
    delete root.dataset.tone
  })
}

/** The reader's popups, each mounted open with a little of what it shows, where the reader's colours apply. */
const POPUPS: Record<string, { mount: (tone: Tone, prefs?: ReaderPrefs) => Promise<unknown>; testId: string }> = {
  'reading settings': {
    testId: 'reader-settings-popover',
    mount: (tone, prefs = DEFAULT_PREFS) =>
      mountAt(
        '/read/essays/history/2',
        <SettingsPopover
          tone={tone}
          prefs={prefs}
          update={vi.fn()}
          showPanel
          syncs
          offersRecap={false}
          open
          onOpenChange={vi.fn()}
          trigger={<button type="button">Settings</button>}
        />,
      ),
  },
  'highlight popover': {
    testId: 'highlight-popover',
    mount: (tone) =>
      mountAt(
        '/read/essays/history/2',
        <HighlightPopover
          item={{ key: 'h1', color: 'yellow', note: 'Worth reading again.', tags: ['history'] }}
          rect={new DOMRect(200, 200, 120, 20)}
          tone={tone}
          onClose={vi.fn()}
          onColor={vi.fn()}
          onNote={vi.fn()}
          onTags={vi.fn()}
          explainDisabled={false}
          onCopy={vi.fn()}
          onDelete={vi.fn()}
        />,
      ),
  },
  'footnote sheet': {
    testId: 'reader-footnote-sheet',
    mount: (tone) =>
      mountAt(
        '/read/essays/history/2',
        <FootnoteSheet
          tone={tone}
          note={{
            kind: 'html',
            html: '<p>Herodotus, <em>Histories</em>, book one, with <a href="#n1">a link</a>.</p>',
          }}
          onClose={vi.fn()}
        />,
      ),
  },
}

describe.each(READER_THEMES)('the reader’s %s theme', (theme) => {
  it.each(['default', 'warm'] as const)('has no accessibility problems in the %s tone', async (tone) => {
    await showTheme(theme, tone)
    await mountReaderPage()
    await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  describe.each(Object.entries(POPUPS))('with the %s open', (_, popup) => {
    it.each(['default', 'warm'] as const)('has no accessibility problems in the %s tone', async (tone) => {
      await showTheme(theme, tone)
      await popup.mount(tone)
      await expect.element(page.getByTestId(popup.testId)).toBeVisible()
      await expectNoAxeViolations(document.body)
    })
  })
})

/**
 * Custom pairs at the edge of what the settings accept, and a saturated one, with their tokens set inline on the root as
 * applyPrefs sets them, so what is checked is what a reader who chose them sees.
 */
const CUSTOM_PAIRS = [
  { paper: '#ffffff', ink: '#545454' },
  { paper: '#535353', ink: '#ffffff' },
  { paper: '#000000', ink: '#9e9e9e' },
  { paper: '#31bd57', ink: '#000000' },
]

describe.each(CUSTOM_PAIRS)('the reader’s custom theme in $ink on $paper', (custom) => {
  async function showCustom(tone: Tone) {
    await showTheme('custom', tone)
    const root = document.documentElement
    const tokens = customTokens(custom)
    for (const token of THEME_TOKENS) root.style.setProperty(`--r-${token}`, tokens[token])
    onTestFinished(() => {
      for (const token of THEME_TOKENS) root.style.removeProperty(`--r-${token}`)
    })
  }

  it.each(['default', 'warm'] as const)('has no accessibility problems in the %s tone', async (tone) => {
    await showCustom(tone)
    await mountReaderPage()
    await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  describe.each(Object.entries(POPUPS))('with the %s open', (_, popup) => {
    it.each(['default', 'warm'] as const)('has no accessibility problems in the %s tone', async (tone) => {
      await showCustom(tone)
      await popup.mount(tone, { ...DEFAULT_PREFS, theme: 'custom', custom })
      await expect.element(page.getByTestId(popup.testId)).toBeVisible()
      await expectNoAxeViolations(document.body)
    })
  })
})

/** The colours in a computed box-shadow that show: any but a fully transparent one. */
function shownShadowColors(element: Element): string[] {
  const colors = getComputedStyle(element).boxShadow.match(/rgba?\([^)]*\)/g) ?? []
  return colors.filter((color) => !/^rgba\(.*,\s*0\)$/.test(color))
}

describe('the reader’s e-ink display', () => {
  /** Puts the theme on the page with the e-ink display on over it, as the Reader does, until the test finishes. */
  async function showEink(theme: string, tone: Tone) {
    await showTheme(theme, tone)
    const root = document.documentElement
    root.dataset.readerEink = 'on'
    onTestFinished(() => {
      delete root.dataset.readerEink
    })
  }

  describe.each(READER_THEMES)('over the %s theme', (theme) => {
    it('draws the page and its bar in black on white, with no accessibility problems', async () => {
      await showEink(theme, 'default')
      await mountReaderPage()
      await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
      const article = page.getByTestId('reader-page').element()
      expect(getComputedStyle(article).color).toBe('rgb(0, 0, 0)')
      expect(getComputedStyle(article).backgroundColor).toBe('rgb(255, 255, 255)')
      const reader = document.querySelector('[data-reader]')
      if (!reader) throw new Error('No reader on the page')
      expect(getComputedStyle(reader).backgroundColor).toBe('rgb(255, 255, 255)')
      const progress = page.getByText(/Page 2 of 3/).element()
      expect(getComputedStyle(progress).color, 'muted text is black too').toBe('rgb(0, 0, 0)')
      await expectNoAxeViolations(document.body)
    })

    it.each(Object.entries(POPUPS))('has no accessibility problems with the %s open', async (_, popup) => {
      await showEink(theme, 'warm')
      await popup.mount('warm', { ...DEFAULT_PREFS, theme: theme as ReaderPrefs['theme'], eink: true })
      const popupElement = page.getByTestId(popup.testId)
      await expect.element(popupElement).toBeVisible()
      /**
       * Every change of style transitions in 1ms on e-ink, the popup's move to its place among them, so for the frame it
       * appears in it is still at the window's corner, where axe takes the dialog for hidden and its focus guards for
       * focusable. The reader sees it only once it has arrived.
       */
      await expect.poll(() => document.getAnimations().length).toBe(0)
      expect(getComputedStyle(popupElement.element()).backgroundColor).toBe('rgb(255, 255, 255)')
      expect(getComputedStyle(popupElement.element()).color).toBe('rgb(0, 0, 0)')
      await expectNoAxeViolations(document.body)
    })
  })

  it('takes the shadows and the frosted glass off the page and its bar', async () => {
    await showEink('light', 'default')
    await mountReaderPage()
    await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
    expect(shownShadowColors(page.getByTestId('reader-page').element())).toEqual([])
    const bar = document.querySelector('[data-reader] .backdrop-blur-\\[14px\\]')
    if (!bar) throw new Error('No frosted bar on the page')
    expect(getComputedStyle(bar).backdropFilter).toBe('none')
  })

  it('keeps the ring round the chosen highlight colour, as rings show state', async () => {
    await showEink('light', 'default')
    await POPUPS['highlight popover']?.mount('default')
    await expect.poll(() => document.getAnimations().length).toBe(0)
    const chosen = document.querySelector('input[data-key="yellow"] + span')
    if (!chosen) throw new Error('No swatch for the chosen colour')
    expect(shownShadowColors(chosen)).toContain('rgb(0, 0, 0)')
  })

  it('stops transitions everywhere, not only in the reader', async () => {
    await showEink('light', 'default')
    await mountAt('/library', <div className="transition duration-300" data-testid="outside" />)
    const outside = page.getByTestId('outside').element()
    expect(outside.closest('[data-reader]')).toBeNull()
    expect(getComputedStyle(outside).transitionDuration).toBe('0.001s')
  })

  it('leaves transitions alone while it is off', async () => {
    await showTheme('light', 'default')
    await mountAt('/library', <div className="transition duration-300" data-testid="outside" />)
    expect(getComputedStyle(page.getByTestId('outside').element()).transitionDuration).toBe('0.3s')
  })
})
