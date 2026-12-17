import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import { customTokens, THEME_TOKENS } from '~/client/features/reader/custom-theme'
import { NO_OWN_FONT } from '~/client/features/reader/own-font'
import { Page } from '~/client/features/reader/Page'
import { BottomBar } from '~/client/features/reader/PageNav'
import { DEFAULT_PREFS, type ReaderPrefs } from '~/client/features/reader/prefs'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import { FootnoteSheet } from '~/client/features/reader/Sheets'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { READER_THEMES } from '~/shared/sync/sync'
import { chapterFixture } from '../../../fixtures/books'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { readerViewAt } from '../../../support/client/reader-view'
import { mountAt } from '../../../support/client/router'

/** What a page's Run buttons ask for the examples above one, which nothing here presses. */
vi.mock('~/server/functions', () => ({ getChapterListings: vi.fn() }))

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
        progression={view.book.direction}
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
          ownFont={NO_OWN_FONT}
          open
          onOpenChange={vi.fn()}
          trigger={<button type="button">Settings</button>}
        />,
      ),
  },
  'settings of a font of the reader’s own whose file is gone': {
    testId: 'reader-settings-popover',
    mount: (tone, prefs = DEFAULT_PREFS) =>
      mountAt(
        '/read/essays/history/2',
        <SettingsPopover
          tone={tone}
          prefs={{ ...prefs, ownFont: true }}
          update={vi.fn()}
          showPanel
          syncs
          offersRecap={false}
          ownFont={{ state: 'missing', font: { name: 'My Font', variable: false, italic: null }, revision: 1 }}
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
          item={{ key: 'h1', color: 'yellow', style: 'underline', note: 'Worth reading again.', tags: ['history'] }}
          rect={new DOMRect(200, 200, 120, 20)}
          tone={tone}
          onClose={vi.fn()}
          onColor={vi.fn()}
          onStyle={vi.fn()}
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
          lang="en"
          direction="ltr"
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

describe('a highlight drawn as a line', () => {
  it.each(READER_THEMES)(
    'shows its own line and a note’s or the open highlight’s, apart, in the %s theme',
    async (theme) => {
      await showTheme(theme, 'default')
      await mountAt('/read/essays/history/2', <p data-testid="text">Words to mark.</p>)
      const text = page.getByTestId('text').element()
      const mark = (name: string) => getComputedStyle(text, `::highlight(${name})`)
      for (const color of HIGHLIGHT_COLORS) {
        const underline = mark(`hl-${color}-underline`)
        expect(underline.textDecorationLine).toBe('underline')
        expect(underline.backgroundColor, 'no fill behind it').toBe('rgba(0, 0, 0, 0)')
        /** 2px of line from 3px down, as the open highlight's, ends where this one starts or above it. */
        expect(Number.parseFloat(underline.textUnderlineOffset)).toBeGreaterThanOrEqual(
          Number.parseFloat(mark('hl-active').textUnderlineOffset) + 2,
        )
        expect(Number.parseFloat(underline.textUnderlineOffset)).toBeGreaterThanOrEqual(
          Number.parseFloat(mark('hl-note').textUnderlineOffset) + 2,
        )
        expect(mark(`hl-${color}-strikethrough`).textDecorationLine).toBe('line-through')
        expect(mark(`hl-${color}-strikethrough`).textDecorationColor).toBe(underline.textDecorationColor)
      }
    },
  )
})

describe('the highlight popover on a small screen', () => {
  it('stays inside the window and scrolls to its last action', async () => {
    await showTheme('light', 'default')
    await page.viewport(390, 480)
    await POPUPS['highlight popover']?.mount('default')
    const popup = page.getByTestId('highlight-popover')
    await expect.element(popup).toBeVisible()
    await settled()
    const box = popup.element().getBoundingClientRect()
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.bottom).toBeLessThanOrEqual(480)
    page.getByTestId('highlight-popover-delete').element().scrollIntoView({ block: 'end' })
    const last = page.getByTestId('highlight-popover-delete').element().getBoundingClientRect()
    expect(last.bottom).toBeLessThanOrEqual(480)
  })
})

/** The colours in a computed box-shadow that show: any but a fully transparent one. */
function shownShadowColors(element: Element): string[] {
  const colors = getComputedStyle(element).boxShadow.match(/rgba?\([^)]*\)/g) ?? []
  return colors.filter((color) => !/^rgba\(.*,\s*0\)$/.test(color))
}

/**
 * Waits until nothing on the page is animating. On e-ink every change of style transitions in 1ms, a popup's move to its
 * place among them, so for the frame a popup appears or moves in it is still on its way, where axe can take the dialog
 * for hidden and its focus guards for focusable. The reader sees it only once it has arrived.
 */
