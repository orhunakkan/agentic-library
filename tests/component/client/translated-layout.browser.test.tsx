import '~/client/styles/app.css'
import { useCallback, useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { AccountMenu } from '~/client/components/AccountMenu'
import type { NavData } from '~/client/components/AppSidebar'
import { CommandPaletteProvider } from '~/client/components/CommandPalette'
import { ToastProvider } from '~/client/components/Toast'
import { TopBar } from '~/client/components/TopBar'
import { AskPanel } from '~/client/features/ask/AskPanel'
import { askPlaceOf } from '~/client/features/ask/ask-place'
import { useAsk } from '~/client/features/ask/use-ask'
import { SelectionToolbar } from '~/client/features/highlights/SelectionToolbar'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import { NO_OWN_FONT } from '~/client/features/reader/own-font'
import type { PageRoot } from '~/client/features/reader/Page'
import { BottomBar } from '~/client/features/reader/PageNav'
import { DEFAULT_PREFS } from '~/client/features/reader/prefs'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import type { AskSetup } from '~/server/ask/setup'
import { positionOf } from '~/shared/content/reader-view'
import { loadMessages } from '~/shared/i18n/catalogs'
import { chapterFixture } from '../../fixtures/books'
import { privateAudiobook } from '../../fixtures/private-books'
import type { TestLocale } from '../../support/client/i18n'
import { readerViewAt } from '../../support/client/reader-view'
import { mountAt } from '../../support/client/router'

/**
 * Folio's narrowest places hold their Spanish and German, which run longer than the English, and the English too: on a
 * 320 and a 390 pixel wide screen, nothing runs off the side, no button cuts off its text, and every target is at least
 * 24 pixels across.
 * This file loads the two catalogues itself, so other component tests stay in English and the pseudo-locale.
 */

await Promise.all([loadMessages('es'), loadMessages('de')])

/** The palette's indexes, the player's bookmarks and read-along clips, and Ask's setup come from server functions. */
const setup = vi.hoisted(() => ({ getAskSetup: vi.fn() }))
vi.mock('~/server/functions', () => ({
  getSearchIndex: vi.fn(() => new Promise(() => {})),
  getSpeechChapter: vi.fn(),
}))
vi.mock('~/server/account-functions', () => ({
  getMySearchIndex: vi.fn(() => new Promise(() => {})),
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
  getOverlayClips: vi.fn(async () => ({ state: 'ready', clips: [] })),
  getAskSetup: setup.getAskSetup,
  getSpeechVoices: vi.fn(),
}))
vi.mock('~/client/features/quizzes/quiz-results-client', () => ({
  listQuizResults: vi.fn(async () => ({ state: 'ready', chapters: [], guide: null })),
  saveQuizResult: vi.fn(),
  deleteQuizResults: vi.fn(),
  deleteStudyGuide: vi.fn(),
  markAnswer: vi.fn(),
}))

const VIEWER = { username: 'ada', role: 'member' as const }
const NAV = {
  stats: { books: 6, series: 2, audiobooks: 2 },
  collections: [],
  featured: [],
} as unknown as NavData
const HREF = '/read/essays/history/2'
const VIEW = readerViewAt(chapterFixture, HREF)
const CLAUDE: AskSetup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: true,
  keepAskHistory: false,
}

beforeEach(() => {
  setup.getAskSetup.mockResolvedValue(CLAUDE)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Nothing here fetches'))
})

/** The controls a reader presses: each needs room for its text and a target of 24 pixels. */
const CONTROLS =
  'button, a[href], select, input:not([type="hidden"]), [role="button"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="slider"]'

const named = (element: Element) => {
  const html = element as HTMLElement
  const name = html.getAttribute('aria-label') ?? html.textContent?.trim() ?? ''
  return `<${element.tagName.toLowerCase()}${html.dataset.testid ? ` ${html.dataset.testid}` : ''}> “${name.slice(0, 40)}”`
}

/** Whether `element` is drawn on the page and takes room: hidden, empty and screen-reader-only ones aren't. */
function shown(element: Element): boolean {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
  const box = element.getBoundingClientRect()
  return box.width > 1 && box.height > 1
}

/**
 * A link inside a sentence, which WCAG's target size exempts: it sits in a block of text with other words around it.
 */
function inSentence(control: HTMLElement): boolean {
  if (control.tagName !== 'A') return false
  const block = control.parentElement
  return block !== null && (block.textContent ?? '').trim().length > (control.textContent ?? '').trim().length
}

/**
 * Text cut off with an ellipsis on purpose: a book's title or place on a line of its own, as the player's dock shows
 * them, or any text in a control whose label still says it all.
 */
const ellipsised = (part: HTMLElement, control: HTMLElement) =>
  getComputedStyle(part).textOverflow === 'ellipsis' &&
  (control.hasAttribute('aria-label') || /-(title|subtitle)$/.test(part.dataset.testid ?? ''))

/** Whether a box that holds `element` and stays on the screen clips it, as a decorative glow is clipped by its card. */
function clipped(element: Element, width: number): boolean {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (getComputedStyle(box).overflowX === 'visible') continue
    const edges = box.getBoundingClientRect()
    return edges.left >= -1 && edges.right <= width + 1
  }
  return false
}

/** A slider's thumb, which its track takes presses for along its whole length, at least 24 pixels tall. */
function onTrack(control: HTMLElement): boolean {
  if (control.getAttribute('type') !== 'range' && control.getAttribute('role') !== 'slider') return false
  for (let box = control.parentElement, i = 0; box && i < 4; box = box.parentElement, i++)
    if (box.getBoundingClientRect().height >= 24) return true
  return false
}

/** What runs off the side, is cut off, or is too small to press, in the page as it stands. */
function layoutProblems(): string[] {
  const problems: string[] = []
  const width = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > width)
    problems.push(`the page scrolls sideways to ${document.documentElement.scrollWidth}`)
  for (const element of document.body.querySelectorAll('*')) {
    if (!shown(element) || element.closest('[data-test-harness]')) continue
    const box = element.getBoundingClientRect()
    if ((box.right > width + 1 || box.left < -1) && !clipped(element, width))
      problems.push(`${named(element)} runs off the side`)
  }
  for (const control of document.body.querySelectorAll<HTMLElement>(CONTROLS)) {
    if (!shown(control) || control.closest('[data-test-harness]')) continue
    const box = control.getBoundingClientRect()
    if ((box.width < 24 || box.height < 24) && !inSentence(control) && !onTrack(control))
      problems.push(`${named(control)} is ${Math.round(box.width)}×${Math.round(box.height)}`)
    for (const part of [control, ...control.querySelectorAll<HTMLElement>('*')])
      if (
        shown(part) &&
        part.textContent?.trim() &&
        part.scrollWidth > part.clientWidth + 1 &&
        !ellipsised(part, control)
      )
        problems.push(`${named(control)} cuts off its text`)
  }
  return [...new Set(problems)]
}

/** Starts an audiobook, so the player's dock shows. A test's own button, left out of the checks. */
function Start() {
  const player = usePlayer()
  const { player: audio } = privateAudiobook()
  return (
    <button data-test-harness type="button" onClick={() => player.play(audio.book, audio.episodes, '1')}>
      Start
    </button>
  )
}

function Ask() {
  const ask = useAsk(VIEW.book.slug, positionOf(VIEW), { signedIn: true, active: true })
  return (
    <ToastProvider>
      <aside aria-label="Ask">
        <AskPanel
          place={askPlaceOf(VIEW)}
          signedIn
          ask={ask}
          heading={<h2>Ask</h2>}
          onClose={vi.fn()}
          currentHref={VIEW.canonicalPath}
          quote="A passage."
          onClearQuote={vi.fn()}
        />
      </aside>
    </ToastProvider>
  )
}

function Selection() {
  const area = useRef<HTMLDivElement>(null)
  const rootOf = useCallback((node: Node): PageRoot | null => {
    const el = area.current
    return el?.contains(node) ? { el, path: HREF } : null
  }, [])
  return (
    <>
      <div ref={area} data-test-harness>
        <p>Whoso would be a man, must be a nonconformist.</p>
      </div>
      <SelectionToolbar
        area={area}
        rootOf={rootOf}
        highlighting
        onAsk={vi.fn()}
        onExplain={vi.fn()}
        explainDisabled={false}
        onHighlight={vi.fn()}
        onReadAloud={vi.fn()}
        listensAt={() => true}
        onListen={vi.fn()}
        lang="en"
        onLookUp={vi.fn()}
      />
    </>
  )
}