const settled = () => expect.poll(() => document.getAnimations().length).toBe(0)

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
      await settled()
      expect(getComputedStyle(popupElement.element()).backgroundColor).toBe('rgb(255, 255, 255)')
      expect(getComputedStyle(popupElement.element()).color).toBe('rgb(0, 0, 0)')
      await settled()
      await expectNoAxeViolations(document.body)
    })
  })

  it('takes the shadows and the frosted glass off the page, and leaves its bar opaque white', async () => {
    await showEink('light', 'default')
    await mountReaderPage()
    await expect.element(page.getByTestId('reader-page-dots')).toBeVisible()
    expect(shownShadowColors(page.getByTestId('reader-page').element())).toEqual([])
    const bar = document.querySelector('[data-reader] .backdrop-blur-\\[14px\\]')
    if (!bar) throw new Error('No frosted bar on the page')
    expect(getComputedStyle(bar).backdropFilter).toBe('none')
    expect(getComputedStyle(bar).backgroundColor, 'no text shows through it').toBe('rgb(255, 255, 255)')
  })

  it('takes the shadows off every page, as a popup outside the reader casts one too', async () => {
    await showEink('light', 'default')
    await mountAt('/library', <div className="rounded-xl shadow-sm" data-testid="outside" />)
    expect(shownShadowColors(page.getByTestId('outside').element())).toEqual([])
  })

  it('tells the marks apart: a highlight, one with a note, the open one, an arrival and the words read aloud', async () => {
    await showEink('light', 'default')
    await mountAt('/read/essays/history/2', <p data-testid="text">Words to mark.</p>)
    const text = page.getByTestId('text').element()
    const mark = (name: string) => getComputedStyle(text, `::highlight(${name})`)
    const transparent = 'rgba(0, 0, 0, 0)'
    expect(mark('hl-green').textDecorationStyle).toBe('solid')
    expect(mark('hl-green').backgroundColor).toBe(transparent)
    expect(mark('hl-note').textDecorationStyle, 'a note’s dotted line').toBe('dotted')
    expect(mark('hl-note').textUnderlineOffset, 'below the highlight’s line').not.toBe(
      mark('hl-green').textUnderlineOffset,
    )
    expect(mark('hl-green-underline').textUnderlineOffset, 'an underline clear of the note’s line').toBe(
      mark('hl-green').textUnderlineOffset,
    )
    expect(mark('hl-green-underline').textDecorationColor).toBe('rgb(0, 0, 0)')
    expect(mark('hl-green-strikethrough').textDecorationLine).toBe('line-through')
    expect(mark('hl-green-strikethrough').textDecorationColor).toBe('rgb(0, 0, 0)')
    for (const inverted of ['hl-active', 'hl-flash']) {
      expect(mark(inverted).backgroundColor, inverted).toBe('rgb(0, 0, 0)')
      expect(mark(inverted).color, inverted).toBe('rgb(255, 255, 255)')
    }
    expect(mark('ra-sentence').textDecorationStyle).toBe('dashed')
    expect(mark('ra-sentence').backgroundColor).toBe(transparent)
    expect(mark('ra-word').textDecorationStyle).toBe('solid')
    expect(mark('ra-word').textDecorationThickness).toBe('3px')
    expect(mark('ra-word').backgroundColor).toBe(transparent)
  })

  it('draws no grey behind a button under the pointer, which would leave its black text unreadable', async () => {
    await showEink('light', 'default')
    await POPUPS['highlight popover']?.mount('default')
    const copy = page.getByTestId('highlight-popover-copy')
    await userEvent.hover(copy)
    await settled()
    expect(copy.element().matches(':hover')).toBe(true)
    expect(getComputedStyle(copy.element()).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    await expectNoAxeViolations(document.body)
  })

  it('shows an open gloss by a solid underline, not a grey fill', async () => {
    await showEink('light', 'default')
    await mountAt(
      '/read/essays/history/2',
      <button type="button" className="gloss" aria-expanded="true" data-testid="gloss">
        logos
      </button>,
    )
    const gloss = getComputedStyle(page.getByTestId('gloss').element())
    expect(gloss.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(gloss.textDecorationStyle).toBe('solid')
  })

  it('names each highlight colour in its popover, as the swatches are all white', async () => {
    await showEink('light', 'default')
    await POPUPS['highlight popover']?.mount('default')
    await settled()
    const yellow = page.getByText('Yellow', { exact: true })
    await expect.element(yellow).toBeVisible()
    await expect.element(page.getByText('Pink', { exact: true })).toBeVisible()
    const chosen = yellow.element().closest('label')
    if (!chosen) throw new Error('No label for yellow')
    expect(getComputedStyle(chosen).backgroundColor, 'the chosen colour inverted').toBe('rgb(0, 0, 0)')
    const other = page.getByText('Pink', { exact: true }).element().closest('label')
    if (!other) throw new Error('No label for pink')
    expect(getComputedStyle(other).backgroundColor).not.toBe('rgb(0, 0, 0)')
    await settled()
    await expectNoAxeViolations(document.body)
  })

  it('names each highlight style in its popover, as a fill and an underline look alike on the page', async () => {
    await showEink('light', 'default')
    await POPUPS['highlight popover']?.mount('default')
    await settled()
    const chosen = page.getByText('Underline', { exact: true })
    await expect.element(chosen).toBeVisible()
    await expect.element(page.getByText('Fill', { exact: true })).toBeVisible()
    const label = chosen.element().closest('label')
    if (!label) throw new Error('No label for Underline')
    expect(getComputedStyle(label).backgroundColor, 'the chosen style inverted').toBe('rgb(0, 0, 0)')
  })

  it('keeps rings, which show focus and what is chosen', async () => {
    await showEink('light', 'default')
    await mountAt(
      '/read/essays/history/2',
      <div data-reader>
        <span className="ring-2 ring-r-ink" data-testid="ringed" />
      </div>,
    )
    expect(shownShadowColors(page.getByTestId('ringed').element())).toEqual(['rgb(0, 0, 0)'])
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