/** Each narrow place, put on the page in `locale` as the app shows it. */
const PLACES: [string, (locale: TestLocale) => Promise<void>][] = [
  [
    'the top bar',
    async (locale) => {
      await mountAt(
        '/library',
        <CommandPaletteProvider>
          <TopBar nav={NAV} viewer={VIEWER} alwaysShown />
        </CommandPaletteProvider>,
        { viewer: VIEWER, locale },
      )
      await expect.element(page.getByTestId('brand-link')).toBeVisible()
    },
  ],
  [
    'the account menu',
    async (locale) => {
      await mountAt(
        '/library',
        <header className="flex h-[var(--site-nav-h)] items-center justify-end px-4">
          <AccountMenu viewer={VIEWER} placement="down" />
        </header>,
        { viewer: VIEWER, locale },
      )
      await userEvent.click(page.getByTestId('account-menu'))
      await expect.element(page.getByTestId('account-sign-out')).toBeVisible()
    },
  ],
  [
    'the reader’s page bar',
    async (locale) => {
      await mountAt(
        HREF,
        <div data-reader className="min-h-dvh bg-r-page text-r-ink">
          <BottomBar
            view={VIEW}
            progression={VIEW.book.direction}
            goTo={vi.fn()}
            onShare={vi.fn()}
            progressMode="page"
            wordsPerMinute={null}
            onProgressMode={vi.fn()}
          />
        </div>,
        { locale },
      )
      await expect.element(page.getByRole('navigation').first()).toBeVisible()
    },
  ],
  [
    'the reading settings',
    async (locale) => {
      await mountAt(
        HREF,
        <div data-reader>
          <SettingsPopover
            tone="default"
            prefs={DEFAULT_PREFS}
            update={vi.fn()}
            showPanel
            syncs
            offersRecap
            ownFont={NO_OWN_FONT}
            open
            onOpenChange={vi.fn()}
            trigger={
              <button type="button" data-test-harness>
                Settings
              </button>
            }
          />
        </div>,
        { locale },
      )
      await expect.element(page.getByTestId('reader-settings-popover')).toBeVisible()
    },
  ],
  [
    'the selection toolbar',
    async (locale) => {
      await mountAt(HREF, <Selection />, { locale })
      const text = document.querySelector('p')?.firstChild
      if (!(text instanceof Text)) throw new Error('No text to select')
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, text.length)
      document.getSelection()?.removeAllRanges()
      document.getSelection()?.addRange(range)
      await expect.element(page.getByTestId('selection-toolbar')).toBeVisible()
    },
  ],
  [
    'the player’s dock',
    async (locale) => {
      await mountAt(
        '/account/books/x',
        <ToastProvider>
          <PlayerProvider>
            <Start />
            <PlayerDock />
          </PlayerProvider>
        </ToastProvider>,
        { locale },
      )
      await userEvent.click(page.getByRole('button', { name: 'Start' }))
      await expect.element(page.getByTestId('player-dock')).toBeVisible()
    },
  ],
  [
    'the player’s open sheet',
    async (locale) => {
      await mountAt(
        '/account/books/x',
        <ToastProvider>
          <PlayerProvider>
            <Start />
            <PlayerDock />
          </PlayerProvider>
        </ToastProvider>,
        { locale },
      )
      await userEvent.click(page.getByRole('button', { name: 'Start' }))
      await userEvent.click(page.getByTestId('player-open'))
      await expect.element(page.getByRole('dialog')).toBeVisible()
    },
  ],
  [
    'the Ask panel',
    async (locale) => {
      await mountAt(VIEW.canonicalPath, <Ask />, { viewer: VIEWER, locale })
      await expect.element(page.getByTestId('ask-model')).toBeVisible()
    },
  ],
]

describe.each(['de', 'es', 'en'] as const)('in %s', (locale) => {
  describe.each([320, 390])('at %i pixels wide', (width) => {
    it.each(PLACES)('%s fits', async (_place, open) => {
      await page.viewport(width, 720)
      await open(locale)
      expect(layoutProblems()).toEqual([])
    })
  })
})
