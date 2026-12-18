import { useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import { RECAP_QUESTION } from '~/client/features/ask/suggestions'
import { MARKS_CACHE, saveMarks } from '~/client/features/offline/marks-store'
import { PENDING_KEY, pendingChanges } from '~/client/features/offline/pending-changes'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import { forgetNarration } from '~/client/features/player/narration'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { writeEpisode } from '~/client/features/player/position-store'
import type * as BrowserReadAloud from '~/client/features/read-aloud/browser-read-aloud'
import { resetVisits } from '~/client/features/reader/continue-reading'
import type * as OwnFontModule from '~/client/features/reader/own-font'
import type { OwnFontStore } from '~/client/features/reader/own-font'
import { DEFAULT_PREFS, FONT_FAMILIES, PREFS_AT_KEY, PREFS_KEY, type ReaderPrefs } from '~/client/features/reader/prefs'
import { Reader } from '~/client/features/reader/Reader'
import { AUTO_SCROLL_KEY } from '~/client/features/reader/reading-aids'
import { SPEED_KEY } from '~/client/features/reader/reading-speed'
import { SPEED_READING_KEY } from '~/client/features/reader/speed-reading'
import appCss from '~/client/styles/app.css?inline'
import type { ReaderPage } from '~/server/books/book'
import type { PlayerEpisode } from '~/shared/content/book-page'
import { type BookSearchHit, searchBook } from '~/shared/content/book-search'
import { readerParams } from '~/shared/content/position'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import { buildReaderView, type ReaderView } from '~/shared/content/reader-view'
import type { BookContent, BookMeta, ChapterBook, PagedBook } from '~/shared/content/schema'
import type { HighlightView } from '~/shared/highlights/group'
import type { NoteLinkView } from '~/shared/notes/contract'
import { offlineBookUrl } from '~/shared/offline/book'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { catalogueCopy } from '../../../../fixtures/offline-books'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { fontFile, testOwnFont } from '../../../../support/client/own-font'
import { selectPhrase } from '../../../../support/client/page-text'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { deviceVoice, ESSAYS, type FakeSpeech, fakeSpeech } from '../../../../support/client/read-aloud'
import { mountAt, type TestRouteContext } from '../../../../support/client/router'

/**
 * The Reader's hooks load highlights, bookmarks, voices and the reading place from server functions, which import
 * TanStack Start. A signed-out reader calls none of them but `getReaderPage`, which the scroll layout uses to load
 * the pages around the one it opened on, and which each test answers from the book it mounts.
 */
const getReaderPage = vi.hoisted(() =>
  vi.fn<(options: { data: { book: string; part: string; n?: string } }) => Promise<ReaderPage>>(),
)
/** The Contents tab's search asks the server for the text's matches, answered from the book each test mounts. */
const searchInBook = vi.hoisted(() =>
  vi.fn<(options: { data: { book: string; q: string } }) => Promise<BookSearchHit[]>>(),
)
vi.mock('~/server/functions', () => ({ getReaderPage, searchInBook, getSpeechChapter: vi.fn() }))
/** What a signed-in reader loads; only the Look up tests sign in, and answer the setup the lookup card reads. */
const account = vi.hoisted(() => ({
  getAskSetup: vi.fn(),
  getAudioBookmarks: vi.fn(),
  getBookBookmarks: vi.fn(),
  getBookHighlights: vi.fn(),
  getBookNoteLinks: vi.fn(),
  getNewNote: vi.fn(),
  getNotesList: vi.fn(),
  getNoteEditor: vi.fn(),
  getOverlayClips: vi.fn(),
  getReadingPlace: vi.fn(),
  getSpeechVoices: vi.fn(),
}))
vi.mock('~/server/account-functions', () => account)
/**
 * Read aloud speaks through the browser's voices, which a test can't hear. A test that reads aloud sets `speech` to
 * speakers that record what they're asked to say; every other test gets the browser's own.
 */
const speech = vi.hoisted(() => ({ current: null as FakeSpeech | null }))
vi.mock('~/client/features/read-aloud/browser-read-aloud', async (importOriginal) => {
  const real = await importOriginal<typeof BrowserReadAloud>()
  return {
    browserReadAloud: (element: HTMLAudioElement | null) => {
      const browser = real.browserReadAloud(element)
      return (...args: Parameters<typeof browser>) => speech.current?.parts ?? browser(...args)
    },
  }
})

/** The reader's own font, which each test gives a cache of its own (testOwnFont). */
const own = vi.hoisted(() => ({
  store: (): OwnFontStore => {
    throw new Error('No font store yet')
  },
}))
vi.mock('~/client/features/reader/own-font', async (importOriginal) => ({
  ...(await importOriginal<typeof OwnFontModule>()),
  ownFont: () => own.store(),
}))
let fontOnDevice: ReturnType<typeof testOwnFont>
beforeEach(() => {
  fontOnDevice = testOwnFont()
  own.store = () => fontOnDevice.store()
})

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }
const SIZES = [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const

/** Opening the docked Ask panel is saved with the reader's settings, so each test starts from the defaults. */
beforeEach(() => {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  localStorage.removeItem(SPEED_KEY)
})

/** Thirty paragraphs a page, so a page is taller than the window and the scroll layout has somewhere to scroll. */
const paragraphs = (label: string, count = 30) =>
  Array.from({ length: count }, (_, i) => `<p>${label}, paragraph ${i + 1}.</p>`).join('')

const PICTURE =
  '<figure><a href="/images/essays/concord.svg"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2230%22/%3E" alt="A map of Concord"></a><figcaption>Concord in 1840</figcaption></figure>'

/** A survey 2000 by 1500 pixels, large enough to fit the window and to zoom to its actual size. */
const survey = (caption: string) =>
  `<figure><a href="/images/essays/walden.svg"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222000%22 height=%221500%22 viewBox=%220 0 2000 1500%22%3E%3Crect width=%222000%22 height=%221500%22 fill=%22%23cde%22/%3E%3Ccircle cx=%221000%22 cy=%22750%22 r=%22600%22 fill=%22%2357a%22/%3E%3C/svg%3E" alt="A survey of Walden Pond"></a><figcaption>${caption}</figcaption></figure>`

/** The essays again, with pages long enough to scroll through and a picture on the last one. */
const longEssays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [paragraphs('History page 1'), paragraphs('History page 2'), paragraphs('History page 3')],
    },
    {
      id: 'ch_2',
      slug: 'self-reliance',
      title: 'Self-Reliance',
      pages: [`${paragraphs('Self-Reliance page 1')}${PICTURE}`],
    },
  ],
}

/** The essays with the survey, under `caption`, on Self-Reliance's page. */
const surveyEssays = (caption = 'Walden in 1846'): ChapterBook => ({
  ...longEssays,
  chapters: longEssays.chapters.map((chapter) =>
    chapter.slug === 'self-reliance'
      ? { ...chapter, pages: [`<p>Self-Reliance page 1.</p>${survey(caption)}`] }
      : chapter,
  ),
})

/** A caption of eight lines or so in the viewer, which takes more room than the 4.5rem kept for one or two. */
const LONG_CAPTION = `Walden in 1846, ${Array.from({ length: 12 }, (_, i) => `with the cove and the ridge marked ${i + 1}`).join(', ')}.`

const text = (t: string) => ({ type: 'text' as const, text: t })

/** A printed book whose first page has every kind of block and inline the paged layout draws. */
const confessions: PagedBook = {
  kind: 'paged',
  slug: 'confessions',
  startPage: 7,
  endPage: 8,
  chapters: [{ id: 'ch_1', title: 'Introduction', startPage: 7, endPage: 8, children: [] }],
  pages: [
    {
      pageNumber: 7,
      blocks: [
        { id: 'b1', type: 'heading', alignment: 'center', depth: 2, content: [text('On Seeking')] },
        { id: 'b2', type: 'heading', alignment: 'justify', depth: 3, content: [text('The First Doubt')] },
        {
          id: 'b3',
          type: 'paragraph',
          alignment: 'justify',
          content: [
            text('The seeker turned to '),
            { type: 'text', text: 'kalam', gloss: 'Scholastic theology', italic: true },
            text(' and to '),
            { type: 'text', text: 'falsafa', gloss: 'Philosophy', bold: true },
            text(', and found neither enough.'),
            { type: 'footnoteRef', refId: 'fn1', text: '1' },
          ],
        },
        { id: 'b4', type: 'paragraph', alignment: 'center', content: [{ type: 'arabic', text: 'بسم الله' }] },
      ],
      footnotes: [{ id: 'fn1', content: [text('Kalam is the study of belief through reason.')] }],
    },
    {
      pageNumber: 8,
      blocks: [{ id: 'b5', type: 'paragraph', alignment: 'justify', content: [text('Page eight.')] }],
      footnotes: [],
    },
  ],
}

/** What the text tests change in the catalogue's details of a book: its title and author, accented as data. */
const metaPatch: { current: Partial<BookMeta> } = { current: {} }

/** The page at `href`, with the book in `language` when one is given, as an Arabic or Hebrew book would be. */
function viewAt(content: BookContent, href: string, language?: string): ReaderView | null {
  const params = readerParams(href)
  if (!params) return null
  const meta = { ...metaFor(content.slug), ...metaPatch.current, ...(language ? { language } : {}) }
  return buildReaderView({ meta, catalog: fixtureCatalog }, content, params.part, params.n)
}

/** The reader route in small: the page at the router's address, so turning a page shows the next one. */
function RoutedReader({
  content,
  offline,
  signedIn,
  offlineAccount = null,
  audio = null,
  loadMs = 0,
  language,
}: {
  content: BookContent
  offline: boolean
  signedIn: boolean
  offlineAccount?: string | null
  audio?: AudiobookPlayer | null
  /** How long a new address takes to show, as the app's route waits for the server's page; none by default. */
  loadMs?: number
  language?: string
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [shown, setShown] = useState(pathname)
  useEffect(() => {
    if (!loadMs) return setShown(pathname)
    const timer = setTimeout(() => setShown(pathname), loadMs)
    return () => clearTimeout(timer)
  }, [pathname, loadMs])
  const view = viewAt(content, loadMs ? shown : pathname, language)
  if (!view) return <p>No such page</p>
  return <Reader view={view} signedIn={signedIn} offline={offline} offlineAccount={offlineAccount} audio={audio} />
}

/** Answers the scroll layout's page loads and the text search from `content`, as the server would. */
function serve(content: BookContent, language?: string) {
  searchInBook.mockImplementation(async ({ data }) => searchBook(content, data.q))
  getReaderPage.mockImplementation(async ({ data }) => {
    const view = viewAt(content, `/read/${data.book}/${data.part}${data.n ? `/${data.n}` : ''}`, language)
    if (!view) throw new Error('Not found')
    return { view, cover: metaFor(content.slug).cover, audio: null, offlineVersion: '' } satisfies ReaderPage
  })
}

/** Saves the reader's settings as the reader would have left them, before the Reader reads them on mount. */
function savePrefs(patch: Partial<ReaderPrefs>) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, ...patch }))
}

async function mountReader({
  at = '/read/essays/history',
  content = chapterFixture,
  offline = false,
  signedIn = false,
  offlineAccount = null,
  audio = null,
  loadMs = 0,
  language,
  locale,
}: {
  at?: string
  content?: BookContent
  offline?: boolean
  signedIn?: boolean
  offlineAccount?: string | null
  audio?: AudiobookPlayer | null
  loadMs?: number
  /** The book's language, for a right-to-left book; the fixture's own when left out. */
  language?: string
  /** The page's locale, English unless a test asks for the pseudo-locale. */
  locale?: TestLocale
} = {}) {
  serve(content, language)
  const router = await mountAt(
    at,
    /** The site's motion, as the root route gives every page. */
    <SiteMotion>
      {withPlayer(
        <RoutedReader
          content={content}
          offline={offline}
          signedIn={signedIn}
          offlineAccount={offlineAccount}
          audio={audio}
          loadMs={loadMs}
          language={language}
        />,
        false,
      )}
    </SiteMotion>,
    { locale },
  )
  await expect.element(page.getByTestId('reader-page-nav')).toBeInTheDocument()
  return router
}

/**
 * The bar across the top that a phone shows, and the floating buttons a desktop shows, are both on the page; CSS hides
 * one of them at each width. Browser tests don't load Tailwind, so these tests press the button a reader at that
 * width would see, and check what the Reader does with it at that width.
 *
 * The phone bar's Contents button is found by its test id because the desktop's Show contents button, which CSS
 * hides until the panel is collapsed, has the same name.
 */
const phoneContentsButton = page.getByTestId('reader-contents')
const phoneAskButton = page.getByRole('button', { name: 'Ask this book', exact: true })
const desktopAskButton = page.getByRole('button', { name: 'Ask', exact: true })
const contentsDrawer = page.getByRole('dialog', { name: 'Contents' })
const askSheet = page.getByRole('dialog', { name: 'Ask this book' })
const askPanel = page.getByRole('complementary', { name: 'Ask this book' })
const askState = () => document.documentElement.getAttribute('data-reader-ask')

const bottomBar = page.getByRole('navigation', { name: 'Page navigation' })
const nextLink = bottomBar.getByRole('link', { name: 'Next page' })
const previousLink = bottomBar.getByRole('link', { name: 'Previous page' })
const pageLabel = page.getByTestId('reader-page-label')
const settingsDialog = page.getByRole('dialog', { name: 'Reading settings' })

/**
 * The phone bar's Settings button comes first on the page and the desktop's floating one last; both have the same
 * name, and CSS, which these tests don't load, shows only one at each width.
 */
const settingsButton = (size: 'phone' | 'desktop') => {
  const buttons = page.getByRole('button', { name: 'Settings', exact: true })
  return size === 'phone' ? buttons.first() : buttons.last()
}

async function chooseLayout(size: 'phone' | 'desktop', layout: 'Pages' | 'Scroll') {
  await settingsButton(size).click()
  const radio = settingsDialog.getByRole('radiogroup', { name: 'Reading mode' }).getByRole('radio', { name: layout })
  await radio.click()
  await expect.element(radio).toBeChecked()
  await userEvent.keyboard('{Escape}')
  await expect.element(settingsDialog).not.toBeInTheDocument()
}

/**
 * The app's CSS keeps the reader's bars on screen as the page scrolls, shows only the bar for the window's width, and
 * fits the settings to the window, and these tests don't load it. Without these stand-ins for those rules, a bar
 * scrolls away with the page, the other width's bar covers it, and the settings run past the bottom of a phone's
 * window, so pressing Settings scrolls the window, which moves the reader's place in the scroll layout.
 */
function keepBarsOnScreen() {
  const style = document.createElement('style')
  style.textContent = `
    .sticky { position: sticky; top: 0; }
    @media (width < 900px) { .max-\\[899px\\]\\:hidden { display: none; } }
    @media (width >= 900px) { .min-\\[900px\\]\\:hidden { display: none; } }
    [data-testid="reader-settings-popover"] { max-height: var(--available-height); overflow-y: auto; }
  `
  document.head.append(style)
  onTestFinished(() => style.remove())
}

/** The words of a page are plain paragraphs, with no role or name of their own, so they're found by their text. */
const words = (t: string) => page.getByText(t, { exact: true })

/** The third paragraph of the long first page, which the highlight tests highlight. */
const passage = 'History page 1, paragraph 3.'

describe('Reader at phone width', () => {
  it('opens Contents as a drawer over the page', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await expect.element(phoneContentsButton).toHaveRole('button')
    await expect.element(phoneContentsButton).toHaveAccessibleName('Contents')
    await expect.element(contentsDrawer).not.toBeInTheDocument()
    await phoneContentsButton.click()
    await expect.element(contentsDrawer).toBeVisible()
    await expect.element(phoneContentsButton).toHaveAttribute('aria-expanded', 'true')
  })

  it('has no accessibility problems with the Contents drawer open', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await phoneContentsButton.click()
    await expect.element(contentsDrawer).toBeVisible()
    await expectNoAxeViolations()
  })

  it('opens Ask this book as a sheet, and leaves the docked panel closed', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await phoneAskButton.click()
    await expect.element(askSheet).toBeVisible()
    await expect.element(askSheet.getByRole('heading', { name: 'Ask this book' })).toBeVisible()
    expect(askState()).toBe('closed')
  })

  it('turns to the next page when the reader swipes left, and back when they swipe right', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await expect.element(words('h1')).toBeVisible()
    swipe(-120)
    await expect.element(words('h2')).toBeVisible()
    swipe(120)
    await expect.element(words('h1')).toBeVisible()
  })

  it('leaves the page where it is for a short or mostly upright swipe', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const router = await mountReader()
    await expect.element(words('h1')).toBeVisible()
    swipe(-30)
    swipe(-80, 200)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })
})

/** A finger drawn `dx` pixels across the page, and `dy` down it, in one quick stroke. */
function swipe(dx: number, dy = 0) {
  const article = document.querySelector('[data-testid="reader-page"]')
  if (!article) throw new Error('No page on screen')
  const touch = (x: number, y: number) => new Touch({ identifier: 1, target: article, clientX: x, clientY: y })
  article.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(200, 300)] }))
  article.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [touch(200 + dx, 300 + dy)] }))
}

/**
 * A finger put down on the screen at (`x`, `y`) and lifted at once, on whatever is there. Answers whether the browser
 * would go on to send a click, as it does unless the page took the tap.
 */
function tap(x: number, y: number): boolean {
  const target = document.elementFromPoint(x, y)
  if (!target) throw new Error(`Nothing on screen at ${x}, ${y}`)
  const touch = new Touch({ identifier: 2, target, clientX: x, clientY: y })
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch] }))
  return target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [touch] }))
}

describe('Reader of a right-to-left book', () => {
  it('sets dir="rtl" beside lang="ar" on an Arabic book’s page, in the pages layout', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ language: 'ar' })
    const article = page.getByTestId('reader-page')
    await expect.element(article).toHaveAttribute('dir', 'rtl')
    await expect.element(article).toHaveAttribute('lang', 'ar')
  })

  it('sets dir="rtl" on an Arabic book’s scroll column', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    await mountReader({ language: 'ar' })
    const column = document.getElementById('reader-content')
    expect(column?.getAttribute('dir')).toBe('rtl')
    expect(column?.getAttribute('lang')).toBe('ar')
  })

  it('lets each chapter title in Contents take its own direction, and keeps the panel left to right', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ language: 'ar' })
    const links = [...document.querySelectorAll('[data-testid="contents-chapter"]')]
    expect(links.length).toBe(chapterFixture.chapters.length)
    for (const link of links) {
      expect(link.querySelector('[dir="auto"]')?.textContent).toBeTruthy()
      expect(link.closest('[dir="rtl"]')).toBeNull()
    }
  })

  it('turns forward on ArrowLeft and back on ArrowRight', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const router = await mountReader({ language: 'ar' })
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(words('h2')).toBeVisible()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(words('h3')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('h2')).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('turns to the next page on a swipe to the right, and back on one to the left', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ language: 'ar' })
    await expect.element(words('h1')).toBeVisible()
    swipe(120)
    await expect.element(words('h2')).toBeVisible()
    swipe(-120)
    await expect.element(words('h1')).toBeVisible()
  })

  /** Browser tests don't load Tailwind, so these check what places the controls, not where they land. */
  it('puts next on the left and previous on the right, each pointing outward', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ language: 'ar', at: '/read/essays/history/2' })
    const icon = (testId: string, name: string) =>
      document.querySelector(`[data-testid="${testId}"] svg.lucide-chevron-${name}`)
    expect(icon('reader-next-page', 'left')).not.toBeNull()
    expect(icon('reader-next-arrow', 'left')).not.toBeNull()
    expect(icon('reader-previous-page', 'right')).not.toBeNull()
    expect(icon('reader-previous-arrow', 'right')).not.toBeNull()
  })

  it('lays the page links, the page dots and the progress bar out right to left, and keeps the label left to right', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ language: 'ar' })
    await expect.element(page.getByTestId('reader-page-row')).toHaveAttribute('dir', 'rtl')
    await expect.element(page.getByRole('list', { name: 'Pages in this chapter' })).toHaveAttribute('dir', 'rtl')
    await expect.element(page.getByTestId('reader-progress')).toHaveAttribute('dir', 'rtl')
    expect(pageLabel.element().closest('[dir]')?.getAttribute('dir')).toBe('ltr')
  })

  it('points the scroll layout’s next-chapter card the way the pages go', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    await mountReader({ language: 'ar', at: '/read/essays/history/3' })
    const card = page.getByTestId('reader-end-link')
    await expect.element(card).toBeInTheDocument()
    expect(card.element().querySelector('svg.lucide-chevron-left')).not.toBeNull()
    expect(card.element().querySelector('svg.lucide-chevron-right')).toBeNull()
  })

  it('points the next-chapter card right in a left-to-right book', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    await mountReader({ at: '/read/essays/history/3' })
    const card = page.getByTestId('reader-end-link')
    await expect.element(card).toBeInTheDocument()
    expect(card.element().querySelector('svg.lucide-chevron-right')).not.toBeNull()
  })

  it('keeps the page links and dots left to right in a left-to-right book', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await expect.element(page.getByTestId('reader-page-row')).toHaveAttribute('dir', 'ltr')
    expect(document.querySelector('[data-testid="reader-next-arrow"] svg.lucide-chevron-right')).not.toBeNull()
  })

  it('sets dir="ltr" on an English book’s page', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await expect.element(page.getByTestId('reader-page')).toHaveAttribute('dir', 'ltr')
  })
})

describe('Reader’s search in the Contents tab', () => {
  it('searches the book from the drawer at phone width, and a match opens its page and closes the drawer', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const router = await mountReader()
    await phoneContentsButton.click()
    const search = contentsDrawer.getByRole('searchbox', { name: 'Search in book' })
    await userEvent.fill(search, 's1')
    const hit = contentsDrawer.getByTestId('reader-search-hit')
    await expect.element(hit.getByText('Self-Reliance · page 1')).toBeVisible()
    expect(searchInBook).toHaveBeenCalledWith({ data: { book: 'essays', q: 's1' } })
    /**
     * Without the app's CSS, which raises the drawer over the layer Base UI lays across the page behind it, that layer
     * takes the pointer, so the match is opened from the keyboard.
     */
    hit.element().focus()
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/self-reliance'))
    await expect.element(contentsDrawer).not.toBeInTheDocument()
  })

  it('searches the book from the docked contents panel at desktop width', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await userEvent.fill(panel.getByRole('searchbox', { name: 'Search in book' }), 's1')
    await expect.element(panel.getByTestId('reader-search-count')).toHaveTextContent('In the text · 1 match')
    await expect.element(panel.getByTestId('reader-search-hit')).toHaveAttribute('href', '/read/essays/self-reliance')
  })
})

describe('Reader at desktop width', () => {
  it('docks Ask this book beside the page instead of opening a sheet', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    expect(askState()).toBe('closed')
    await desktopAskButton.click()
    await expect.element(desktopAskButton).toHaveAttribute('aria-expanded', 'true')
    await vi.waitFor(() => expect(askState()).toBe('open'))
    await expect.element(askPanel).toBeInTheDocument()
    await expect.element(askSheet).not.toBeInTheDocument()
  })

  it('closes the docked panel when Ask is pressed again', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await desktopAskButton.click()
    await vi.waitFor(() => expect(askState()).toBe('open'))
    await desktopAskButton.click()
    await expect.element(desktopAskButton).toHaveAttribute('aria-expanded', 'false')
    expect(askState()).toBe('closed')
  })

  it('turns pages with the arrows either side of the page', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await expect.element(page.getByRole('button', { name: 'Start of book' })).toBeDisabled()
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect.element(words('h2')).toBeVisible()
    await page.getByRole('button', { name: 'Previous page' }).click()
    await expect.element(words('h1')).toBeVisible()
  })
})

describe('Reader when the window crosses 900px', () => {
  it('closes the Contents drawer when a phone-width window widens to desktop, where the contents are docked', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await phoneContentsButton.click()
    await expect.element(contentsDrawer).toBeVisible()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await expect.element(contentsDrawer).not.toBeInTheDocument()
    await expect.element(page.getByRole('complementary', { name: 'Book contents panel' })).toBeInTheDocument()
  })

  it('closes the Ask sheet when a phone-width window widens to desktop', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await phoneAskButton.click()
    await expect.element(askSheet).toBeVisible()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await expect.element(askSheet).not.toBeInTheDocument()
  })
})

/** What the progress line shows, as saved in this device's reader settings. */
const savedProgress = (): unknown => {
  const saved: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')
  return saved && typeof saved === 'object' && 'progress' in saved ? saved.progress : undefined
}

describe.each(SIZES)('Reader’s progress line at %s width', (size, { width, height }) => {
  beforeEach(async () => {
    await page.viewport(width, height)
  })

  const progressMode = page.getByTestId('reader-progress-mode')

  it('cycles the page, the percentage and the time left when tapped, keeping the choice on this device', async () => {
    await mountReader({ content: longEssays })
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · Page 1 of 3')
    await expect
      .element(progressMode)
      .toHaveAccessibleDescription('Changes what progress shows: the page, the percentage or the time left')

    await progressMode.click()
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · 25%')
    expect(savedProgress()).toBe('percent')

    await progressMode.click()
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · 2 min left in chapter')
    expect(savedProgress()).toBe('time')
    await expect
      .element(progressMode)
      .toHaveTextContent(
        size === 'desktop'
          ? 'History. Chapter 1 · 2 min left in chapter · 3 min left in book'
          : 'History. Chapter 1 · 2 min left in chapter',
      )

    await progressMode.click()
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · Page 1 of 3')
    expect(savedProgress()).toBe('page')
  })

  it('opens on the time left when this device chose it, giving the progress line its words as its name', async () => {
    savePrefs({ progress: 'time' })
    await mountReader({ content: longEssays, at: '/read/essays/history/3' })
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · under a minute left in chapter')
    await expect
      .element(page.getByRole('button', { name: 'History. Chapter 1 · under a minute left in chapter', exact: false }))
      .toBeInTheDocument()
    await expectNoAxeViolations()
  })
})

describe.each(SIZES)('Reader in the pages layout at %s width', (size, { width, height }) => {
  beforeEach(async () => {
    await page.viewport(width, height)
  })

  it('shows the chapter’s title and its first page', async () => {
    await mountReader()
    await expect.element(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible()
    await expect.element(words('h1')).toBeVisible()
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · Page 1 of 3')
    await expect
      .element(page.getByRole('progressbar', { name: 'Progress in book' }))
      .toHaveAttribute('aria-valuenow', '1')
  })

  it('has no accessibility problems on a page', async () => {
    await mountReader()
    await expect.element(words('h1')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with the settings open', async () => {
    await mountReader()
    await settingsButton(size).click()
    await expect.element(settingsDialog).toBeVisible()
    await expectNoAxeViolations()
  })

  it('turns to the next and the previous page with the buttons below the page', async () => {
    const router = await mountReader()
    await nextLink.click()
    await expect.element(words('h2')).toBeVisible()
    await expect.element(words('h1')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · Page 2 of 3')
    await previousLink.click()
    await expect.element(words('h1')).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('turns pages with the right and left arrow keys', async () => {
    const router = await mountReader()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('h2')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('h3')).toBeVisible()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(words('h2')).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('leaves the page where it is for an arrow key with a modifier, or while the settings are open', async () => {
    const router = await mountReader()
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    await settingsButton(size).click()
    await expect.element(settingsDialog).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('jumps to a page from the dots below the page', async () => {
    await mountReader()
    const dot = page.getByRole('link', { name: 'Page 3', exact: true })
    /** A dot is drawn by CSS, which these tests don't load, so it has no size to click and is clicked in script. */
    ;(dot.element() as HTMLAnchorElement).click()
    await expect.element(words('h3')).toBeVisible()
    await expect.element(dot).toHaveAttribute('aria-current', 'page')
  })

  it('names the next chapter on a chapter’s last page, and turns to it', async () => {
    await mountReader({ at: '/read/essays/history/3' })
    const toChapter = bottomBar.getByRole('link', { name: 'Self-Reliance' })
    await expect.element(toChapter).toBeVisible()
    await toChapter.click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Self-Reliance' })).toBeVisible()
    await expect.element(words('s1')).toBeVisible()
    await expect.element(bottomBar.getByRole('link', { name: 'History' })).toBeVisible()
  })

  it('ends at the last page, where there’s no page to turn to', async () => {
    const router = await mountReader({ at: '/read/essays/self-reliance' })
    /** With nowhere to go, the bar's last place is plain text marked disabled, not a link, so it has no role. */
    const lastPlace = bottomBar.getByTestId('reader-next-page')
    await expect.element(lastPlace).toHaveTextContent('End of book')
    await expect.element(lastPlace).toHaveAttribute('aria-disabled', 'true')
    await expect.element(bottomBar.getByRole('link', { name: /next/i })).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'End of book' })).toBeDisabled()
    await userEvent.keyboard('{ArrowRight}')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/self-reliance')
  })

  it('switches to the scroll layout on the page the reader is on', async () => {
    const router = await mountReader({ at: '/read/essays/history/2' })
    await chooseLayout(size, 'Scroll')
    await expect.element(page.getByRole('article', { name: 'Page 2 of 3' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Show earlier pages' })).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })
})

/**
 * The app's CSS fixes the page bar to the window's bottom, and these tests don't load it. This stand-in puts it there,
 * so a screen of the page ends where the bar starts, as it does for a reader.
 */
function fixPageBar() {
  const style = document.createElement('style')
  style.textContent = 'nav[aria-label="Page navigation"] { position: fixed; bottom: 0; left: 0; right: 0; }'
  document.head.append(style)
  onTestFinished(() => style.remove())
}

/** The page's top and bottom, and the bottom of the window above the page bar, in viewport pixels. */
function pageBand() {
  const article = document.getElementById('reader-content')?.getBoundingClientRect()
  const bar = document.querySelector('nav[aria-label="Page navigation"]')?.getBoundingClientRect()
  if (!article || !bar) throw new Error('No page on screen')
  return { top: article.top, bottom: article.bottom, viewBottom: Math.min(window.innerHeight, bar.top) }
}

/** How many frames in a row the window has to stay put to count as at rest. */
const STILL_FRAMES = 10

/**
 * Waits for a smooth scroll to come to rest, and answers where the window stopped. It counts frames, not time: on a busy
 * machine a scroll can start late, and two equal readings a moment apart may both come before it does.
 */
async function settledScroll(): Promise<number> {
  let last = window.scrollY
  for (let still = 0; still < STILL_FRAMES; ) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    still = window.scrollY === last ? still + 1 : 0
    last = window.scrollY
  }
  return last
}

/** A chapter of pages several windows tall at either width, as a page of a real book is on a phone. */
const tallEssays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [paragraphs('History page 1', 90), paragraphs('History page 2', 90)],
    },
  ],
}

describe.each(SIZES)('Reader’s screen keys in the pages layout at %s width', (size, { width, height }) => {
  beforeEach(async () => {
    await page.viewport(width, height)
    keepBarsOnScreen()
    fixPageBar()
    window.scrollTo({ top: 0 })
  })

  it('moves down one screen on PageDown, less a tenth kept in view, and leaves the address alone', async () => {
    const router = await mountReader({ content: tallEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    const screen = pageBand().viewBottom * 0.9
    await userEvent.keyboard('{PageDown}')
    expect(await settledScroll()).toBeCloseTo(screen, 0)
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('moves down a whole window, less a tenth, in fullscreen, where the page bar is hidden', async () => {
    /** The Reader goes fullscreen from this tab's flag, and the app's CSS then hides the menus and the page bar. */
    sessionStorage.setItem('reader-fullscreen', 'on')
    const style = document.createElement('style')
    style.textContent = 'html[data-reader-fullscreen="on"] [data-chrome] { display: none; }'
    onTestFinished(() => {
      style.remove()
      sessionStorage.removeItem('reader-fullscreen')
    })
    await mountReader({ content: tallEssays })
    document.head.append(style)
    await expect.element(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
    expect(document.querySelector('nav[aria-label="Page navigation"]')?.getBoundingClientRect().height).toBe(0)
    await userEvent.keyboard('{PageDown}')
    expect(await settledScroll()).toBeCloseTo(window.innerHeight * 0.9, 0)
  })

  it('moves down on Space and back up on PageUp and Shift+Space', async () => {
    const router = await mountReader({ content: tallEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    const screen = pageBand().viewBottom * 0.9
    await userEvent.keyboard(' ')
    const down = await settledScroll()
    expect(down).toBeCloseTo(screen, 0)
    await userEvent.keyboard(' ')
    expect(await settledScroll()).toBeGreaterThan(down)
    await userEvent.keyboard('{Shift>} {/Shift}')
    expect(await settledScroll()).toBeCloseTo(down, 0)
    await userEvent.keyboard('{PageUp}')
    await settledScroll()
    expect(pageBand().top, 'back up no further than the page’s top').toBeCloseTo(0, 0)
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('reads a page through screen by screen on PageDown, never past its end, then turns to the next page', async () => {
    const router = await mountReader({ content: tallEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    for (let presses = 0; router.state.location.pathname === '/read/essays/history'; presses++) {
      expect(presses, 'presses before the page turns').toBeLessThan(10)
      const { bottom, viewBottom } = pageBand()
      await userEvent.keyboard('{PageDown}')
      await settledScroll()
      if (router.state.location.pathname !== '/read/essays/history') {
        expect(bottom, 'the page turns once its end is in view').toBeLessThanOrEqual(viewBottom + 8)
        break
      }
      expect(pageBand().bottom, 'a screen never runs past the page’s end').toBeGreaterThanOrEqual(
        pageBand().viewBottom - 1,
      )
    }
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
  })

  it('goes back to the previous page on PageUp at the top of a page', async () => {
    const router = await mountReader({ at: '/read/essays/history/2', content: tallEssays })
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    await userEvent.keyboard('{PageUp}')
    await expect.poll(() => router.state.location.pathname).toBe('/read/essays/history')
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
  })

  it('leaves Space to a focused button, which it presses, and doesn’t scroll the page', async () => {
    const router = await mountReader({ content: tallEssays })
    ;(settingsButton(size).element() as HTMLElement).focus()
    await userEvent.keyboard(' ')
    await expect.element(settingsDialog).toBeVisible()
    expect(await settledScroll()).toBe(0)
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('leaves PageDown to the browser in the scroll layout, which scrolls the column without turning', async () => {
    savePrefs({ layout: 'scroll' })
    const router = await mountReader({ content: tallEssays })
    await expect.element(page.getByRole('article', { name: 'Page 1 of 2' })).toBeVisible()
    await userEvent.keyboard('{PageDown}')
    expect(await settledScroll()).toBeGreaterThan(0)
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })
})

describe('Reader’s tap zones at phone width', () => {
  const RIGHT_EDGE = PHONE.width - 20
  const LEFT_EDGE = 20
  const MIDDLE = PHONE.height / 2

  /** A second page that opens with a link and a note's marker at its left edge, where a tap steps back. */
  const marked: ChapterBook = {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      {
        id: 'ch_1',
        slug: 'history',
        title: 'History',
        pages: [
          paragraphs('History page 1', 90),
          '<p><a href="/read/essays/history">Back</a> to the start of the essay.</p>' +
            '<p><sup class="note-ref"><button type="button" data-note="1" aria-label="Note 1">1</button></sup> A noted line.</p>' +
            paragraphs('History page 2', 90) +
            '<aside class="notes" role="doc-endnotes"><ol><li data-note-body="1" data-mark="1"><p>The note.</p></li></ol></aside>',
        ],
      },
    ],
  }

  beforeEach(async () => {
    await page.viewport(PHONE.width, PHONE.height)
    keepBarsOnScreen()
    fixPageBar()
    window.scrollTo({ top: 0 })
  })

  it('moves down a screen on a tap on the right edge, and turns the page from its bottom', async () => {
    const router = await mountReader({ content: tallEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    expect(tap(RIGHT_EDGE, MIDDLE), 'the tap is taken, so no click follows').toBe(false)
    expect(await settledScroll()).toBeCloseTo(pageBand().viewBottom * 0.9, 0)
    expect(router.state.location.pathname).toBe('/read/essays/history')
    window.scrollBy({ top: pageBand().bottom - pageBand().viewBottom })
    await settledScroll()
    tap(RIGHT_EDGE, MIDDLE)
    await expect.poll(() => router.state.location.pathname).toBe('/read/essays/history/2')
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
  })

  it('goes back to the previous page on a tap on the left edge at the top of a page', async () => {
    const router = await mountReader({ at: '/read/essays/history/2', content: tallEssays })
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    tap(LEFT_EDGE, MIDDLE)
    await expect.poll(() => router.state.location.pathname).toBe('/read/essays/history')
  })

  it('turns to the next page on a tap on the left edge at the bottom of a right-to-left page', async () => {
    const router = await mountReader({ content: tallEssays, language: 'ar' })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    window.scrollBy({ top: pageBand().bottom - pageBand().viewBottom })
    await settledScroll()
    tap(LEFT_EDGE, MIDDLE)
    await expect.poll(() => router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('does nothing on a tap in the middle of the page', async () => {
    const router = await mountReader({ at: '/read/essays/history/2', content: tallEssays })
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    expect(tap(PHONE.width / 2, MIDDLE)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await settledScroll()).toBe(0)
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it.each([
    ['a link', () => page.getByRole('link', { name: 'Back' })],
    ['a note’s marker', () => page.getByRole('button', { name: 'Note 1' })],
  ])('leaves a tap on %s to it, at the edge of the page', async (_, find) => {
    const router = await mountReader({ at: '/read/essays/history/2', content: marked })
    const rect = (await find().element()).getBoundingClientRect()
    const [x, y] = [rect.left + 2, rect.top + rect.height / 2]
    expect(x, 'in the left edge’s zone').toBeLessThan(PHONE.width * 0.3)
    expect(tap(x, y), 'the click follows, so the link or button acts').toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('leaves a tap to the selection while text is selected', async () => {
    const router = await mountReader({ at: '/read/essays/history/2', content: tallEssays })
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    select('History page 2, paragraph 2.')
    expect(tap(LEFT_EDGE, MIDDLE)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('never turns on a mouse click on the edge of the page', async () => {
    const router = await mountReader({ at: '/read/essays/history/2', content: tallEssays })
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    document
      .elementFromPoint(LEFT_EDGE, MIDDLE)
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: LEFT_EDGE, clientY: MIDDLE }))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })
})

/** A green highlight the reader saved on History's first page, over `text` from character `start`. */
function savedHighlight(id: string, text: string, start: number, tags: string[] = []): HighlightView {
  return {
    id,
    color: 'green',
    style: 'fill',
    note: null,
    tags,
    text,
    status: 'ok',
    place: {
      chapterIndex: 0,
      chapterTitle: 'History',
      chapter: 'history',
      page: 1,
      pageHref: '/read/essays/history',
      href: `/read/essays/history#h-${id}`,
      label: 'Ch. 1 · p. 1',
      position: 0,
      start,
      end: start + text.length,
    },
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-11-01T10:00:00Z',
  }
}

/**
 * Answers a signed-in reader's loads with the book's `highlights` and no notes, and refuses the others, which these
 * tests don't reach. The highlights painted in the test before are cleared first.
 */
function serveHighlights(highlights: HighlightView[]) {
  CSS.highlights.clear()
  for (const load of [
    account.getAudioBookmarks,
    account.getBookBookmarks,
    account.getReadingPlace,
    account.getSpeechVoices,
    account.getAskSetup,
  ])
    load.mockRejectedValue(new Error('Not needed here'))
  account.getBookHighlights.mockResolvedValue({ state: 'ready', highlights })
  account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
}

describe('Reader’s highlight styles', () => {
  it('draws a highlight as an underline when its popover asks, saves that, and makes the next one alike', async () => {
    const saved = savedHighlight('7a1c0000-0000-4000-8000-000000000004', passage, 56)
    serveHighlights([saved])
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const posts: { path: string; body: unknown }[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = String(input)
      if (!path.startsWith('/account/highlights/')) return Response.json({}, { status: 500 })
      posts.push({ path, body: JSON.parse(String(init?.body)) })
      return Response.json({ highlight: { ...saved, style: 'underline' } })
    })
    await mountReader({ content: longEssays, signedIn: true })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    await expect.element(page.getByTestId('highlight-popover')).toBeVisible()
    press(page.getByRole('radio', { name: 'Underline' }))
    await vi.waitFor(() => {
      const [range] = [...(CSS.highlights.get('hl-green-underline') ?? [])]
      expect(range?.toString()).toBe(passage)
    })
    expect(CSS.highlights.get('hl-green')?.size ?? 0).toBe(0)
    expect(posts).toEqual([
      {
        path: '/account/highlights/7a1c0000-0000-4000-8000-000000000004',
        body: { intent: 'update', style: 'underline' },
      },
    ])
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('highlight-popover')).not.toBeInTheDocument()
    const next = 'History page 1, paragraph 5.'
    select(next)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow-underline')?.size).toBe(1))
    expect(posts.at(-1)).toMatchObject({ path: '/account/highlights/new', body: { text: next, style: 'underline' } })
  })
})

describe('Reader’s tap zones on a highlight, signed in', () => {
  /** Paragraph 30 of the first page, after nine paragraphs of 28 characters and twenty of 29: far enough down to scroll. */
  const deep = 'History page 1, paragraph 30.'
  const saved = savedHighlight('7a1c0000-0000-4000-8000-000000000002', deep, 832)

  beforeEach(async () => {
    serveHighlights([saved])
    await page.viewport(PHONE.width, PHONE.height)
    keepBarsOnScreen()
    fixPageBar()
    window.scrollTo({ top: 0 })
  })

  it('opens the highlight’s popover on a tap, without moving, and takes no tap on the edge while it is open', async () => {
    const router = await mountReader({ content: tallEssays, signedIn: true })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    const painted = () => {
      const [range] = [...(CSS.highlights.get('hl-green') ?? [])]
      if (!(range instanceof Range)) throw new Error('No painted highlight')
      return range.getBoundingClientRect()
    }
    /** The highlight in the middle of the window, with the page's top above it, where a tap on the left steps back. */
    window.scrollBy({ top: painted().top - PHONE.height / 2 })
    const scrolled = await settledScroll()
    expect(pageBand().top).toBeLessThan(-8)
    const [x, y] = [painted().left + 3, painted().top + painted().height / 2]
    expect(x, 'in the left edge’s zone').toBeLessThan(PHONE.width * 0.3)

    expect(tap(x, y), 'the click follows, to open the popover').toBe(true)
    document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
    await expect.element(page.getByTestId('highlight-popover')).toBeVisible()
    expect(await settledScroll()).toBe(scrolled)

    /** Above the highlight: the popover opens below it, and the page bar is below that. */
    const above = PHONE.height / 4
    expect(document.elementFromPoint(PHONE.width - 20, above)?.closest('#reader-content')).not.toBeNull()
    expect(tap(PHONE.width - 20, above), 'no step while the popover is open').toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await settledScroll()).toBe(scrolled)
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })
})

describe.each(SIZES)('Reader in the scroll layout at %s width', (size, { width, height }) => {
  beforeEach(async () => {
    await page.viewport(width, height)
    savePrefs({ layout: 'scroll' })
    keepBarsOnScreen()
  })

  const article = (name: string) => page.getByRole('article', { name })
  /**
   * The column loads the next page once the mark below its last page comes within one and a half windows of the
   * screen. Inside the test's iframe that look-ahead stops at the iframe's bottom edge, so here the next page loads only
   * when the reader scrolls to the end of the ones they have.
   */
  const scrollDownTo = async (name: string) => {
    await expect
      .poll(
        () => {
          window.scrollTo({ top: document.documentElement.scrollHeight })
          return article(name).query() !== null
        },
        { timeout: 5000 },
      )
      .toBe(true)
  }
  const scrollToTop = (name: string) => article(name).element().scrollIntoView()
  const at = (router: Awaited<ReturnType<typeof mountReader>>) => router.state.location.pathname

  it('shows the page it opened on, and loads the pages after it as the reader nears them', async () => {
    await mountReader({ content: longEssays })
    await expect.element(article('Page 1 of 3')).toBeVisible()
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    await expect.element(article('Page 2 of 3')).not.toBeInTheDocument()
    await scrollDownTo('Page 2 of 3')
    await scrollDownTo('Page 3 of 3')
    await expect.element(page.getByRole('link', { name: /^Next chapter\s*Self-Reliance$/ })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Show earlier pages' })).not.toBeInTheDocument()
  })

  it('follows the page the reader scrolls to in the address and the bar below', async () => {
    const router = await mountReader({ content: longEssays })
    await scrollDownTo('Page 2 of 3')
    scrollToTop('Page 2 of 3')
    await expect.poll(() => at(router), { timeout: 3000 }).toBe('/read/essays/history/2')
    await expect.element(pageLabel).toHaveTextContent('History. Chapter 1 · Page 2 of 3')
    await expect.element(article('Page 1 of 3')).toBeInTheDocument()
  })

  it('scrolls to the next page with the arrow key, without leaving the column', async () => {
    const router = await mountReader({ content: longEssays })
    await expect.element(article('Page 1 of 3')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(() => at(router), { timeout: 3000 }).toBe('/read/essays/history/2')
    await expect.element(article('Page 1 of 3')).toBeInTheDocument()
    expect(article('Page 2 of 3').element().getBoundingClientRect().top).toBeLessThan(height * 0.3)
  })

  it('loads and scrolls to a page further on that a dot below the page names', async () => {
    const router = await mountReader({ content: longEssays })
    await expect.element(article('Page 1 of 3')).toBeVisible()
    /** A dot is drawn by CSS, which these tests don't load, so it has no size to click and is clicked in script. */
    ;(page.getByRole('link', { name: 'Page 3', exact: true }).element() as HTMLAnchorElement).click()
    await expect.element(article('Page 3 of 3')).toBeInTheDocument()
    await expect.poll(() => at(router), { timeout: 3000 }).toBe('/read/essays/history/3')
  })

  it('shows the pages before the one it opened on when the reader asks for them', async () => {
    await mountReader({ at: '/read/essays/history/3', content: longEssays })
    const earlier = page.getByRole('button', { name: 'Show earlier pages' })
    await earlier.click()
    await expect.element(article('Page 2 of 3')).toBeInTheDocument()
    await earlier.click()
    await expect.element(article('Page 1 of 3')).toBeInTheDocument()
    await expect.element(earlier).not.toBeInTheDocument()
    await expect.element(article('Page 3 of 3')).toBeInTheDocument()
  })

  it('says so when an earlier page can’t be loaded, and lets the reader ask again', async () => {
    await mountReader({ at: '/read/essays/history/2', content: longEssays })
    getReaderPage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const earlier = page.getByRole('button', { name: 'Show earlier pages' })
    await earlier.click()
    await expect.element(page.getByText('Couldn’t load the earlier page')).toBeVisible()
    await earlier.click()
    await expect.element(article('Page 1 of 3')).toBeInTheDocument()
  })

  it('says so while the next page loads and when it fails, and loads it on Retry', async () => {
    const { promise: nextPage, reject: fail } = Promise.withResolvers<ReaderPage>()
    serve(longEssays)
    getReaderPage.mockImplementationOnce(() => nextPage)
    const router = await mountAt(
      '/read/essays/history',
      withPlayer(<RoutedReader content={longEssays} offline={false} signedIn={false} />, false),
    )
    await expect.element(article('Page 1 of 3')).toBeVisible()
    window.scrollTo({ top: document.documentElement.scrollHeight })
    const status = page.getByRole('status').filter({ hasText: /next page/ })
    await expect.element(status).toHaveTextContent('Loading the next page…')
    fail(new TypeError('Failed to fetch'))
    const retry = status.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()
    expect(status.element().textContent).toBe('Couldn’t load the next page.Retry')
    await retry.click()
    await expect.element(article('Page 2 of 3')).toBeInTheDocument()
    await expect.element(status).not.toBeInTheDocument()
    expect(at(router)).toBe('/read/essays/history')
  })

  it('offers the next chapter below a chapter’s last page, and starts the column again there', async () => {
    const router = await mountReader({ at: '/read/essays/history/3', content: longEssays })
    const toChapter = page.getByRole('link', { name: /^Next chapter\s*Self-Reliance$/ })
    await toChapter.click()
    await expect.poll(() => at(router)).toBe('/read/essays/self-reliance')
    await expect.element(article('Page 1 of 1')).toBeInTheDocument()
    await expect.element(article('Page 3 of 3')).not.toBeInTheDocument()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Self-Reliance' })).toBeInTheDocument()
  })

  it('ends the book with a way back to the book’s page', async () => {
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    const end = page.getByRole('link', { name: /^End of book\s*Essays$/ })
    await expect.element(end).toHaveAttribute('href', '/library/emerson/essays')
  })

  it('comes back to where a link in the text was followed from, when the reader goes back', async () => {
    /** The long essays, with a link to the second chapter halfway down the first chapter's second page. */
    const linked: ChapterBook = {
      ...longEssays,
      chapters: longEssays.chapters.map((chapter, i) =>
        i === 0
          ? {
              ...chapter,
              pages: chapter.pages.map((html, p) =>
                p === 1 ? `${html}<p><a data-chapter="2">On to Self-Reliance</a></p>${paragraphs('Below')}` : html,
              ),
            }
          : chapter,
      ),
    }
    const router = await mountReader({ content: linked })
    await scrollDownTo('Page 2 of 3')
    const link = page.getByRole('link', { name: 'On to Self-Reliance' })
    link.element().scrollIntoView({ block: 'center' })
    await expect.poll(() => at(router), { timeout: 3000 }).toBe('/read/essays/history/2')
    const before = Math.round(link.element().getBoundingClientRect().top)
    await link.click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Self-Reliance' })).toBeVisible()
    router.history.back()
    await expect.element(link).toBeInTheDocument()
    expect(at(router)).toBe('/read/essays/history/2')
    await expect.poll(() => Math.round(link.element().getBoundingClientRect().top)).toBe(before)
  })

  it('switches to the pages layout on the page the reader has scrolled to', async () => {
    const router = await mountReader({ content: longEssays })
    await scrollDownTo('Page 2 of 3')
    scrollToTop('Page 2 of 3')
    await chooseLayout(size, 'Pages')
    await expect.element(words('History page 2, paragraph 1.')).toBeVisible()
    await expect.element(words('History page 1, paragraph 1.')).not.toBeInTheDocument()
    await expect.element(page.getByRole('article', { name: /^Page/ })).not.toBeInTheDocument()
    expect(at(router)).toBe('/read/essays/history/2')
  })
})

/**
 * Puts the app's stylesheet on the page for one test. The other tests run without it, as the bars and panels they
 * press are laid out by it in ways they don't check.
 */
function withAppCss() {
  const style = document.createElement('style')
  style.textContent = appCss
  document.head.append(style)
  onTestFinished(() => style.remove())
}

/** A page of prose with a line of verse, which stays centred whether the prose is justified or not. */
const verseBook: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: ['<p data-testid="prose">Prose words.</p><p class="verse" data-testid="verse">A line of verse.</p>'],
    },
    { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>s1</p>'] },
  ],
}

describe('Reader’s justified text', () => {
  const style = (testId: string) => getComputedStyle(page.getByTestId(testId).element())

  it.each([
    ['left-to-right', undefined],
    ['right-to-left', 'ar'],
  ])('justifies and hyphenates a %s book’s prose by default', async (_, language) => {
    withAppCss()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: verseBook, language })
    expect(style('prose').textAlign).toBe('justify')
    expect(style('prose').hyphens).toBe('auto')
    expect(style('verse').textAlign).toBe('center')
  })

  it.each([
    ['left-to-right', undefined],
    ['right-to-left', 'ar'],
  ])(
    'sets a %s book’s prose ragged from where its lines start, with no hyphens, when justify is off',
    async (_, language) => {
      withAppCss()
      await page.viewport(DESKTOP.width, DESKTOP.height)
      savePrefs({ justify: false })
      await mountReader({ content: verseBook, language })
      expect(style('prose').textAlign).toBe('start')
      expect(style('prose').hyphens).toBe('manual')
      expect(style('verse').textAlign).toBe('center')
    },
  )
})

describe('Reader’s reading ruler', () => {
  const ruler = page.getByTestId('reader-ruler')
  const rulerSwitch = settingsDialog.getByRole('switch', { name: 'Reading ruler' })

  it('shows over the page once the setting is on, and goes when it is turned off', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays })
    await expect.element(ruler).not.toBeInTheDocument()
    await settingsButton('desktop').click()
    /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
    await rulerSwitch.element().focus()
    await userEvent.keyboard(' ')
    await expect.element(ruler).toBeInTheDocument()
    await expect.element(ruler).toHaveAttribute('aria-hidden', 'true')
    await userEvent.keyboard(' ')
    await expect.element(ruler).not.toBeInTheDocument()
  })

  it('stays on when the reader opens the book again', async () => {
    savePrefs({ ruler: true })
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ content: longEssays })
    await expect.element(ruler).toBeInTheDocument()
  })
})

describe('Reader’s auto-scroll', () => {
  const bar = page.getByRole('group', { name: 'Auto-scroll' })
  const autoScrollButton = settingsDialog.getByRole('button', { name: 'Auto-scroll' })
  const pause = bar.getByRole('button', { name: 'Pause' })
  const pace = page.getByTestId('reader-auto-scroll-pace')

  beforeEach(() => {
    localStorage.removeItem(AUTO_SCROLL_KEY)
    onTestFinished(() => {
      vi.useRealTimers()
      window.scrollTo({ top: 0 })
    })
  })

  /** A real task, after the faked frames, so React commits what they did. */
  const nextTask = () =>
    new Promise<void>((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => resolve()
      channel.port2.postMessage(null)
    })

  /** Runs `ms` of faked frames and timers, a frame at a time, letting React commit between them. */
  async function run(ms: number) {
    for (let at = 0; at < ms; at += 16) {
      vi.advanceTimersByTime(16)
      await nextTask()
    }
  }

  /** The browser's own timer, which still runs real time while the test fakes `setTimeout`. */
  const realSetTimeout = globalThis.setTimeout.bind(globalThis)

  /**
   * Runs faked frames until the settings have closed, in real time too, as their closing transition does: then focus
   * is back on their button.
   */
  async function untilSettingsClose() {
    for (let i = 0; i < 100 && document.querySelector('[data-testid="reader-settings-popover"]'); i++) {
      vi.advanceTimersByTime(16)
      await new Promise((resolve) => realSetTimeout(resolve, 10))
    }
    await expect.element(settingsDialog).not.toBeInTheDocument()
  }

  /** Opens the essays at `size`, with the app's CSS, and starts auto-scroll from the settings with frames faked. */
  async function startAutoScroll(size: 'phone' | 'desktop' = 'desktop') {
    withAppCss()
    const { width, height } = size === 'phone' ? PHONE : DESKTOP
    await page.viewport(width, height)
    window.scrollTo({ top: 0 })
    const router = await mountReader({ content: longEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    await settingsButton(size).click()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] })
    await autoScrollButton.click()
    await expect.element(bar).toBeVisible()
    await untilSettingsClose()
    return router
  }

  it('moves the page down by itself at the reader’s learnt pace', async () => {
    await startAutoScroll()
    await expect.element(pace).toHaveTextContent('230 words a minute')
    await run(1000)
    expect(window.scrollY).toBeGreaterThan(0)
    await expect.element(pause).toHaveAttribute('aria-pressed', 'false')
  })

  it('stops moving on Pause, and goes on with Play', async () => {
    await startAutoScroll()
    await run(500)
    await pause.click()
    await expect.element(pause).toHaveAttribute('aria-pressed', 'true')
    const stoppedAt = window.scrollY
    await run(1000)
    expect(window.scrollY).toBe(stoppedAt)
    await pause.click()
    await run(1000)
    expect(window.scrollY).toBeGreaterThan(stoppedAt)
  })

  it('pauses when the reader scrolls the page with the wheel', async () => {
    await startAutoScroll()
    await run(500)
    document.getElementById('reader-content')?.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }))
    await expect.element(pause).toHaveAttribute('aria-pressed', 'true')
    const stoppedAt = window.scrollY
    await run(1000)
    expect(window.scrollY).toBe(stoppedAt)
  })

  it('pauses while an overlay opens over the page, as the settings', async () => {
    await startAutoScroll()
    await settingsButton('desktop').click()
    await expect.element(pause).toHaveAttribute('aria-pressed', 'true')
  })

  it('pauses when the tab is hidden', async () => {
    await startAutoScroll()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await expect.element(pause).toHaveAttribute('aria-pressed', 'true')
  })

  it('goes faster with Faster, keeps the pace for next time, and slower with Slower', async () => {
    await startAutoScroll()
    await bar.getByRole('button', { name: 'Faster' }).click()
    await expect.element(pace).toHaveTextContent('250 words a minute')
    expect(localStorage.getItem(AUTO_SCROLL_KEY)).toBe('250')
    await bar.getByRole('button', { name: 'Slower' }).click()
    await expect.element(pace).toHaveTextContent('230 words a minute')
    expect(localStorage.getItem(AUTO_SCROLL_KEY)).toBe('230')
  })

  it('starts from the pace kept last time', async () => {
    localStorage.setItem(AUTO_SCROLL_KEY, '400')
    await startAutoScroll()
    await expect.element(pace).toHaveTextContent('400 words a minute')
  })

  it('waits at the page’s end, turns to the next page, and goes on there', async () => {
    const router = await startAutoScroll()
    window.scrollTo({ top: document.documentElement.scrollHeight })
    await run(1000)
    expect(router.state.location.pathname).toBe('/read/essays/history')
    await run(800)
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
    await expect.element(words('History page 2, paragraph 1.')).toBeInTheDocument()
    await expect.element(bar).toBeVisible()
    const arrivedAt = window.scrollY
    await run(400)
    expect(window.scrollY).toBe(arrivedAt)
    await run(1500)
    expect(window.scrollY).toBeGreaterThan(arrivedAt)
  })

  it('stops at the book’s end', async () => {
    withAppCss()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    await settingsButton('desktop').click()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] })
    await autoScrollButton.click()
    window.scrollTo({ top: document.documentElement.scrollHeight })
    await run(200)
    await expect.element(bar).not.toBeInTheDocument()
  })

  it('goes away on Stop, and on Escape', async () => {
    await startAutoScroll()
    await bar.getByRole('button', { name: 'Stop auto-scroll' }).click()
    await expect.element(bar).not.toBeInTheDocument()
    await settingsButton('desktop').click()
    await run(300)
    await autoScrollButton.click()
    await expect.element(bar).toBeVisible()
    await untilSettingsClose()
    await userEvent.keyboard('{Escape}')
    await expect.element(bar).not.toBeInTheDocument()
    const stoppedAt = window.scrollY
    await run(500)
    expect(window.scrollY).toBe(stoppedAt)
  })

  it('moves through the pages in the scroll layout', async () => {
    savePrefs({ layout: 'scroll' })
    await startAutoScroll('phone')
    await run(1000)
    expect(window.scrollY).toBeGreaterThan(0)
  })

  it('goes on into the next chapter in the scroll layout', async () => {
    savePrefs({ layout: 'scroll' })
    withAppCss()
    await page.viewport(PHONE.width, PHONE.height)
    window.scrollTo({ top: 0 })
    const router = await mountReader({ at: '/read/essays/history/3', content: longEssays })
    await expect.element(words('History page 3, paragraph 1.')).toBeVisible()
    await settingsButton('phone').click()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] })
    await autoScrollButton.click()
    await untilSettingsClose()
    window.scrollTo({ top: document.documentElement.scrollHeight })
    await run(2000)
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/self-reliance'))
    await expect.element(words('Self-Reliance page 1, paragraph 1.')).toBeInTheDocument()
    await expect.element(bar).toBeVisible()
    await run(1500)
    expect(window.scrollY).toBeGreaterThan(0)
  })

  it('can’t be played again while read aloud plays, which paused it', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: longEssays })
    onTestFinished(() => {
      speech.current = null
    })
    await startAutoScroll()
    await run(300)
    await page.getByRole('button', { name: 'Read aloud' }).last().click()
    await vi.waitFor(() => expect(speech.current?.said).toEqual(['Chapter 1. History.']))
    await expect.element(pause).toHaveAttribute('aria-pressed', 'true')
    await expect.element(pause).toBeDisabled()
    await expect.element(pause).toHaveAccessibleDescription('Pause listening first.')
    const stoppedAt = window.scrollY
    ;(pause.element() as HTMLButtonElement).click()
    await run(1000)
    expect(window.scrollY).toBe(stoppedAt)
  })

  it('has no accessibility problems with auto-scroll on', async () => {
    await startAutoScroll()
    vi.useRealTimers()
    /**
     * Without the site's bar, which holds the floating buttons lower, they cover half the bookmark ribbon near the
     * page's top, and how far the click on Auto-scroll scrolls the page varies. Past the ribbon, nothing overlaps.
     */
    window.scrollTo({ top: 400 })
    await expect.poll(() => window.scrollY).toBe(400)
    await expectNoAxeViolations()
  })

  it('can’t start while the book is read aloud', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
    onTestFinished(() => {
      speech.current = null
    })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: ESSAYS })
    await page.getByRole('button', { name: 'Read aloud' }).first().click()
    await vi.waitFor(() => expect(speech.current?.said).toEqual(['Chapter 1. History.']))
    await settingsButton('desktop').click()
    await expect.element(autoScrollButton).toBeDisabled()
    await expect.element(autoScrollButton).toHaveAccessibleDescription('Pause listening first.')
  })
})

describe('Reader’s speed reading', () => {
  const speedReader = page.getByRole('dialog', { name: 'Speed reading' })
  const shownWord = page.getByTestId('reader-speed-word')
  const progress = page.getByTestId('reader-speed-progress')
  const speedReadButton = settingsDialog.getByRole('button', { name: 'Speed read' })
  const toggle = speedReader.getByRole('button', { name: 'Pause' })

  beforeEach(() => {
    localStorage.removeItem(SPEED_READING_KEY)
    onTestFinished(() => {
      vi.useRealTimers()
      window.scrollTo({ top: 0 })
    })
  })

  /** The site's bar's height, the top of the free band, which the app's CSS sets. */
  const siteBarHeight = () =>
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--site-nav-h')) || 0

  /** The paragraph whose text is `text`, on the page. */
  const paragraphAt = (text: string) => {
    const found = [...document.querySelectorAll('#reader-content p')].find((p) => p.textContent === text)
    if (!found) throw new Error(`No paragraph “${text}”`)
    return found
  }

  /**
   * Opens the essays with the app's CSS, scrolls paragraph `from` to the window's top, and opens speed reading from the
   * settings, with timers faked from then on. Answers the router.
   */
  async function openSpeedReading({
    from = 5,
    size = 'desktop',
    language,
  }: {
    from?: number
    size?: 'phone' | 'desktop'
    language?: string
  } = {}) {
    withAppCss()
    const { width, height } = size === 'phone' ? PHONE : DESKTOP
    await page.viewport(width, height)
    window.scrollTo({ top: 0 })
    const router = await mountReader({ content: longEssays, language })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    const top = paragraphAt(`History page 1, paragraph ${from}.`).getBoundingClientRect().top
    window.scrollBy({ top: top + 4 - siteBarHeight() })
    await settingsButton(size).click()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    /** Pressed in place: a click by the test's pointer would first scroll the button into view, and the page with it. */
    ;(speedReadButton.element() as HTMLButtonElement).click()
    await expect.element(speedReader).toBeVisible()
    return router
  }

  it('opens on the first word on screen, playing', async () => {
    await openSpeedReading()
    await expect.element(shownWord).toHaveTextContent('History')
    /** Four paragraphs of five words before the fifth. */
    await expect.element(progress).toHaveAttribute('value', '21')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect.element(toggle).toHaveFocus()
  })

  it('shows each word for its time at the pace, and Space pauses', async () => {
    await openSpeedReading()
    await expect.element(shownWord).toHaveTextContent('History')
    vi.advanceTimersByTime(200)
    await expect.element(shownWord).toHaveTextContent('page')
    vi.advanceTimersByTime(200)
    await expect.element(shownWord).toHaveTextContent('1,')
    await userEvent.keyboard(' ')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')
    vi.advanceTimersByTime(2000)
    await expect.element(shownWord).toHaveTextContent('1,')
    await userEvent.keyboard(' ')
    vi.advanceTimersByTime(300)
    await expect.element(shownWord).toHaveTextContent('paragraph')
  })

  it('jumps a sentence with the arrows, and leaves the page behind where it is', async () => {
    const router = await openSpeedReading()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(progress).toHaveAttribute('value', '26')
    await expect.element(shownWord).toHaveTextContent('History')
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(progress).toHaveAttribute('value', '21')
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('changes the pace with ArrowUp and ArrowDown, a step of 25 at a time, and keeps it', async () => {
    await openSpeedReading()
    await userEvent.keyboard('{ArrowUp}')
    await expect.element(speedReader.getByTestId('reader-speed-pace')).toHaveTextContent('325 words a minute')
    expect(localStorage.getItem(SPEED_READING_KEY)).toBe('325')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await expect.element(speedReader.getByTestId('reader-speed-pace')).toHaveTextContent('275 words a minute')
  })

  it('moves forward a sentence with ArrowLeft in a right-to-left book', async () => {
    await openSpeedReading({ language: 'ar' })
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(progress).toHaveAttribute('value', '26')
  })

  it('offers the next page at the page’s end, and goes on from its first word', async () => {
    const router = await openSpeedReading()
    for (let i = 0; i < 30; i++) await userEvent.keyboard('{ArrowRight}')
    await expect.element(shownWord).toHaveTextContent('30.')
    vi.advanceTimersByTime(400)
    await expect.element(speedReader.getByText('End of page')).toBeVisible()
    await speedReader.getByRole('button', { name: 'Next page' }).click()
    vi.useRealTimers()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/history/2'))
    await expect.element(shownWord).toHaveTextContent('History')
    await expect.element(progress).toHaveAttribute('value', '1')
    await expect.element(speedReader).toBeVisible()
  })

  it('offers the next page again when the turn fails, rather than waiting for it', async () => {
    const router = await openSpeedReading()
    vi.spyOn(router, 'navigate').mockRejectedValueOnce(new Error('Offline'))
    for (let i = 0; i < 30; i++) await userEvent.keyboard('{ArrowRight}')
    vi.advanceTimersByTime(400)
    await speedReader.getByRole('button', { name: 'Next page' }).click()
    await expect.element(shownWord).toHaveTextContent('30.')
    vi.advanceTimersByTime(400)
    await expect.element(speedReader.getByRole('button', { name: 'Next page' })).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })

  it('says so at the book’s end', async () => {
    withAppCss()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    await settingsButton('desktop').click()
    await speedReadButton.click()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    for (let i = 0; i < 35; i++) await userEvent.keyboard('{ArrowRight}')
    vi.advanceTimersByTime(400)
    await expect.element(speedReader.getByText('End of the book.')).toBeVisible()
    await expect.element(speedReader.getByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
  })

  it('closes on Escape, with the last word shown in view and focus back on Settings', async () => {
    await openSpeedReading()
    for (let i = 0; i < 20; i++) await userEvent.keyboard('{ArrowRight}')
    await expect.element(progress).toHaveAttribute('value', '121')
    vi.useRealTimers()
    await userEvent.keyboard('{Escape}')
    await expect.element(speedReader).not.toBeInTheDocument()
    const last = paragraphAt('History page 1, paragraph 25.')
    await vi.waitFor(() => {
      const box = last.getBoundingClientRect()
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.bottom).toBeLessThanOrEqual(window.innerHeight - 60)
    })
    await expect.element(settingsButton('desktop')).toHaveFocus()
  })

  it('opens playing from the first word on screen again after it was paused and closed', async () => {
    await openSpeedReading()
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard(' ')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')
    await speedReader.getByRole('button', { name: 'Close speed reading' }).click()
    await expect.element(speedReader).not.toBeInTheDocument()
    window.scrollBy({
      top: paragraphAt('History page 1, paragraph 5.').getBoundingClientRect().top + 4 - siteBarHeight(),
    })
    await settingsButton('desktop').click()
    ;(speedReadButton.element() as HTMLButtonElement).click()
    await expect.element(speedReader).toBeVisible()
    await expect.element(progress).toHaveAttribute('value', '21')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  it('gives focus back to the phone bar’s Settings when opened from there', async () => {
    await openSpeedReading({ size: 'phone' })
    vi.useRealTimers()
    await speedReader.getByRole('button', { name: 'Close speed reading' }).click()
    await expect.element(speedReader).not.toBeInTheDocument()
    await expect.element(settingsButton('phone')).toHaveFocus()
  })

  it('opens on the first word on screen in the scroll layout', async () => {
    savePrefs({ layout: 'scroll' })
    await openSpeedReading({ size: 'phone', from: 8 })
    await expect.element(shownWord).toHaveTextContent('History')
    await expect.element(progress).toHaveAttribute('value', '36')
  })

  it('has no accessibility problems with speed reading open', async () => {
    await openSpeedReading()
    vi.useRealTimers()
    await userEvent.keyboard(' ')
    /** The dialog fades in, and axe would read the colours mid-fade. */
    await Promise.all(document.getAnimations().map((animation) => animation.finished))
    await expectNoAxeViolations()
  })

  it('can’t open while the book is read aloud', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
    onTestFinished(() => {
      speech.current = null
    })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: ESSAYS })
    await page.getByRole('button', { name: 'Read aloud' }).first().click()
    await vi.waitFor(() => expect(speech.current?.said).toEqual(['Chapter 1. History.']))
    await settingsButton('desktop').click()
    await expect.element(speedReadButton).toBeDisabled()
  })
})

describe('Reader’s e-ink display', () => {
  beforeEach(() => {
    savePrefs({ eink: true })
    /** As the boot script does before the page is first drawn. */
    document.documentElement.setAttribute('data-reader-eink', 'on')
  })
  afterEach(() => {
    document.documentElement.removeAttribute('data-reader-eink')
  })

  /** Waits for the next frame to be drawn, where a page turn that animates is part way. */
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

  it('turns the page at once: no slide, tilt or fade, mid-turn or after', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    expect(document.documentElement.getAttribute('data-reader-eink')).toBe('on')
    await expect.element(words('h1')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('h2')).toBeInTheDocument()
    await nextFrame()
    const turned = page.getByTestId('reader-page')
    expect(turned.elements(), 'the old page is gone').toHaveLength(1)
    expect(getComputedStyle(turned.element()).transform).toBe('none')
    expect(getComputedStyle(turned.element()).opacity).toBe('1')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(getComputedStyle(turned.element()).transform).toBe('none')
  })

  it('keeps the contents panel on the page at once as the pages turn, not smoothly', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollTo')
    await mountReader()
    await expect.element(words('h1')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('h2')).toBeVisible()
    expect(scrolled).toHaveBeenCalled()
    for (const [options] of scrolled.mock.calls) expect(options).toMatchObject({ behavior: 'auto' })
  })

  it('moves a screen on PageDown at once, not smoothly', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    keepBarsOnScreen()
    fixPageBar()
    window.scrollTo({ top: 0 })
    const scrollBy = vi.spyOn(window, 'scrollBy')
    await mountReader({ content: tallEssays })
    await expect.element(words('History page 1, paragraph 1.')).toBeVisible()
    await userEvent.keyboard('{PageDown}')
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })

  it.each([
    ['with no white frame on e-ink', true, '0px'],
    ['in a white frame on the dark theme’s paper otherwise', false, '8px'],
  ])('shows a picture %s', async (_, eink, padding) => {
    withAppCss()
    savePrefs({ theme: 'dark', eink })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    const link = page.getByRole('link', { name: 'A map of Concord' }).element()
    expect(getComputedStyle(link).paddingTop).toBe(padding)
  })

  it.each([
    ['at least 48px with e-ink on', true, 48],
    ['44px, as before, with e-ink off', false, 44],
  ])('makes the reader’s buttons on a phone %s', async (_, eink, least) => {
    withAppCss()
    savePrefs({ eink })
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    for (const [name, button] of [
      ['Settings', settingsButton('phone')],
      ['Ask this book', phoneAskButton],
      ['Next page', nextLink],
    ] as const) {
      const box = button.element().getBoundingClientRect()
      expect(box.width, `${name} width`).toBeGreaterThanOrEqual(least)
      expect(box.height, `${name} height`).toBeGreaterThanOrEqual(least)
      if (!eink) expect(box.height, name).toBe(44)
    }
    await settingsButton('phone').click()
    await expect.element(settingsDialog).toBeVisible()
    /** The settings open from 95% of their size, so they are measured once they have arrived. */
    await expect.poll(() => document.getAnimations().length).toBe(0)
    const tile = settingsDialog
      .getByRole('radiogroup', { name: 'Page width' })
      .getByRole('radio', { name: 'Narrow' })
      .element()
      .closest('label')
    if (!tile) throw new Error('No tile for Narrow')
    expect(getComputedStyle(tile).minHeight, 'a settings tile').toBe(`${least}px`)
    const step = settingsDialog.getByRole('button', { name: 'Increase font size' }).element()
    expect(step.getBoundingClientRect().height, 'Increase font size').toBe(least)
  })

  it('gives the phone bar room for its larger buttons and their focus rings, and lets it scroll sideways when full', async () => {
    withAppCss()
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    const button = settingsButton('phone').element()
    const bar = button.closest('[data-chrome]')
    if (!bar) throw new Error('No phone bar')
    const [barBox, buttonBox] = [bar.getBoundingClientRect(), button.getBoundingClientRect()]
    /** The focus outline is 2px, 2px out from the button. */
    expect(buttonBox.top - barBox.top, 'room above').toBeGreaterThanOrEqual(4)
    expect(barBox.bottom - 1 - buttonBox.bottom, 'room below, inside the bar’s line').toBeGreaterThanOrEqual(4)
    expect(getComputedStyle(bar).overflowX).toBe('auto')
  })

  it('underlines a saved highlight instead of filling it', async () => {
    withAppCss()
    const saved = savedHighlight('7a1c0000-0000-4000-8000-000000000003', passage, 56)
    serveHighlights([saved])
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, signedIn: true })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    const paragraph = words(passage).element()
    const painted = getComputedStyle(paragraph, '::highlight(hl-green)')
    expect(painted.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(painted.textDecorationLine).toBe('underline')
    expect(painted.textDecorationColor).toBe('rgb(0, 0, 0)')
  })
})

describe('Reader in the reader’s own font', () => {
  const article = () => page.getByTestId('reader-page').element() as HTMLElement
  const line = () => words('History page 1, paragraph 1.').element()
  /** How wide the first line is drawn, whatever the width of its paragraph. */
  const lineWidth = () => {
    const range = document.createRange()
    range.selectNodeContents(line())
    return range.getBoundingClientRect().width
  }
  /** How wide the first line would be in the built-in font. */
  const builtInWidth = () => {
    const sample = document.createElement('span')
    Object.assign(sample.style, { fontFamily: FONT_FAMILIES.literata, fontSize: '19px', whiteSpace: 'nowrap' })
    sample.textContent = 'History page 1, paragraph 1.'
    document.body.append(sample)
    const { width } = sample.getBoundingClientRect()
    sample.remove()
    return width
  }
  /** Opens the page as one opened again, with a font added on an earlier visit and drawing it. */
  async function keepFont() {
    await fontOnDevice.store().save('regular', await fontFile('static', 'Mine.woff'))
    fontOnDevice.reload()
    savePrefs({ ownFont: true })
  }

  it('draws the page in the saved font from the first text shown', async () => {
    withAppCss()
    await document.fonts.load('19px "Literata Variable"')
    await keepFont()
    /** How wide the line was each time the page was about to be painted with its text showing. */
    const widths: number[] = []
    let watching = true
    const watch = () => {
      const shown = document.querySelector('#reader-content [data-highlight-root] p')
      if (shown && getComputedStyle(shown).visibility === 'visible') {
        const range = document.createRange()
        range.selectNodeContents(shown)
        widths.push(range.getBoundingClientRect().width)
      }
      if (watching) requestAnimationFrame(watch)
    }
    onTestFinished(() => {
      watching = false
    })
    requestAnimationFrame(watch)
    await mountReader({ content: longEssays })
    await vi.waitFor(() => expect(widths.length).toBeGreaterThan(3))
    expect(Math.abs((widths[0] ?? 0) - builtInWidth()), 'another font’s width').toBeGreaterThan(5)
    expect(new Set(widths.map(Math.round)).size, 'one width throughout').toBe(1)
    expect(document.documentElement.style.getPropertyValue('--reader-font')).toMatch(/^"Folio Own", /)
  })

  it('lets the article take the focus while the font loads, and shows the text after 400ms', async () => {
    withAppCss()
    await keepFont()
    let find: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      find = resolve
    })
    const match = fontOnDevice.caches.match.bind(fontOnDevice.caches)
    vi.spyOn(fontOnDevice.caches, 'match').mockImplementation(async (...args) => {
      await held
      return match(...args)
    })
    await mountReader({ content: longEssays })
    await vi.waitFor(() => expect(getComputedStyle(line()).visibility).toBe('visible'))
    document.documentElement.setAttribute('data-own-font', 'loading')
    onTestFinished(() => document.documentElement.removeAttribute('data-own-font'))
    expect(getComputedStyle(line()).visibility).toBe('hidden')
    article().blur()
    article().focus()
    expect(document.activeElement).toBe(article())
    document.documentElement.removeAttribute('data-own-font')

    const before = lineWidth()
    find()
    await vi.waitFor(() => expect(Math.abs(lineWidth() - before), 'the font swaps in').toBeGreaterThan(5))
  })

  it('breaks a long file name in its tile, and no built-in font’s name', async () => {
    withAppCss()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await document.fonts.load('14px "OpenDyslexic"')
    await fontOnDevice.store().save('regular', await fontFile('static', `${'m'.repeat(60)}.woff`))
    await mountReader({ content: longEssays })
    await settingsButton('desktop').click()
    await expect.element(settingsDialog).toBeVisible()
    const tiles = settingsDialog.getByRole('radiogroup', { name: 'Font', exact: true })
    const nameBox = tiles.getByText('OpenDyslexic', { exact: true }).element()
    const lineHeight = Number.parseFloat(getComputedStyle(nameBox).lineHeight)
    expect(nameBox.getBoundingClientRect().height, 'one line').toBeLessThan(1.5 * lineHeight)
    const own = tiles.getByText('m'.repeat(60), { exact: true }).element()
    const tile = own.closest('label')
    expect(own.getBoundingClientRect().width).toBeLessThanOrEqual(tile?.getBoundingClientRect().width ?? 0)
  })

  it('shows the built-in font when the file is gone, and says so in the settings', async () => {
    withAppCss()
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await document.fonts.load('19px "Literata Variable"')
    await keepFont()
    fontOnDevice.caches.caches.clear()
    await mountReader({ content: longEssays })
    await vi.waitFor(() => expect(getComputedStyle(line()).visibility).toBe('visible'))
    expect(lineWidth()).toBeCloseTo(builtInWidth(), 1)
    await settingsButton('desktop').click()
    await expect
      .element(settingsDialog.getByText('Your font file is no longer on this device. Add it again.'))
      .toBeVisible()
  })
})

describe('Reader at the largest type size', () => {
  it.each([
    ['a chapter’s page', { at: '/read/essays/history', content: longEssays }],
    ['a printed page', { at: '/read/confessions/7', content: confessions }],
  ] as const)('keeps %s from scrolling sideways at 44px on a phone', async (_, book) => {
    withAppCss()
    await page.viewport(PHONE.width, PHONE.height)
    savePrefs({ fontSize: 44 })
    await mountReader(book)
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('44px')
    expect(Number.parseFloat(getComputedStyle(page.getByTestId('reader-page').element()).fontSize)).toBe(44)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
  })

  it.each([
    ['a chapter’s page', { at: '/read/essays/history', content: longEssays }],
    ['a printed page', { at: '/read/confessions/7', content: confessions }],
  ] as const)('keeps %s from scrolling sideways with the heaviest, widest text and margins too', async (_, book) => {
    withAppCss()
    await page.viewport(PHONE.width, PHONE.height)
    savePrefs({ fontSize: 44, weight: 'bold', letterSpacing: 'wider', wordSpacing: 'wider', margins: 'wide' })
    await mountReader(book)
    expect(Number.parseFloat(getComputedStyle(page.getByTestId('reader-page').element()).fontWeight)).toBe(600)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
  })
})

describe('Reader’s pictures', () => {
  it.each(SIZES)('opens a picture full size at %s width, and closes it again', async (_, { width, height }) => {
    await page.viewport(width, height)
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    const link = page.getByRole('link', { name: 'A map of Concord' })
    await link.click()
    const viewer = page.getByRole('dialog', { name: 'Concord in 1840' })
    await expect.element(viewer).toBeVisible()
    await expect.element(viewer.getByRole('img', { name: 'A map of Concord' })).toBeVisible()
    await viewer.getByRole('button', { name: 'Close picture' }).click()
    await expect.element(viewer).not.toBeInTheDocument()
    await expect.element(link).toHaveFocus()
  })

  it('closes the picture with Escape, and leaves the arrow keys to it while it’s open', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const router = await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    await page.getByRole('link', { name: 'A map of Concord' }).click()
    const viewer = page.getByRole('dialog', { name: 'Concord in 1840' })
    await expect.element(viewer).toBeVisible()
    await userEvent.keyboard('{ArrowLeft}')
    await userEvent.keyboard('{Escape}')
    await expect.element(viewer).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/read/essays/self-reliance')
  })

  it('has no accessibility problems with a picture open', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/self-reliance', content: longEssays })
    await page.getByRole('link', { name: 'A map of Concord' }).click()
    const viewer = page.getByRole('dialog', { name: 'Concord in 1840' })
    await expect.element(viewer.getByRole('img', { name: 'A map of Concord' })).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})

describe('Reader’s picture zoom', () => {
  /** The viewer is named by its caption, which one test makes long, as the tests above check. */
  const viewer = page.getByRole('dialog')
  const image = viewer.getByRole('img', { name: 'A survey of Walden Pond' })
  const status = page.getByTestId('reader-picture-zoom-status')
  const zoomIn = page.getByRole('button', { name: 'Zoom in on the picture' })
  const zoomOut = page.getByRole('button', { name: 'Zoom out of the picture' })
  const zoomBar = page.getByTestId('reader-picture-zoom')
  const width = () => image.element().getBoundingClientRect().width
  const shift = () => new DOMMatrix(getComputedStyle(image.element()).transform)
  const frameBox = () => page.getByTestId('reader-picture-frame').element().getBoundingClientRect()
  /** The level the survey shows at its actual size, 2000 pixels wide, from its fitted width. */
  const actualLevel = (fitted: number) => `Picture at ${Math.round((2000 / fitted) * 100)}%`

  /**
   * Opens the survey, a 2000 by 1500 picture, and waits for it to be fitted. At desktop size it is 640 high: 800 less
   * the area's 1rem of padding on top, 4.5rem for the zoom buttons below and 4.5rem for the caption.
   */
  async function openSurvey(size: { width: number; height: number } = DESKTOP, caption?: string) {
    withAppCss()
    await page.viewport(size.width, size.height)
    const router = await mountReader({ at: '/read/essays/self-reliance', content: surveyEssays(caption) })
    const link = page.getByRole('link', { name: 'A survey of Walden Pond' })
    await link.click()
    await expect.element(image).toBeVisible()
    await expect.poll(width).toBeGreaterThan(1)
    return { router, link, fitted: width() }
  }

  /** Waits for a frame, so React has drawn what the events before it did, before checking that nothing changed. */
  const drawn = () => new Promise((resolve) => requestAnimationFrame(resolve))

  /** A Safari gesture event on the picture, as a Mac's trackpad sends it. */
  function gesture(type: string, scale: number) {
    const frame = frameBox()
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { scale, clientX: frame.left + frame.width / 2, clientY: frame.top + frame.height / 2 })
    image.element().dispatchEvent(event)
    return event
  }

  /** A pointer event on the picture, as a finger or a mouse sends it. */
  function point(type: string, pointerId: number, clientX: number, clientY: number, pointerType = 'touch') {
    const event = new PointerEvent(type, {
      pointerId,
      pointerType,
      clientX,
      clientY,
      isPrimary: pointerId === 1,
      button: type === 'pointermove' ? -1 : 0,
      bubbles: true,
      cancelable: true,
    })
    image.element().dispatchEvent(event)
  }

  it('fits a large picture to the window, and zooms it with Zoom in, Zoom out and the level, announcing each', async () => {
    const { fitted } = await openSurvey()
    expect(fitted).toBeCloseTo((2000 * 640) / 1500, 0)
    await expect.element(status).toHaveTextContent('Picture at 100%')
    await expect.element(zoomOut).toHaveAttribute('aria-disabled', 'true')
    await zoomIn.click()
    await expect.poll(width).toBeCloseTo(fitted * 1.25, 0)
    await expect.element(status).toHaveTextContent('Picture at 125%')
    await zoomOut.click()
    await expect.poll(width).toBeCloseTo(fitted, 0)
    await zoomIn.click()
    await zoomIn.click()
    await page.getByRole('button', { name: '156%, fit the picture' }).click()
    await expect.poll(width).toBeCloseTo(fitted, 0)
    await expect.element(status).toHaveTextContent('Picture at 100%')
    for (let i = 0; i < 7; i++) await zoomIn.click()
    await expect.element(status).toHaveTextContent('Picture at 400%')
    await expect.element(zoomIn).toHaveAttribute('aria-disabled', 'true')
    expect(zoomIn.element().hasAttribute('disabled'), 'Zoom in stays focusable').toBe(false)
    expect(width()).toBeCloseTo(fitted * 4, 0)
  })

  it('zooms around the pointer with Ctrl and the wheel, and keeps the browser from zooming the page', async () => {
    const { fitted } = await openSurvey()
    const before = image.element().getBoundingClientRect()
    /** Chromium truncates a made-up mouse event's point to whole pixels. */
    const [clientX, clientY] = [Math.round(before.left + before.width / 4), Math.round(before.top + before.height / 4)]
    const wheel = new WheelEvent('wheel', {
      deltaY: -300 * Math.log(2),
      ctrlKey: true,
      clientX,
      clientY,
      bubbles: true,
      cancelable: true,
    })
    image.element().dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(true)
    await expect.poll(width).toBeCloseTo(fitted * 2, 0)
    /** The point of the picture under the pointer stays under it. */
    const after = image.element().getBoundingClientRect()
    expect((clientX - after.left) / after.width).toBeCloseTo((clientX - before.left) / before.width, 3)
    expect((clientY - after.top) / after.height).toBeCloseTo((clientY - before.top) / before.height, 3)
    await expect.element(status).toHaveTextContent('Picture at 200%')
  })

  it('zooms with two fingers moving apart around their midpoint, pans with one, and lifting it doesn’t toggle the zoom', async () => {
    const { fitted } = await openSurvey()
    const before = image.element().getBoundingClientRect()
    /** Chromium truncates a made-up pointer event's point to whole pixels. */
    const [middleX, middleY] = [Math.round(before.left + before.width / 4), Math.round(before.top + before.height / 3)]
    point('pointerdown', 1, middleX - 50, middleY)
    point('pointerdown', 2, middleX + 50, middleY)
    point('pointermove', 1, middleX - 150, middleY)
    point('pointermove', 2, middleX + 150, middleY)
    point('pointerup', 1, middleX - 150, middleY)
    point('pointerup', 2, middleX + 150, middleY)
    await expect.poll(width).toBeCloseTo(fitted * 3, 0)
    const after = image.element().getBoundingClientRect()
    expect((middleX - after.left) / after.width).toBeCloseTo((middleX - before.left) / before.width, 3)
    expect((middleY - after.top) / after.height).toBeCloseTo((middleY - before.top) / before.height, 3)
    const pinched = shift()
    point('pointerdown', 3, middleX, middleY)
    point('pointermove', 3, middleX - 40, middleY - 30)
    point('pointermove', 3, middleX - 100, middleY - 60)
    point('pointerup', 3, middleX - 100, middleY - 60)
    await expect.poll(() => shift().e).toBeCloseTo(pinched.e - 100, 0)
    expect(shift().f).toBeCloseTo(pinched.f - 60, 0)
    await drawn()
    expect(width()).toBeCloseTo(fitted * 3, 0)
  })

  it('drags on with the finger left after a pinch, without a jump or a toggle', async () => {
    const { fitted } = await openSurvey()
    const frame = frameBox()
    const [middleX, middleY] = [Math.round(frame.left + frame.width / 2), Math.round(frame.top + frame.height / 2)]
    point('pointerdown', 1, middleX - 50, middleY)
    point('pointerdown', 2, middleX + 50, middleY)
    point('pointermove', 2, middleX + 150, middleY)
    await expect.poll(width).toBeCloseTo(fitted * 2, 0)
    point('pointerup', 1, middleX - 50, middleY)
    const pinched = shift()
    point('pointermove', 2, middleX + 110, middleY - 30)
    await expect.poll(() => shift().e).toBeCloseTo(pinched.e - 40, 0)
    expect(shift().f).toBeCloseTo(pinched.f - 30, 0)
    point('pointerup', 2, middleX + 110, middleY - 30)
    await drawn()
    expect(width()).toBeCloseTo(fitted * 2, 0)
  })

  it('pinches on with two fingers when a third lifts', async () => {
    const { fitted } = await openSurvey()
    const frame = frameBox()
    const [middleX, middleY] = [Math.round(frame.left + frame.width / 2), Math.round(frame.top + frame.height / 2)]
    point('pointerdown', 1, middleX - 50, middleY)
    point('pointerdown', 2, middleX + 50, middleY)
    point('pointerdown', 3, middleX, middleY + 80)
    point('pointerup', 3, middleX, middleY + 80)
    point('pointermove', 1, middleX - 100, middleY)
    point('pointermove', 2, middleX + 100, middleY)
    await expect.poll(width).toBeCloseTo(fitted * 2, 0)
    point('pointerup', 1, middleX - 100, middleY)
    point('pointerup', 2, middleX + 100, middleY)
  })

  it('zooms with Safari’s trackpad gesture when no finger is down, cancelling it, and leaves it to the pinch otherwise', async () => {
    const { fitted } = await openSurvey()
    const frame = frameBox()
    point('pointerdown', 1, frame.left + 10, frame.top + 10)
    expect(gesture('gesturestart', 1).defaultPrevented).toBe(true)
    expect(gesture('gesturechange', 2).defaultPrevented).toBe(true)
    gesture('gestureend', 2)
    point('pointercancel', 1, frame.left + 10, frame.top + 10)
    await drawn()
    expect(width()).toBeCloseTo(fitted, 0)
    gesture('gesturestart', 1)
    gesture('gesturechange', 2)
    expect(gesture('gestureend', 2).defaultPrevented).toBe(true)
    await expect.poll(width).toBeCloseTo(fitted * 2, 0)
    await expect.element(status).toHaveTextContent('Picture at 200%')
  })

  it('keeps the zoom and the view’s place when the window is resized', async () => {
    const { fitted } = await openSurvey()
    await zoomIn.click()
    await zoomIn.click()
    await expect.poll(width).toBeCloseTo(fitted * 1.5625, 0)
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    await expect.poll(() => shift().f).toBeLessThan(0)
    const before = shift()
    /** 700 high leaves 540 for the picture, so it fits at 720 by 540. */
    await page.viewport(1000, 700)
    const refitted = 720
    await expect.poll(width).toBeCloseTo(refitted * 1.5625, 0)
    expect(shift().e).toBeCloseTo((before.e * refitted) / fitted, 0)
    expect(shift().f).toBeCloseTo((before.f * refitted) / fitted, 0)
    await expect.element(status).toHaveTextContent('Picture at 156%')
  })

  it('keeps the caption and the picture clear of the zoom buttons', async () => {
    await openSurvey()
    const caption = viewer.getByText('Walden in 1846').element().getBoundingClientRect()
    expect(frameBox().bottom).toBeLessThanOrEqual(caption.top)
    expect(caption.bottom).toBeLessThanOrEqual(zoomBar.element().getBoundingClientRect().top)
  })

  it('leaves a long caption its room, so the picture isn’t clipped', async () => {
    await openSurvey(DESKTOP, LONG_CAPTION)
    const caption = viewer.getByText(LONG_CAPTION).element().getBoundingClientRect()
    expect(caption.height, 'several lines').toBeGreaterThan(100)
    const frame = frameBox()
    expect(frame.top).toBeGreaterThanOrEqual(16)
    expect(frame.bottom).toBeLessThanOrEqual(caption.top)
    expect(caption.bottom).toBeLessThanOrEqual(zoomBar.element().getBoundingClientRect().top)
  })

  it('pans with a mouse drag while zoomed, without the click toggling the zoom', async () => {
    const { fitted } = await openSurvey()
    await zoomIn.click()
    await zoomIn.click()
    await expect.poll(width).toBeCloseTo(fitted * 1.5625, 0)
    const frame = page.getByTestId('reader-picture-frame').element().getBoundingClientRect()
    const [middleX, middleY] = [frame.left + frame.width / 2, frame.top + frame.height / 2]
    const start = shift()
    point('pointerdown', 1, middleX, middleY, 'mouse')
    point('pointermove', 1, middleX + 30, middleY + 20, 'mouse')
    point('pointerup', 1, middleX + 30, middleY + 20, 'mouse')
    await expect.poll(() => shift().e).toBeCloseTo(start.e + 30, 0)
    await drawn()
    expect(width()).toBeCloseTo(fitted * 1.5625, 0)
  })

  it('keeps a zoom made during a drag', async () => {
    const { fitted } = await openSurvey()
    await zoomIn.click()
    const frame = frameBox()
    const [middleX, middleY] = [frame.left + frame.width / 2, frame.top + frame.height / 2]
    point('pointerdown', 1, middleX, middleY, 'mouse')
    point('pointermove', 1, middleX + 10, middleY, 'mouse')
    await userEvent.keyboard('+')
    await expect.poll(width).toBeCloseTo(fitted * 1.5625, 0)
    point('pointermove', 1, middleX + 20, middleY, 'mouse')
    point('pointerup', 1, middleX + 20, middleY, 'mouse')
    await drawn()
    expect(width()).toBeCloseTo(fitted * 1.5625, 0)
  })

  it('stays open when a drag from the picture ends over the backdrop, as a browser may send its click there', async () => {
    await openSurvey()
    const frame = frameBox()
    const backdrop = page.getByTestId('reader-picture-frame').element().parentElement
    if (!backdrop) throw new Error('No backdrop around the picture')
    point('pointerdown', 1, frame.left + 20, frame.top + 20, 'mouse')
    point('pointermove', 1, frame.left - 10, frame.top + 20, 'mouse')
    point('pointerup', 1, frame.left - 10, frame.top + 20, 'mouse')
    backdrop.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: frame.left - 10, clientY: frame.top + 20 }),
    )
    await expect.element(viewer).toBeVisible()
  })

  it('toggles between fit and actual size with a click', async () => {
    const { fitted } = await openSurvey()
    await image.click()
    await expect.poll(width).toBeCloseTo(2000, 0)
    await expect.element(status).toHaveTextContent(actualLevel(fitted))
    await image.click()
    await expect.poll(width).toBeCloseTo(fitted, 0)
  })

  it('zooms with + - and 0 and pans with the arrows, and the page behind doesn’t turn', async () => {
    const { router, fitted } = await openSurvey()
    const reached: string[] = []
    const listen = (event: KeyboardEvent) => reached.push(event.key)
    document.addEventListener('keydown', listen)
    onTestFinished(() => document.removeEventListener('keydown', listen))
    await userEvent.keyboard('+')
    await expect.poll(width).toBeCloseTo(fitted * 1.25, 0)
    await userEvent.keyboard('=')
    await expect.poll(width).toBeCloseTo(fitted * 1.5625, 0)
    await userEvent.keyboard('-')
    await expect.poll(width).toBeCloseTo(fitted * 1.25, 0)
    const before = shift()
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(() => shift().e).toBeLessThan(before.e)
    await userEvent.keyboard('{ArrowDown}')
    await expect.poll(() => shift().f).toBeLessThan(before.f)
    await userEvent.keyboard('0')
    await expect.poll(width).toBeCloseTo(fitted, 0)
    await userEvent.keyboard('{ArrowLeft}')
    await userEvent.keyboard('{ArrowRight}')
    expect(router.state.location.pathname).toBe('/read/essays/self-reliance')
    expect(reached, 'keys that reached the page behind').toEqual([])
  })

  it('hides the caption while zoomed in, and shows it again at fit', async () => {
    await openSurvey()
    const caption = viewer.getByText('Walden in 1846')
    await expect.element(caption).toBeVisible()
    await zoomIn.click()
    await expect.element(caption).not.toBeVisible()
    await page.getByRole('button', { name: '125%, fit the picture' }).click()
    await expect.element(caption).toBeVisible()
  })

  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['Close', () => page.getByRole('button', { name: 'Close picture' }).click()],
  ])('closes a zoomed picture with %s and gives focus back to its link', async (_, close) => {
    const { link } = await openSurvey()
    await zoomIn.click()
    await expect.element(status).toHaveTextContent('Picture at 125%')
    await close()
    await expect.element(viewer).not.toBeInTheDocument()
    await expect.element(link).toHaveFocus()
  })

  it('closes on a click on the backdrop outside the picture, but not on the picture', async () => {
    const { fitted } = await openSurvey()
    const frame = frameBox()
    await image.click()
    await expect.element(status).toHaveTextContent(actualLevel(fitted))
    await expect.element(viewer).toBeVisible()
    await image.click()
    await expect.element(status).toHaveTextContent('Picture at 100%')
    await userEvent.click(page.getByTestId('reader-picture-viewer'), { position: { x: 4, y: frame.top + 10 } })
    await expect.element(viewer).not.toBeInTheDocument()
  })

  it('opens each picture at fit', async () => {
    const { link } = await openSurvey()
    await zoomIn.click()
    await expect.element(status).toHaveTextContent('Picture at 125%')
    await userEvent.keyboard('{Escape}')
    await link.click()
    await expect.element(status).toHaveTextContent('Picture at 100%')
  })

  it.each(SIZES)('has no accessibility problems at %s width, at fit and zoomed', async (_, size) => {
    await openSurvey(size)
    /**
     * The viewer is a modal dialog, so the page behind it is inert. axe's target-size rule still measures the page's
     * buttons, such as the bookmark ribbon under Close on a phone, so the check is of the dialog alone.
     */
    const dialog = viewer.element()
    await expectNoAxeViolations(dialog)
    await zoomIn.click()
    await expect.element(status).toHaveTextContent('Picture at 125%')
    await expectNoAxeViolations(dialog)
  })
})

describe('Reader’s links between chapters', () => {
  /** An imported book whose second chapter links back to the first, as a list of questions links to its answers. */
  const linked: ChapterBook = {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      { id: 'ch_1', slug: 'history', title: 'History', pages: ['<p>History page 1.</p>'] },
      {
        id: 'ch_2',
        slug: 'self-reliance',
        title: 'Self-Reliance',
        pages: ['<p>Self-Reliance page 1. <a data-chapter="1">Back to History</a></p>'],
      },
    ],
  }

  it.each(SIZES)('opens the chapter a link in the text leads to, at %s width', async (_, { width, height }) => {
    await page.viewport(width, height)
    const router = await mountReader({ at: '/read/essays/self-reliance', content: linked })
    await page.getByRole('link', { name: 'Back to History' }).click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible()
    await expect.element(page.getByText('History page 1.')).toBeVisible()
    expect(router.state.location.pathname).toBe('/read/essays/history')
  })
})

describe('Reader’s notes in an imported book', () => {
  const noted: ChapterBook = {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      {
        id: 'ch_1',
        slug: 'history',
        title: 'History',
        pages: [
          '<p>There is one mind<sup class="note-ref"><button type="button" data-note="1" aria-label="Note 7">7</button></sup> common to all.</p>' +
            '<aside class="notes" role="doc-endnotes"><ol><li data-note-body="1" data-mark="7"><p>Emerson wrote this in <em>1841</em>.</p></li></ol></aside>',
        ],
      },
    ],
  }

  it.each(SIZES)(
    'opens a note from its marker in the sheet at %s width, and closes it with Escape',
    async (_, { width, height }) => {
      await page.viewport(width, height)
      await mountReader({ content: noted })
      await page.getByRole('button', { name: 'Note 7' }).click()
      const sheet = page.getByRole('dialog', { name: 'Note' })
      await expect.element(sheet).toBeVisible()
      await expect.element(sheet.getByText('Emerson wrote this in 1841.')).toBeVisible()
      await expect.element(sheet.getByRole('emphasis')).toHaveTextContent('1841')
      await userEvent.keyboard('{Escape}')
      await expect.element(sheet).not.toBeInTheDocument()
    },
  )
})

describe('Reader’s printed pages', () => {
  const at = '/read/confessions/7'

  it('draws the page’s headings, emphasis, Arabic and page number', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at, content: confessions })
    await expect.element(page.getByRole('heading', { level: 2, name: 'On Seeking' })).toBeVisible()
    await expect.element(page.getByRole('heading', { level: 3, name: 'The First Doubt' })).toBeVisible()
    const arabic = page.getByText('بسم الله')
    await expect.element(arabic).toHaveAttribute('lang', 'ar')
    await expect.element(arabic).toHaveAttribute('dir', 'rtl')
    await expect.element(page.getByTestId('reader-page-number')).toHaveTextContent('Page 7')
    expect(page.getByRole('button', { name: 'kalam' }).element().querySelector('em')).not.toBeNull()
    expect(page.getByRole('button', { name: 'falsafa' }).element().querySelector('strong')).not.toBeNull()
  })

  it('shows a word’s meaning when it’s pressed, and hides it when it’s pressed again', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at, content: confessions })
    const kalam = page.getByRole('button', { name: 'kalam' })
    await kalam.click()
    const meaning = page.getByRole('tooltip')
    await expect.element(meaning).toHaveTextContent('Scholastic theology')
    await expect.element(kalam).toHaveAttribute('aria-expanded', 'true')
    await expect.element(kalam).toHaveAccessibleDescription('Scholastic theology')
    await kalam.click()
    await expect.element(meaning).not.toBeInTheDocument()
    await expect.element(kalam).toHaveAttribute('aria-expanded', 'false')
  })

  it('moves the meaning to the word pressed next', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at, content: confessions })
    await page.getByRole('button', { name: 'kalam' }).click()
    await page.getByRole('button', { name: 'falsafa' }).click()
    await expect.element(page.getByRole('tooltip')).toHaveTextContent('Philosophy')
    await expect.element(page.getByRole('button', { name: 'kalam' })).toHaveAttribute('aria-expanded', 'false')
  })

  it.each([
    ['Escape is pressed', () => userEvent.keyboard('{Escape}')],
    ['the reader presses elsewhere', () => page.getByRole('heading', { name: 'On Seeking' }).click()],
    ['the window is resized', () => page.viewport(DESKTOP.width - 100, DESKTOP.height)],
  ])('hides a word’s meaning when %s', async (_, act) => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at, content: confessions })
    await page.getByRole('button', { name: 'kalam' }).click()
    await expect.element(page.getByRole('tooltip')).toBeVisible()
    await act()
    await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument()
  })

  it('opens a footnote from its mark in the text, and from the list below the page', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ at, content: confessions })
    const footnotes = page.getByRole('complementary', { name: 'Footnotes' })
    await expect.element(footnotes).toBeVisible()
    await page.getByRole('button', { name: 'Footnote 1' }).click()
    const sheet = page.getByRole('dialog', { name: 'Footnote' })
    await expect.element(sheet).toBeVisible()
    await expect.element(sheet.getByText('Kalam is the study of belief through reason.')).toBeVisible()
    await expect.element(sheet.getByRole('button', { name: 'Close' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(sheet).not.toBeInTheDocument()
    await footnotes.getByRole('button', { name: /Kalam is the study/ }).click()
    await expect.element(sheet).toBeVisible()
  })

  it('sets a footnote’s sheet in a right-to-left book as its page is set, with no space between letters', async () => {
    withAppCss()
    savePrefs({ letterSpacing: 'wider', wordSpacing: 'wider' })
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ at, content: confessions, language: 'he' })
    await page.getByTestId('reader-footnote-ref').click()
    const note = page
      .getByRole('dialog', { name: 'Footnote' })
      .getByText('Kalam is the study of belief through reason.')
    await expect.element(note).toBeVisible()
    const set = getComputedStyle(note.element())
    expect(set.direction).toBe('rtl')
    expect(set.letterSpacing).toBe('normal')
    expect(Number.parseFloat(set.wordSpacing)).toBeGreaterThan(0)
    expect(note.element().closest('[lang]')?.getAttribute('lang')).toBe('he')
  })

  it('has no accessibility problems with a footnote open', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ at, content: confessions })
    await page.getByRole('button', { name: 'Footnote 1' }).click()
    const sheet = page.getByRole('dialog', { name: 'Footnote' })
    await expect.element(sheet.getByText('Kalam is the study of belief through reason.')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  it('hides the meaning shown on a page when the reader turns to the next', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at, content: confessions })
    await page.getByRole('button', { name: 'kalam' }).click()
    await expect.element(page.getByRole('tooltip')).toBeVisible()
    await nextLink.click()
    await expect.element(words('Page eight.')).toBeVisible()
    await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument()
  })
})

describe('Reader’s highlights and bookmarks tabs for a reader who isn’t signed in', () => {
  it('asks the reader to sign in to keep highlights, and comes back to this page after', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/history/2' })
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await panel.getByRole('tab', { name: /Highlights/ }).click()
    await expect.element(panel.getByText('Sign in to highlight passages and keep notes on this book.')).toBeVisible()
    const signIn = panel.getByRole('link', { name: 'Sign in' })
    await expect.element(signIn).toHaveAttribute('href', '/login?next=%2Fread%2Fessays%2Fhistory%2F2')
  })

  it('says highlights and bookmarks come back with the connection when the reader is offline', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ offline: true })
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await panel.getByRole('tab', { name: /Highlights/ }).click()
    await expect.element(panel.getByText('Highlights show here when you’re back online.')).toBeVisible()
    await panel.getByRole('tab', { name: /Bookmarks/ }).click()
    await expect.element(panel.getByText('Bookmarks show here when you’re back online.')).toBeVisible()
    await expect.element(page.getByText('Offline', { exact: true }).first()).toBeVisible()
  })
})

describe('Reader’s X-Ray tab', () => {
  it('sits beside Bookmarks, and asks a reader who isn’t signed in to sign in', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ at: '/read/essays/history/2' })
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await expect
      .poll(() =>
        panel
          .getByRole('tab')
          .elements()
          .map((tab) => tab.getAttribute('data-key')),
      )
      .toEqual(['contents', 'highlights', 'bookmarks', 'xray'])
    await panel.getByRole('tab', { name: /X-Ray/ }).click()
    await expect.element(panel.getByText('Sign in to build an X-Ray of this book.')).toBeVisible()
  })

  it('is hidden offline, where it can’t be built or loaded', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ offline: true })
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await expect.element(panel.getByRole('tab', { name: /Bookmarks/ })).toBeVisible()
    await expect.element(panel.getByRole('tab', { name: /X-Ray/ })).not.toBeInTheDocument()
  })
})

/** Selects `phrase` on the page, as a reader would by dragging over it. */
const select = (phrase: string) => selectPhrase(document.querySelector('[data-highlight-root]'), phrase)

/** Browser tests load no CSS, so a popover sits off-screen: its controls are pressed through the DOM. */
const press = (locator: ReturnType<typeof page.getByTestId>) => (locator.element() as HTMLElement).click()

/** Signed out, Ask asks the reader to sign in rather than taking the passage, so these check where Ask opens. */
describe('Reader’s actions on a selected passage, signed out', () => {
  it('opens Ask as a sheet at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ content: longEssays })
    select(passage)
    await page.getByRole('button', { name: 'Ask about this', exact: true }).click()
    await expect.element(askSheet).toBeVisible()
    expect(askState()).toBe('closed')
  })

  it('docks Ask beside the page for Explain at desktop width', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays })
    select(passage)
    await page.getByRole('button', { name: 'Explain', exact: true }).click()
    await vi.waitFor(() => expect(askState()).toBe('open'))
    await expect.element(askPanel).toBeInTheDocument()
    await expect.element(askSheet).not.toBeInTheDocument()
  })

  it('keeps the docked Ask open when it’s open already', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ askOpen: true })
    await mountReader({ content: longEssays })
    await vi.waitFor(() => expect(askState()).toBe('open'))
    select(passage)
    await page.getByRole('button', { name: 'Ask about this', exact: true }).click()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(askState()).toBe('open')
  })

  it.each(SIZES)('opens the highlights tab to sign in on Highlight at %s width', async (size, { width, height }) => {
    await page.viewport(width, height)
    await mountReader({ content: longEssays })
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    const where = size === 'phone' ? contentsDrawer : page.getByRole('complementary', { name: 'Book contents panel' })
    await expect.element(where.getByRole('tab', { name: /Highlights/ })).toHaveAttribute('aria-selected', 'true')
    await expect.element(where.getByRole('link', { name: 'Sign in' })).toBeVisible()
  })
})

describe('Reader offline, with the book’s highlights and bookmarks kept on this device', () => {
  /** The long essays downloaded here, with Ada's highlights and bookmarks kept with them, and nothing queued. */
  async function keepOffline() {
    const copy = catalogueCopy({ content: longEssays })
    await (await caches.open(BOOKS_CACHE)).put(offlineBookUrl('essays'), Response.json(copy))
    await saveMarks({ account: 'ada', book: 'essays', highlights: [], bookmarks: [] })
  }

  async function forgetOffline() {
    await caches.delete(BOOKS_CACHE)
    await caches.delete(MARKS_CACHE)
    pendingChanges.forget()
  }

  beforeEach(async () => {
    await forgetOffline()
    CSS.highlights.clear()
    await page.viewport(DESKTOP.width, DESKTOP.height)
  })
  /** The book search reads a downloaded copy before the server, so no copy may outlive its test. */
  afterEach(forgetOffline)

  const queued = () => JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')?.changes ?? []

  it('offers Highlight on a selection, and not Ask, Explain or Look up, which need the connection', async () => {
    await keepOffline()
    await mountReader({ content: longEssays, offline: true, offlineAccount: 'ada' })
    select(passage)
    await expect.element(page.getByRole('button', { name: 'Highlight', exact: true })).toBeVisible()
    await expect.element(page.getByTestId('selection-ask')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('selection-explain')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('selection-look-up')).not.toBeInTheDocument()
  })

  it('paints a new highlight on the page at once and keeps it in the queue', async () => {
    await keepOffline()
    await mountReader({ content: longEssays, offline: true, offlineAccount: 'ada' })
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow')?.size).toBe(1))
    await vi.waitFor(() => expect(queued()).toMatchObject([{ kind: 'highlight-create', view: { text: passage } }]))
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await panel.getByRole('tab', { name: /Highlights/ }).click()
    await expect.element(panel.getByText('Offline. Changes are saved when you’re back online.')).toBeVisible()
    await expect.element(panel.getByText(passage)).toBeVisible()
  })

  it('toggles a bookmark on the page with the ribbon, and lists it with a line saying it is saved later', async () => {
    await keepOffline()
    await mountReader({ content: longEssays, offline: true, offlineAccount: 'ada' })
    const ribbon = page.getByRole('button', { name: 'Bookmark this page' })
    await expect.element(ribbon).toBeEnabled()
    await ribbon.click()
    await expect.element(ribbon).toHaveAttribute('aria-pressed', 'true')
    await vi.waitFor(() => expect(queued()).toMatchObject([{ kind: 'bookmark-create', book: 'essays' }]))
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await panel.getByRole('tab', { name: /Bookmarks/ }).click()
    await expect.element(panel.getByText('Offline. Changes are saved when you’re back online.')).toBeVisible()
    await ribbon.click()
    await expect.element(ribbon).toHaveAttribute('aria-pressed', 'false')
    await vi.waitFor(() => expect(queued()).toEqual([]))
  })

  it('lets the highlight’s popover recolour and delete it, without Ask or Explain', async () => {
    await keepOffline()
    await mountReader({ content: longEssays, offline: true, offlineAccount: 'ada' })
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow')?.size).toBe(1))
    await vi.waitFor(() => expect(queued()).toHaveLength(1))
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    const popover = page.getByTestId('highlight-popover')
    await expect.element(popover).toBeVisible()
    await expect.element(page.getByTestId('highlight-popover-ask')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('highlight-popover-explain')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('highlight-popover-share-image')).not.toBeInTheDocument()
    press(popover.getByTitle('Green'))
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    await vi.waitFor(() => expect(queued()).toMatchObject([{ kind: 'highlight-create', view: { color: 'green' } }]))
    press(page.getByRole('radio', { name: 'Strikethrough' }))
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green-strikethrough')?.size).toBe(1))
    await vi.waitFor(() =>
      expect(queued()).toMatchObject([
        { kind: 'highlight-create', request: { style: 'strikethrough' }, view: { style: 'strikethrough' } },
      ]),
    )
    press(page.getByTestId('highlight-popover-delete'))
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green-strikethrough')?.size ?? 0).toBe(0))
    await vi.waitFor(() => expect(queued()).toEqual([]))
  })

  it('shows neither without a snapshot of this account’s, as before', async () => {
    await mountReader({ content: longEssays, offline: true, offlineAccount: null })
    await expect.element(page.getByRole('button', { name: 'Bookmark this page' })).not.toBeInTheDocument()
    select(passage)
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect.element(page.getByTestId('selection-toolbar')).not.toBeInTheDocument()
  })
})

describe('Reader’s bookmark ribbon for a reader who isn’t signed in', () => {
  it('opens the bookmarks tab in the Contents drawer at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await page.getByRole('button', { name: 'Bookmark this page' }).click()
    await expect.element(contentsDrawer).toBeVisible()
    await expect
      .element(contentsDrawer.getByRole('tab', { name: /Bookmarks/ }))
      .toHaveAttribute('aria-selected', 'true')
  })

  it('brings back a hidden contents panel on its bookmarks tab at desktop width', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    const sidebar = () => document.documentElement.getAttribute('data-reader-sidebar')
    await page.getByRole('button', { name: 'Hide contents panel' }).click()
    await vi.waitFor(() => expect(sidebar()).toBe('hidden'))
    await page.getByRole('button', { name: 'Bookmark this page' }).click()
    await vi.waitFor(() => expect(sidebar()).toBe('shown'))
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await expect.element(panel.getByRole('tab', { name: /Bookmarks/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('brings back a hidden contents panel on its contents tab from the Contents button at desktop width', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    const sidebar = () => document.documentElement.getAttribute('data-reader-sidebar')
    const panel = page.getByRole('complementary', { name: 'Book contents panel' })
    await panel.getByRole('tab', { name: /Bookmarks/ }).click()
    await page.getByRole('button', { name: 'Hide contents panel' }).click()
    await vi.waitFor(() => expect(sidebar()).toBe('hidden'))
    /** The desktop's Contents button has the same name as the phone bar's, which CSS hides at this width. */
    const showContents = page.getByTestId('reader-show-contents')
    await expect.element(showContents).toHaveRole('button')
    await expect.element(showContents).toHaveAccessibleName('Contents')
    await showContents.click()
    await vi.waitFor(() => expect(sidebar()).toBe('shown'))
    await expect.element(panel.getByRole('tab', { name: 'Contents' })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('Reader’s Share button', () => {
  /** Puts `share` on the page's `navigator`, as a phone's browser has it, or takes it away, until the test ends. */
  function browserShare(share: ((data: ShareData) => Promise<void>) | undefined) {
    const own = Object.getOwnPropertyDescriptor(navigator, 'share')
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true })
    onTestFinished(() => {
      if (own) Object.defineProperty(navigator, 'share', own)
      else Reflect.deleteProperty(navigator, 'share')
    })
  }
  const shareButton = (size: 'phone' | 'desktop') => {
    /** The phone bar's Share comes first, the desktop bar's last; CSS shows one of them at each width. */
    const buttons = page.getByRole('button', { name: 'Share', exact: true })
    return size === 'phone' ? buttons.first() : buttons.last()
  }

  it('hands the page’s address to the phone’s share sheet', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const share = vi.fn(async (_data: ShareData) => {})
    browserShare(share)
    await mountReader({ at: '/read/essays/history/2' })
    await shareButton('phone').click()
    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: 'Essays · History',
      url: `${window.location.origin}/read/essays/history/2`,
    })
  })

  it('says nothing when the reader closes the share sheet', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    browserShare(async () => {
      throw new DOMException('Share canceled', 'AbortError')
    })
    const copy = vi.spyOn(navigator.clipboard, 'writeText')
    await mountReader()
    await shareButton('phone').click()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(copy).not.toHaveBeenCalled()
    await expect.element(page.getByRole('status').filter({ hasText: 'Link copied' })).not.toBeInTheDocument()
  })

  it('copies the address where there’s no share sheet, and says so', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    browserShare(undefined)
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await mountReader()
    await shareButton('desktop').click()
    await expect.element(page.getByRole('status').filter({ hasText: 'Link copied' })).toBeVisible()
    expect(copy).toHaveBeenCalledExactlyOnceWith(`${window.location.origin}/read/essays/history`)
  })

  it('shows the address when it can’t be copied either', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    browserShare(undefined)
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'))
    await mountReader()
    await shareButton('desktop').click()
    await expect
      .element(page.getByRole('status').filter({ hasText: `${window.location.origin}/read/essays/history` }))
      .toBeVisible()
  })
})

describe('Reader’s fullscreen', () => {
  beforeEach(() => {
    sessionStorage.removeItem('reader-fullscreen')
  })
  const fullscreen = () => document.documentElement.getAttribute('data-reader-fullscreen')
  const exit = page.getByRole('button', { name: 'Exit fullscreen' })

  it('hides the menus when the reader goes fullscreen, and brings them back on Exit fullscreen', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    /** The phone bar's button comes first and the desktop's last, with the same name; CSS shows one at each width. */
    await page.getByRole('button', { name: 'Read fullscreen' }).last().click()
    await expect.element(exit).toBeVisible()
    expect(fullscreen()).toBe('on')
    await exit.click()
    await expect.element(exit).not.toBeInTheDocument()
    expect(fullscreen()).toBeNull()
  })

  it('stays fullscreen on the next page the reader opens in this tab', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    sessionStorage.setItem('reader-fullscreen', 'on')
    await mountReader()
    await expect.element(exit).toBeVisible()
    expect(fullscreen()).toBe('on')
  })

  it('brings the menus back when the browser leaves fullscreen on its own, as on Escape', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    sessionStorage.setItem('reader-fullscreen', 'on')
    await mountReader()
    await expect.element(exit).toBeVisible()
    document.dispatchEvent(new Event('fullscreenchange'))
    await expect.element(exit).not.toBeInTheDocument()
    expect(sessionStorage.getItem('reader-fullscreen')).toBeNull()
  })
})

describe('Reader’s handwritten notes, signed in', () => {
  const notesButtons = page.getByTestId('reader-notes')
  /** The phone bar's Notes button comes first on the page, and the desktop's floating one after it. */
  const phoneNotesButton = notesButtons.first()
  const desktopNotesButton = notesButtons.last()
  const notesPanel = page.getByRole('complementary', { name: 'Handwritten notes' })
  const notesSheet = page.getByRole('dialog', { name: 'Handwritten notes' })

  const linkOn = (pageHref: string, title: string): NoteLinkView => ({
    noteId: '6f1c0000-0000-4000-8000-000000000001',
    title,
    revision: 1,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    book: { slug: 'essays', title: 'Essays' },
    kind: 'page',
    highlightId: null,
    passage: 'History page 1',
    status: 'ok',
    strip: null,
    place: {
      chapterIndex: 0,
      chapterTitle: 'History',
      chapter: 'history',
      page: 1,
      pageHref,
      label: 'Ch. 1',
      position: 0,
    },
  })

  beforeEach(() => {
    for (const load of [
      account.getAudioBookmarks,
      account.getBookBookmarks,
      account.getBookHighlights,
      account.getReadingPlace,
      account.getSpeechVoices,
      account.getAskSetup,
    ])
      load.mockRejectedValue(new Error('Not needed here'))
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
  })

  it('offers Notes to a signed-in reader, and loads the book’s notes', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ signedIn: true })
    await expect.element(desktopNotesButton).toBeVisible()
    expect(account.getBookNoteLinks).toHaveBeenCalledWith({ data: { book: 'essays' } })
  })

  it.each([
    ['signed out', { signedIn: false }],
    ['reading an offline copy', { signedIn: true, offline: true, offlineAccount: 'ada' }],
  ])('offers no Notes to a reader %s', async (_, options) => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader(options)
    expect(notesButtons.query()).toBeNull()
    expect(account.getBookNoteLinks).not.toHaveBeenCalled()
  })

  it('offers no Notes while the browser is offline', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await mountReader({ signedIn: true })
    expect(notesButtons.query()).toBeNull()
  })

  it('shows a dot on Notes when this page has notes', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      links: [linkOn('/read/essays/history', 'Here')],
      pageColor: 'auto',
    })
    await mountReader({ signedIn: true })
    await expect.element(desktopNotesButton.getByTestId('reader-notes-dot')).toBeInTheDocument()
    await expect.element(desktopNotesButton).toHaveAccessibleName('Handwritten notes, some on this page')
  })

  it('shows no dot when only other pages have notes', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      pageColor: 'auto',
      links: [linkOn('/read/essays/self-reliance', 'Later')],
    })
    await mountReader({ signedIn: true })
    await expect.poll(() => account.getBookNoteLinks.mock.calls.length).toBe(1)
    await expect.element(desktopNotesButton).toHaveAccessibleName('Handwritten notes')
    expect(desktopNotesButton.getByTestId('reader-notes-dot').query()).toBeNull()
  })

  it('docks the notes beside the page at desktop width, where Ask and Notes close each other', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      links: [linkOn('/read/essays/history', 'Here')],
      pageColor: 'auto',
    })
    await mountReader({ signedIn: true })
    await desktopNotesButton.click()
    await expect.element(notesPanel).toBeVisible()
    await expect.element(desktopNotesButton).toHaveAttribute('aria-expanded', 'true')
    await expect.element(notesPanel.getByRole('link', { name: 'Here' })).toBeVisible()
    await expect
      .element(notesPanel.getByTestId('reader-new-note'))
      .toHaveAttribute('href', '/account/notes/new?book=essays&chapter=history&page=1')
    await desktopAskButton.click()
    await vi.waitFor(() => expect(askState()).toBe('open'))
    await expect.element(notesPanel).not.toBeInTheDocument()
    await desktopNotesButton.click()
    await expect.element(notesPanel).toBeVisible()
    expect(askState()).toBe('closed')
    await notesPanel.getByRole('button', { name: 'Close handwritten notes' }).click()
    await expect.element(notesPanel).not.toBeInTheDocument()
    await expect.element(notesSheet).not.toBeInTheDocument()
  })

  /** Opens the note on this page in the docked panel, as a reader at desktop width does. */
  async function openNoteInPanel() {
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      links: [linkOn('/read/essays/history', 'Here')],
      pageColor: 'auto',
    })
    account.getNoteEditor.mockResolvedValue({
      kind: 'note',
      pageColor: 'auto',
      note: {
        id: '6f1c0000-0000-4000-8000-000000000001',
        title: 'Here',
        pages: [{ id: '6f1c0000-0000-4000-8000-000000000050', page: { version: 1, strokes: [] } }],
        revision: 1,
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        link: null,
      },
    })
    const router = await mountReader({ signedIn: true })
    await desktopNotesButton.click()
    await notesPanel.getByRole('link', { name: 'Here' }).click()
    await expect.element(notesPanel.getByRole('link', { name: 'Open full page' })).toBeInTheDocument()
    return router
  }

  it('keeps a note open in the panel as the pages turn', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const router = await openNoteInPanel()
    await router.navigate({ href: '/read/essays/history/2' })
    await expect.element(words('h2')).toBeVisible()
    await expect.element(notesPanel.getByRole('link', { name: 'Open full page' })).toBeInTheDocument()
    expect(account.getNoteEditor).toHaveBeenCalledTimes(1)
  })

  it('keeps a note open in the panel when the connection drops, and hides Notes until it is back', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await openNoteInPanel()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await expect.element(desktopNotesButton).not.toBeInTheDocument()
    await expect.element(notesPanel.getByRole('link', { name: 'Open full page' })).toBeInTheDocument()
    expect(account.getNoteEditor).toHaveBeenCalledTimes(1)
  })

  it('opens the notes in a sheet at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader({ signedIn: true })
    await phoneNotesButton.click()
    await expect.element(notesSheet).toBeVisible()
    await expect.element(notesSheet.getByTestId('notes-panel-none-here')).toBeVisible()
    expect(notesPanel.query()).toBeNull()
  })

  it('attaches a note there is to the page from the sheet at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const earlier = linkOn('/read/essays/history', 'Earlier')
    account.getNotesList.mockResolvedValue({
      kind: 'list',
      pageColor: 'auto',
      q: null,
      total: 1,
      notes: [{ ...earlier, id: earlier.noteId, pageCount: 1, book: null }],
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ revision: 1 }))
    await mountReader({ signedIn: true })
    await phoneNotesButton.click()
    press(notesSheet.getByRole('button', { name: 'Attach a note you have' }))
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [earlier], pageColor: 'auto' })
    const choice = notesSheet.getByRole('button', { name: 'Earlier' })
    await expect.element(choice).toBeInTheDocument()
    press(choice)
    await expect.element(notesSheet.getByRole('link', { name: 'Earlier' })).toBeVisible()
    const change = fetchSpy.mock.calls.find(([path]) => path === `/account/notes/${earlier.noteId}`)
    expect(JSON.parse(String(change?.[1]?.body))).toEqual({
      link: { book: 'essays', position: { chapter: 'history', page: 1 } },
    })
  })
})

describe('Reader’s tags from a highlight', () => {
  const HIGHLIGHT_ID = '7a1c0000-0000-4000-8000-000000000003'
  /** Paragraph 3 of the first page, after two paragraphs of 28 characters each. */
  const saved = savedHighlight(HIGHLIGHT_ID, passage, 56, ['stoicism'])

  beforeEach(() => {
    serveHighlights([saved])
  })

  it('opens the highlight’s tags in the Highlights tab from Edit tags in its popover', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, signedIn: true })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    const tags = page.getByTestId('highlight-popover-tags')
    await expect.element(tags).toHaveTextContent('Edit tags')
    press(tags)
    await expect.element(page.getByTestId('tags-input')).toHaveFocus()
    await expect.element(page.getByTestId('tags-input')).toHaveValue('stoicism')
  })

  it('shares the highlight as an image from its popover, titled for the book', async () => {
    const original = globalThis.fetch
    const card = new Response(new Uint8Array([137, 80, 78, 71]), {
      headers: { 'content-type': 'image/png', 'content-disposition': 'inline; filename="essays-quote.png"' },
    })
    const fetched = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input, init) =>
        String(input).startsWith('/account/highlights/image/') ? Promise.resolve(card) : original(input, init),
      )
    const share = vi.fn(async (_data: ShareData) => {})
    /** Chromium on Linux has no share sheet: the test gives the navigator one, and takes it away after. */
    Object.defineProperties(navigator, {
      canShare: { value: () => true, configurable: true },
      share: { value: share, configurable: true },
    })
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, 'canShare')
      Reflect.deleteProperty(navigator, 'share')
    })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, signedIn: true })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    const shareImage = page.getByTestId('highlight-popover-share-image')
    await expect.element(shareImage).toHaveTextContent('Share as image')
    press(shareImage)
    await vi.waitFor(() => expect(share).toHaveBeenCalledOnce())
    expect(fetched).toHaveBeenCalledWith(`/account/highlights/image/${HIGHLIGHT_ID}`)
    const [data] = share.mock.calls[0] ?? []
    expect(data?.title).toBe('Essays')
    expect(data?.files?.[0]?.name).toBe('essays-quote.png')
    await expect.element(page.getByTestId('highlight-popover')).not.toBeInTheDocument()
  })
})

describe('Reader’s handwritten notes from a highlight', () => {
  const HIGHLIGHT_ID = '7a1c0000-0000-4000-8000-000000000001'
  const NOTE_ID = '6f1c0000-0000-4000-8000-000000000001'
  /** Paragraph 3 of the first page, after two paragraphs of 28 characters each. */
  const saved = savedHighlight(HIGHLIGHT_ID, passage, 56)
  const drawnNote = page.getByTestId('highlight-popover-drawn-note')

  beforeEach(() => {
    serveHighlights([saved])
    account.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book: { slug: 'essays', title: 'Essays' } })
  })

  /** Opens the saved highlight's popover, as selecting it and pressing Highlight does. */
  async function openPopover() {
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    select(passage)
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()
    await expect.element(page.getByTestId('highlight-popover')).toBeVisible()
  }

  it('starts a note attached to the highlight in the panel beside the page at desktop width', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, signedIn: true })
    await openPopover()
    await expect.element(drawnNote).toHaveTextContent('Draw a note')
    press(drawnNote)
    const notesPanel = page.getByRole('complementary', { name: 'Handwritten notes' })
    await expect.element(notesPanel.getByTestId('note-link')).toHaveTextContent('New note on Essays')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async (_path, init) =>
        Response.json({ id: JSON.parse(String(init?.body)).id, revision: 1, existed: false }, { status: 201 }),
      )
      .mockImplementation(async () => Response.json({ revision: 2 }))
    /** Browser tests load no CSS, so the panel sits under the page, not beside it: it is scrolled to, as a reader would. */
    notesPanel.getByTestId('note-link').element().scrollIntoView()
    const notePage = notesPanel.getByRole('img', { name: 'Page 1 of 1' })
    await expect.element(notePage).toBeVisible()
    const target = notePage.element()
    const rect = target.getBoundingClientRect()
    for (const [type, across] of [
      ['pointerdown', 0.2],
      ['pointermove', 0.3],
      ['pointerup', 0.4],
    ] as const)
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 7,
          pointerType: 'pen',
          isPrimary: true,
          button: type === 'pointermove' ? -1 : 0,
          pressure: 0.6,
          clientX: rect.left + rect.width * across,
          clientY: rect.top + rect.height * 0.2,
        }),
      )
    const creates = () => fetchSpy.mock.calls.filter(([path]) => path === '/account/notes')
    await expect.poll(() => creates().length, { timeout: 3000 }).toBe(1)
    expect(JSON.parse(String(creates()[0]?.[1]?.body)).link).toEqual({ book: 'essays', highlight: HIGHLIGHT_ID })
  })

  it('opens the drawn note a highlight has on its own page at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      pageColor: 'auto',
      links: [
        {
          noteId: NOTE_ID,
          title: 'On history',
          revision: 2,
          createdAt: '2026-11-20T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
          book: { slug: 'essays', title: 'Essays' },
          kind: 'passage',
          highlightId: HIGHLIGHT_ID,
          passage,
          status: 'ok',
          strip: null,
          place: {
            chapterIndex: 0,
            chapterTitle: 'History',
            chapter: 'history',
            page: 1,
            pageHref: '/read/essays/history',
            label: 'Ch. 1',
            position: 0,
          },
        } satisfies NoteLinkView,
      ],
    })
    const router = await mountReader({ content: longEssays, signedIn: true })
    await openPopover()
    await expect.element(drawnNote).toHaveTextContent('Open drawn note')
    press(drawnNote)
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/account/notes/${NOTE_ID}`))
  })

  it('starts a note on the highlight on the new note page at phone width', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const router = await mountReader({ content: longEssays, signedIn: true })
    await openPopover()
    press(drawnNote)
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/account/notes/new'))
    expect(router.state.location.search).toEqual({ book: 'essays', highlight: HIGHLIGHT_ID })
  })
})

describe('Reader’s Look up, signed in', () => {
  const SAVE_URL = '/account/vocabulary/new'

  beforeEach(() => {
    for (const load of [
      account.getAudioBookmarks,
      account.getBookBookmarks,
      account.getBookHighlights,
      account.getReadingPlace,
      account.getSpeechVoices,
    ])
      load.mockRejectedValue(new Error('Not needed here'))
    account.getAskSetup.mockResolvedValue({
      signedIn: true,
      hasKey: false,
      keys: { anthropic: false, openai: false },
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      prompts: [],
      saveWords: true,
      keepAskHistory: false,
    })
  })

  it('saves a word at the page it was selected on, not the page in the address', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    keepBarsOnScreen()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const json = (body: unknown) => Response.json(body)
      if (input === '/account/lookup/word')
        return json({
          state: 'found',
          source: 'dictionary',
          term: 'paragraph',
          language: 'en',
          languageName: 'English',
          otherLanguage: false,
          senses: [{ partOfSpeech: 'Noun', definitions: [{ text: 'A passage of text.' }] }],
          url: 'https://en.wiktionary.org/wiki/paragraph',
        })
      return new Response('{}', { status: 404 })
    })
    const router = await mountReader({ content: longEssays, signedIn: true })
    await expect
      .poll(
        () => {
          window.scrollTo({ top: document.documentElement.scrollHeight })
          return router.state.location.pathname
        },
        { timeout: 5000 },
      )
      .toMatch(/^\/read\/essays\/history\/[23]$/)
    await expect.element(page.getByRole('article', { name: 'Page 1 of 3' })).toBeInTheDocument()

    select('paragraph')
    await page.getByRole('button', { name: 'Look up', exact: true }).click()

    const saves = () => fetchSpy.mock.calls.filter(([input]) => input === SAVE_URL)
    await expect.poll(() => saves().length).toBe(1)
    expect(JSON.parse(String(saves()[0]?.[1]?.body))).toMatchObject({
      term: 'paragraph',
      position: { chapter: 'history', page: 1 },
      sentence: 'History page 1, paragraph 1.',
    })
  })
})

/** The slug of the audiobook the essays are paired with. */
const AUDIO = 'my-audiobook'

/** Part `id` of the audiobook, read in the essays' chapter at `pageHref`, or in none. */
function episode(id: string, pageHref: string | null): PlayerEpisode {
  return {
    id,
    title: `Part ${id}`,
    number: Number(id),
    durationMs: 600_000,
    audioUrl: `/audio/${id}.mp3`,
    startMs: 0,
    pageHref,
  }
}

/** The audiobook paired with the essays, as the player plays it, in `episodes`. */
function recording(episodes: PlayerEpisode[]): AudiobookPlayer {
  return {
    book: { ...metaFor('essays'), slug: AUDIO, href: '/account/books/a', coverUrl: '/c.svg', image: null },
    episodes,
  }
}

const audioElement = () => page.getByTestId('audio-element').element() as HTMLAudioElement

describe('Reader’s Listen, for a book with a recording mapped to its chapters', () => {
  /** Credits, then two parts read in History; nothing is read in Self-Reliance. */
  const audio = recording([
    episode('1', null),
    episode('2', '/read/essays/history'),
    episode('3', '/read/essays/history'),
  ])
  const listenButtons = page.getByRole('button', { name: 'Listen', exact: true })

  let played: string[]
  beforeEach(() => {
    localStorage.clear()
    played = playAtOnce()
  })

  it('shows Listen in both toolbars on a chapter the recording reads, and not on one it doesn’t', async () => {
    const router = await mountReader({ audio })
    await expect.element(listenButtons.first()).toBeInTheDocument()
    expect(listenButtons.elements()).toHaveLength(2)
    await router.navigate({ href: '/read/essays/self-reliance' })
    await expect.element(words('s1')).toBeInTheDocument()
    expect(listenButtons.query()).toBeNull()
  })

  it('shows no Listen without a recording', async () => {
    await mountReader()
    await expect.element(words('h1')).toBeInTheDocument()
    expect(listenButtons.query()).toBeNull()
  })

  it('plays the chapter’s first part from its start when the listener hasn’t been in it', async () => {
    writeEpisode(localStorage, AUDIO, '1', 20_000, Date.now())
    await mountReader({ audio })
    await listenButtons.first().click()
    await expect.poll(() => played).toEqual(['/audio/2.mp3'])
    expect(audioElement().currentTime).toBe(0)
  })

  it('pauses this chapter’s audio while it plays, and plays it on from there', async () => {
    /** The stand-in audio fires play and pause but never leaves paused, which is how the player tells them apart. */
    let paused = true
    const track = (event: Event) => {
      paused = event.type === 'pause'
    }
    document.addEventListener('play', track, true)
    document.addEventListener('pause', track, true)
    onTestFinished(() => {
      document.removeEventListener('play', track, true)
      document.removeEventListener('pause', track, true)
    })
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused)
    await mountReader({ audio })
    await listenButtons.first().click()
    const pause = page.getByRole('button', { name: 'Pause listening', exact: true })
    await expect.element(pause.first()).toBeInTheDocument()
    await pause.first().click()
    await expect.element(listenButtons.first()).toBeInTheDocument()
    await listenButtons.first().click()
    await expect.element(pause.first()).toBeInTheDocument()
    expect(played).toEqual(['/audio/2.mp3', '/audio/2.mp3'])
  })

  it('plays from where the listener last was, when that is inside one of the chapter’s parts', async () => {
    writeEpisode(localStorage, AUDIO, '2', 20_000, Date.now() - 1000)
    writeEpisode(localStorage, AUDIO, '3', 45_000, Date.now())
    await mountReader({ audio })
    await listenButtons.first().click()
    await expect.poll(() => played).toEqual(['/audio/3.mp3'])
    await expect.poll(() => audioElement().currentTime).toBe(45)
  })
})

describe('Reader following the narrator to the next chapter', () => {
  /** The essays with a third chapter, so a reader can be somewhere neither playing chapter is. */
  const essays: ChapterBook = {
    ...chapterFixture,
    chapters: [...chapterFixture.chapters, { id: 'ch_3', slug: 'circles', title: 'Circles', pages: ['<p>c1</p>'] }],
  }
  /** History, then Circles: the narrator skips Self-Reliance. */
  const audio = recording([episode('1', '/read/essays/history'), episode('2', '/read/essays/circles')])
  const listen = page.getByRole('button', { name: 'Listen', exact: true }).first()
  const pathname = (router: Awaited<ReturnType<typeof mountReader>>) => router.state.location.pathname
  /** The first part plays to its end, and the player moves on to the next. */
  const narratorReachesNext = () => audioElement().dispatchEvent(new Event('ended'))

  let played: string[]
  beforeEach(() => {
    localStorage.clear()
    played = playAtOnce()
  })

  it('turns to the chapter the narrator reaches, while the reader is at the chapter that was playing', async () => {
    const router = await mountReader({ content: essays, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    await nextLink.click()
    await expect.element(words('h2')).toBeInTheDocument()
    narratorReachesNext()
    await expect.poll(() => played).toEqual(['/audio/1.mp3', '/audio/2.mp3'])
    await expect.element(words('c1')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/circles')
  })

  it.each([
    ['at once', 0],
    ['after the next chapter takes a while to load', 300],
  ])('keeps following from chapter to chapter, each shown %s', async (_, loadMs) => {
    const throughEvery = {
      ...audio,
      episodes: [
        episode('1', '/read/essays/history'),
        episode('2', '/read/essays/self-reliance'),
        episode('3', '/read/essays/circles'),
      ],
    }
    const router = await mountReader({ content: essays, audio: throughEvery, loadMs })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    narratorReachesNext()
    await expect.element(words('s1')).toBeInTheDocument()
    narratorReachesNext()
    await expect.poll(() => played).toEqual(['/audio/1.mp3', '/audio/2.mp3', '/audio/3.mp3'])
    await expect.element(words('c1')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/circles')
  })

  it('stays where the reader browsed to when the narrator reaches the next chapter', async () => {
    const router = await mountReader({ content: essays, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    await router.navigate({ href: '/read/essays/self-reliance' })
    await expect.element(words('s1')).toBeInTheDocument()
    narratorReachesNext()
    await expect.poll(() => played).toEqual(['/audio/1.mp3', '/audio/2.mp3'])
    expect(pathname(router)).toBe('/read/essays/self-reliance')
  })

  it('stops following once the reader leaves the chapter by hand, until Listen is pressed again', async () => {
    const router = await mountReader({ content: essays, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    await router.navigate({ href: '/read/essays/self-reliance' })
    await expect.element(words('s1')).toBeInTheDocument()
    await router.navigate({ href: '/read/essays/history' })
    await expect.element(words('h1')).toBeInTheDocument()
    narratorReachesNext()
    await expect.poll(() => played).toEqual(['/audio/1.mp3', '/audio/2.mp3'])
    expect(pathname(router)).toBe('/read/essays/history')
  })
})

describe('Reader’s recap offer, for a signed-in reader back after a week away', () => {
  const DAY = 24 * 60 * 60 * 1000
  const offer = page.getByTestId('recap-offer')
  const recapButton = page.getByTestId('recap-offer-go')

  /** The Ask requests the reader sent, as the body of each post to the book's Ask endpoint. */
  let asked: () => { question: string; action?: string }[]
  /** Settles the first question sent, which otherwise stays unanswered, as an answer still streaming does. */
  let answerFirst: () => void

  beforeEach(() => {
    for (const load of [
      account.getAudioBookmarks,
      account.getBookBookmarks,
      account.getBookHighlights,
      account.getSpeechVoices,
    ])
      load.mockRejectedValue(new Error('Not needed here'))
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
    account.getReadingPlace.mockResolvedValue({ state: 'ready', place: null })
    account.getAskSetup.mockResolvedValue({
      signedIn: true,
      hasKey: true,
      keys: { anthropic: true, openai: false, compatible: false },
      model: 'claude-sonnet-5-5',
      endpointModel: null,
      provider: 'anthropic',
      prompts: [],
      saveWords: false,
      keepAskHistory: false,
    })
    localStorage.setItem(
      'recent-reading',
      JSON.stringify([
        {
          bookSlug: 'essays',
          bookTitle: 'Essays',
          chapterTitle: 'History',
          href: '/read/essays/history/3',
          at: Date.now() - 8 * DAY,
        },
      ]),
    )
    /** The visit and this device's last read are kept per page load, so each test starts a new one. */
    resetVisits()
    onTestFinished(() => {
      localStorage.removeItem('recent-reading')
      localStorage.removeItem('recap-dismissed:essays')
      localStorage.removeItem('ask:essays')
      resetVisits()
    })
    const original = globalThis.fetch
    const unanswered = new Promise<Response>((resolve) => {
      answerFirst = () => resolve(Response.json({ error: 'failed' }, { status: 500 }))
    })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input, init) => (input === '/read/essays/ask' ? unanswered : original(input, init)))
    asked = () =>
      fetchSpy.mock.calls
        .filter(([input]) => input === '/read/essays/ask')
        .map(([, init]) => JSON.parse(String(init?.body)))
    onTestFinished(() => answerFirst())
  })

  it.each(SIZES)('opens Ask and asks for the recap once Recap is pressed, on a %s', async (size, viewport) => {
    await page.viewport(viewport.width, viewport.height)
    /** The offer promises the pages up to here, even to a reader who turned on the whole book for this book's Ask. */
    localStorage.setItem('ask:essays', JSON.stringify({ v: 1, wholeBook: true, turns: [] }))
    await mountReader({ content: longEssays, at: '/read/essays/self-reliance', signedIn: true })
    await expect.element(offer).toHaveTextContent('You last read this a week ago. Want a recap of the story so far?')
    expect(asked()).toEqual([])
    await recapButton.click()
    await expect.element(size === 'phone' ? askSheet : askPanel).toBeVisible()
    await expect.poll(() => asked().length).toBe(1)
    expect(asked()[0]).toMatchObject({ question: testI18n('en')._(RECAP_QUESTION), action: 'recap', wholeBook: false })
    await expect.element(offer).toBeEmptyDOMElement()
  })

  it('only opens Ask when it is already answering', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, at: '/read/essays/self-reliance', signedIn: true })
    await expect.element(recapButton).toBeVisible()
    await desktopAskButton.click()
    await page.getByTestId('ask-question-input').fill('Who is the speaker?')
    await page.getByTestId('ask-send').click()
    await expect.poll(() => asked().length).toBe(1)
    await desktopAskButton.click()
    await expect.element(desktopAskButton).toHaveAttribute('aria-expanded', 'false')

    await recapButton.click()
    await vi.waitFor(() => expect(askState()).toBe('open'))
    await expect.element(askPanel).toBeVisible()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(asked()).toEqual([expect.objectContaining({ question: 'Who is the speaker?' })])
  })
})

describe('Reader’s reading speed while the book is read aloud', () => {
  it('learns nothing from a page turned while read aloud plays', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: longEssays })
    onTestFinished(() => {
      speech.current = null
      vi.useRealTimers()
    })
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays })
    await page.getByRole('button', { name: 'Read aloud' }).first().click()
    await vi.waitFor(() => expect(speech.current?.said).toEqual(['Chapter 1. History.']))
    await expect.element(page.getByRole('button', { name: 'Pause reading' }).first()).toBeInTheDocument()
    /** A minute on the page's 150 words: a pace that would count, had the reader read it. */
    vi.setSystemTime(new Date('2026-12-01T10:01:00.000Z'))
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('History page 2, paragraph 1.')).toBeInTheDocument()
    expect(localStorage.getItem(SPEED_KEY)).toBeNull()
  })
})

describe('Reader’s reading speed from a page written on', () => {
  it.each([
    ['nothing from a page with a note written in its text', true],
    ['from one only read', false],
  ])('learns %s', async (_, writes) => {
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') })
    for (const load of Object.values(account)) load.mockRejectedValue(new Error('Not needed here'))
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader({ content: longEssays, signedIn: true })
    if (writes) {
      await page.getByTestId('reader-notes').last().click()
      press(page.getByRole('button', { name: 'Write in the text' }))
      await expect.element(page.getByTestId('ink-strip-writing')).toBeInTheDocument()
      press(page.getByTestId('ink-strip-done'))
      await expect.element(page.getByTestId('ink-strip-writing')).not.toBeInTheDocument()
    }
    vi.setSystemTime(new Date('2026-12-01T10:01:00.000Z'))
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(words('History page 2, paragraph 1.')).toBeInTheDocument()
    expect(localStorage.getItem(SPEED_KEY) === null).toBe(writes)
  })
})

describe('Reader with the book read aloud, highlighting from the player', () => {
  const panel = page.getByRole('complementary', { name: 'Book contents panel' })
  const dock = page.getByRole('region', { name: 'Read aloud' })

  beforeEach(() => {
    serveHighlights([])
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
    onTestFinished(() => {
      speech.current = null
    })
  })

  /** The essays open in the reader with the player's dock below, as the app shows them, with `context` as the root's. */
  async function readAloudInReader(context: TestRouteContext, offlineAccount: string | null = null) {
    serve(ESSAYS)
    const offline = offlineAccount !== null
    await mountAt(
      '/read/essays/history',
      withPlayer(
        <>
          <RoutedReader content={ESSAYS} offline={offline} signedIn={!offline} offlineAccount={offlineAccount} />
          <PlayerDock />
        </>,
        false,
      ),
      context,
    )
  }

  /** Starts reading aloud from the reader and lets the voice say the chapter's title, on to its first sentence. */
  async function reachFirstSentence() {
    await page.getByRole('button', { name: 'Read aloud' }).first().click()
    await vi.waitFor(() => expect(speech.current?.said).toEqual(['Chapter 1. History.']))
    speech.current?.finish()
    await vi.waitFor(() => expect(speech.current?.said.at(-1)).toBe('One mind.'))
  }

  it('paints the sentence highlighted from the player on the page at once, and lists it', async () => {
    const answer = Promise.withResolvers<Response>()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(answer.promise)
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await readAloudInReader({ viewer: { username: 'ada' } })
    await vi.waitFor(() => expect(account.getBookHighlights).toHaveBeenCalled())
    await reachFirstSentence()

    await dock.getByRole('button', { name: 'Highlight this sentence' }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow')?.size).toBe(1))
    const [range] = [...(CSS.highlights.get('hl-yellow') ?? [])]
    expect(range?.toString()).toBe('One mind.')
    await panel.getByRole('tab', { name: /Highlights/ }).click()
    await expect.element(panel.getByText('One mind.', { exact: true })).toBeVisible()

    expect(fetchSpy).toHaveBeenCalledOnce()
    const [path, init] = fetchSpy.mock.calls[0] ?? []
    expect(path).toBe('/account/highlights/new')
    expect(JSON.parse(String(init?.body))).toMatchObject({ book: 'essays', start: 0, end: 9, text: 'One mind.' })
  })

  it('offline, keeps the sentence in the downloaded book’s queue, as the reader keeps a selection', async () => {
    await (await caches.open(BOOKS_CACHE)).put(
      offlineBookUrl('essays'),
      Response.json(catalogueCopy({ content: ESSAYS })),
    )
    await saveMarks({ account: 'ada', book: 'essays', highlights: [], bookmarks: [] })
    onTestFinished(async () => {
      await caches.delete(BOOKS_CACHE)
      await caches.delete(MARKS_CACHE)
      pendingChanges.forget()
    })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await page.viewport(DESKTOP.width, DESKTOP.height)
    /** Offline, the root finds no viewer: the account is only the one the download's highlights are kept for. */
    await readAloudInReader({ viewer: null, offline: true }, 'ada')
    await reachFirstSentence()

    await dock.getByRole('button', { name: 'Highlight this sentence' }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow')?.size).toBe(1))
    const queued = () => JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')?.changes ?? []
    await vi.waitFor(() => expect(queued()).toMatchObject([{ kind: 'highlight-create', view: { text: 'One mind.' } }]))
    expect(fetchSpy).not.toHaveBeenCalledWith('/account/highlights/new', expect.anything())
  })
})

describe('Reader following a narrated EPUB’s audiobook sentence by sentence', () => {
  /** History over three pages, as a narrated EPUB's ebook. */
  const narrated: ChapterBook = {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      {
        id: 'ch_1',
        slug: 'history',
        title: 'History',
        pages: ['<p>The harbour was quiet. Boats slept.</p>', '<p>Over the page.</p>', '<p>The last page.</p>'],
      },
      { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>s1</p>'] },
    ],
  }
  const audio = recording([episode('1', '/read/essays/history')])
  const clip = (fromMs: number, pageHref: string, start: number, end: number) => ({
    episode: '1',
    fromMs,
    toMs: fromMs + 2000,
    pageHref,
    start,
    end,
  })
  const CLIPS = [
    clip(0, '/read/essays/history', 0, 22),
    clip(2000, '/read/essays/history', 23, 35),
    clip(4000, '/read/essays/history/2', 0, 14),
    clip(6000, '/read/essays/history/3', 0, 14),
  ]
  const listen = page.getByRole('button', { name: 'Listen', exact: true }).first()
  /** The narration reaches `ms` into the episode. */
  const narrateTo = (ms: number) => {
    audioElement().currentTime = ms / 1000
    audioElement().dispatchEvent(new Event('timeupdate'))
  }
  const marked = () => [...(CSS.highlights.get('ra-sentence') ?? [])][0]?.toString() ?? null
  /** The server's answers: an episode's clips in every chapter, or one chapter's clips of every episode. */
  const answerClips = (clips: typeof CLIPS) =>
    account.getOverlayClips.mockImplementation(async ({ data }: { data: { chapter?: number; episode?: string } }) => ({
      state: 'ready',
      clips: clips.filter((c) =>
        data.episode !== undefined
          ? c.episode === data.episode
          : c.pageHref.startsWith(`/read/essays/${data.chapter === 0 ? 'history' : 'self-reliance'}`),
      ),
    }))
  const pathname = (router: Awaited<ReturnType<typeof mountReader>>) => router.state.location.pathname

  let played: string[]
  beforeEach(() => {
    localStorage.clear()
    CSS.highlights.clear()
    forgetNarration()
    played = playAtOnce()
    answerClips(CLIPS)
  })

  it('marks the sentence being narrated, and keeps it marked between sentences', async () => {
    await mountReader({ content: narrated, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    narrateTo(2500)
    await vi.waitFor(() => expect(marked()).toBe('Boats slept.'))
    expect(account.getOverlayClips).toHaveBeenCalledWith({ data: { book: 'essays', chapter: 0 } })
    expect(account.getOverlayClips).toHaveBeenCalledWith({ data: { book: 'essays', episode: '1' } })
    expect(account.getOverlayClips).toHaveBeenCalledTimes(2)
  })

  it('follows one audio chapter into the next ebook chapter, and marks its sentence there', async () => {
    answerClips([...CLIPS, clip(8000, '/read/essays/self-reliance', 0, 2)])
    const router = await mountReader({ content: narrated, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    narrateTo(8500)
    await expect.element(words('s1')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/self-reliance')
    await vi.waitFor(() => expect(marked()).toBe('s1'))
  })

  it('turns the page with the narration while following', async () => {
    const router = await mountReader({ content: narrated, audio })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    narrateTo(4500)
    await expect.element(words('Over the page.')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/history/2')
    await vi.waitFor(() => expect(marked()).toBe('Over the page.'))
    narrateTo(6500)
    await expect.element(words('The last page.')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/history/3')
  })

  it('keeps following when the narration crosses two pages before the first turn lands', async () => {
    answerClips([...CLIPS, clip(8000, '/read/essays/self-reliance', 0, 2)])
    const router = await mountReader({ content: narrated, audio, loadMs: 300 })
    await listen.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    narrateTo(4500)
    await new Promise((resolve) => setTimeout(resolve, 50))
    narrateTo(6500)
    await expect.element(words('The last page.')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/history/3')
    narrateTo(8500)
    await expect.element(words('s1')).toBeInTheDocument()
    expect(pathname(router)).toBe('/read/essays/self-reliance')
  })

  it('stays where the reader turned to by hand, and marks nothing off the page', async () => {
    const router = await mountReader({ content: narrated, audio })
    await listen.click()
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    await nextLink.click()
    await expect.element(words('Over the page.')).toBeInTheDocument()
    narrateTo(6500)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(pathname(router)).toBe('/read/essays/history/2')
    expect(marked()).toBeNull()
  })

  it('paints the narrated sentence highlighted from the player, with one clip request for the episode', async () => {
    serveHighlights([])
    const passage = {
      chapter: 'history',
      page: 1,
      chapterIndex: 0,
      chapterTitle: 'History',
      label: 'Ch. 1 · p. 1',
      pageIndex: 0,
      text: 'The harbour was quiet.',
    }
    account.getOverlayClips.mockImplementation(async ({ data }: { data: { episode?: string } }) => ({
      state: 'ready',
      clips: data.episode === undefined ? CLIPS : CLIPS.map((c, index) => (index === 0 ? { ...c, passage } : c)),
    }))
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}))
    serve(narrated)
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountAt(
      '/read/essays/history',
      withPlayer(
        <>
          <RoutedReader content={narrated} offline={false} signedIn audio={audio} />
          <PlayerDock />
        </>,
        false,
      ),
      { viewer: { username: 'ada' } },
    )
    await vi.waitFor(() => expect(account.getBookHighlights).toHaveBeenCalled())
    await listen.click()
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    await page.getByRole('button', { name: 'Highlight this sentence' }).click()
    await vi.waitFor(() => expect(CSS.highlights.get('hl-yellow')?.size).toBe(1))
    expect([...(CSS.highlights.get('hl-yellow') ?? [])][0]?.toString()).toBe('The harbour was quiet.')
    const forEpisode = account.getOverlayClips.mock.calls.filter(([{ data }]) => data.episode !== undefined)
    expect(forEpisode).toEqual([[{ data: { book: 'essays', episode: '1' } }]])
  })

  it('clears the mark when the audiobook closes', async () => {
    serve(narrated)
    await mountAt(
      '/read/essays/history',
      withPlayer(
        <>
          <RoutedReader content={narrated} offline={false} signedIn={false} audio={audio} />
          <PlayerDock />
        </>,
        false,
      ),
    )
    await listen.click()
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    await page.getByRole('button', { name: 'Close player' }).click()
    await vi.waitFor(() => expect(marked()).toBeNull())
  })

  it('offers Listen from here on a narrated page, and plays from the selected sentence', async () => {
    await mountReader({ content: narrated, audio })
    await vi.waitFor(() => expect(account.getOverlayClips).toHaveBeenCalled())
    select('Boats slept.')
    const listenFromHere = page.getByTestId('selection-listen')
    await expect.element(listenFromHere).toHaveAccessibleName('Listen from here')
    await expect.element(page.getByTestId('selection-read-aloud')).not.toBeInTheDocument()
    await listenFromHere.click()
    await expect.poll(() => played).toEqual(['/audio/1.mp3'])
    await expect.poll(() => audioElement().currentTime).toBe(2)
    await vi.waitFor(() => expect(marked()).toBe('Boats slept.'))
  })

  it('marks the sentence on the next page in the scrolling layout, keeping the column where it is', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    const router = await mountReader({ content: narrated, audio })
    await listen.click()
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    narrateTo(4500)
    await vi.waitFor(() => expect(marked()).toBe('Over the page.'))
    expect(pathname(router)).toBe('/read/essays/history')
  })

  it('stops following in the scrolling layout once the reader scrolls by hand', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    savePrefs({ layout: 'scroll' })
    answerClips([...CLIPS, clip(8000, '/read/essays/self-reliance', 0, 2)])
    const router = await mountReader({ content: narrated, audio })
    await listen.click()
    narrateTo(500)
    await vi.waitFor(() => expect(marked()).toBe('The harbour was quiet.'))
    document.getElementById('reader-content')?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 }))
    narrateTo(8500)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(pathname(router)).toBe('/read/essays/history')
  })

  it('keeps Read aloud from here on a page the narration doesn’t reach', async () => {
    account.getOverlayClips.mockResolvedValue({ state: 'none' })
    await mountReader({ content: narrated, audio })
    await vi.waitFor(() => expect(account.getOverlayClips).toHaveBeenCalled())
    select('Boats slept.')
    await expect.element(page.getByTestId('selection-read-aloud')).toBeInTheDocument()
    await expect.element(page.getByTestId('selection-listen')).not.toBeInTheDocument()
  })
})

/**
 * The essays with every word a reader sees as the book's own accented, so the pseudo-locale check tells the book's
 * text from the reader's controls: long pages to scroll through, and a picture on the last.
 */
const accentedEssays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'Ĥĩśţóŕý',
      pages: [1, 2, 3].map((n) =>
        Array.from({ length: 30 }, (_, i) => `<p>Ĥĩśţóŕý ƥàĝé ${n}, ƥàŕàĝŕàƥĥ ${i + 1}.</p>`).join(''),
      ),
    },
    {
      id: 'ch_2',
      slug: 'self-reliance',
      title: 'Śéłƒ-Ŕéłĩàñçé',
      pages: [
        '<p>Śéłƒ-Ŕéłĩàñçé ƥàĝé 1.</p><figure><a href="/images/essays/concord.svg"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2230%22/%3E" alt="À ḿàƥ óƒ Çóñçóŕđ"></a><figcaption>Çóñçóŕđ ĩñ 1840</figcaption></figure>',
      ],
    },
  ],
}

/** The printed book again, accented: a heading, a word with a meaning, and a footnote. */
const accentedConfessions: PagedBook = {
  ...confessions,
  chapters: [{ id: 'ch_1', title: 'Ĩñţŕóđúçţĩóñ', startPage: 7, endPage: 8, children: [] }],
  pages: [
    {
      pageNumber: 7,
      blocks: [
        { id: 'b1', type: 'heading', alignment: 'center', depth: 2, content: [text('Óñ Śééķĩñĝ')] },
        {
          id: 'b2',
          type: 'paragraph',
          alignment: 'justify',
          content: [
            text('Ţĥé śééķéŕ ţúŕñéđ ţó '),
            { type: 'text', text: 'ķàłàḿ', gloss: 'Śçĥółàśţĩç ţĥéółóĝý', italic: true },
            text('.'),
            { type: 'footnoteRef', refId: 'fn1', text: '1' },
          ],
        },
      ],
      footnotes: [{ id: 'fn1', content: [text('Ķàłàḿ ĩś ţĥé śţúđý óƒ ƀéłĩéƒ.')] }],
    },
    {
      pageNumber: 8,
      blocks: [{ id: 'b3', type: 'paragraph', alignment: 'justify', content: [text('Ƥàĝé éĩĝĥţ.')] }],
      footnotes: [],
    },
  ],
}

/** How to bring the Reader to one of its states, and the locale to bring it there in. */
type ReaderState = (locale: TestLocale) => Promise<unknown>

const panel = () =>
  page.getByRole('complementary', { name: /./ }).filter({ has: page.getByTestId('contents-book-link') })

/**
 * Every state of the reader's own controls, for their text in English and in the pseudo-locale. Taken without the
 * app's stylesheet, which the Reader's tests can't load: so the phone's top bar and the desktop's floating buttons both
 * show, the Contents button that only a hidden panel shows is always there, the page links' titles that CSS hides on a
 * phone show at every width, and the page names the scroll layout shows only on a phone show at every width.
 */
const READER_STATES: [string, ReaderState][] = [
  ['a chapter’s first page at desktop width', (locale) => mountReader({ content: accentedEssays, locale })],
  [
    'a chapter’s middle page at phone width',
    async (locale) => {
      await page.viewport(PHONE.width, PHONE.height)
      await mountReader({ at: '/read/essays/history/2', content: accentedEssays, locale })
    },
  ],
  [
    'the settings',
    async (locale) => {
      await mountReader({ content: accentedEssays, locale })
      await page.getByTestId('reader-settings').last().click()
      await expect.element(page.getByTestId('reader-settings-popover')).toBeVisible()
    },
  ],
  [
    'the progress line as a percentage',
    (locale) => {
      savePrefs({ progress: 'percent' })
      return mountReader({ at: '/read/essays/history/2', content: accentedEssays, locale })
    },
  ],
  [
    'the progress line as the time left in the chapter and the book',
    (locale) => {
      savePrefs({ progress: 'time' })
      return mountReader({ content: accentedEssays, locale })
    },
  ],
  [
    'the progress line as under a minute left in the chapter',
    (locale) => {
      savePrefs({ progress: 'time' })
      return mountReader({ at: '/read/essays/history/3', content: accentedEssays, locale })
    },
  ],
  [
    'the progress line as the time left in the book, in its last chapter',
    (locale) => {
      savePrefs({ progress: 'time' })
      return mountReader({ at: '/read/essays/self-reliance', content: accentedEssays, locale })
    },
  ],
  [
    'the Contents drawer at phone width',
    async (locale) => {
      await page.viewport(PHONE.width, PHONE.height)
      await mountReader({ content: accentedEssays, locale })
      await phoneContentsButton.click()
      await expect.element(page.getByTestId('contents-drawer')).toBeVisible()
    },
  ],
  [
    'a search in the Contents panel',
    async (locale) => {
      await mountReader({ content: accentedEssays, locale })
      await userEvent.fill(panel().getByTestId('reader-search'), 'Śéłƒ-Ŕéłĩàñçé ƥàĝé')
      await expect.element(panel().getByTestId('reader-search-hit')).toBeVisible()
    },
  ],
  [
    'the highlights tab, signed out',
    async (locale) => {
      await mountReader({ content: accentedEssays, locale })
      await panel().getByTestId('contents-tab').nth(1).click()
      await expect.element(panel().getByTestId('highlights-sign-in')).toBeVisible()
    },
  ],
  [
    'the bookmarks tab, signed out',
    async (locale) => {
      await mountReader({ content: accentedEssays, locale })
      await panel().getByTestId('contents-tab').nth(2).click()
      await expect.element(panel().getByTestId('bookmarks-sign-in')).toBeVisible()
    },
  ],
  [
    'offline, on the highlights tab',
    async (locale) => {
      await mountReader({ content: accentedEssays, offline: true, locale })
      await panel().getByTestId('contents-tab').nth(1).click()
      await expect.element(panel().getByTestId('highlights-offline')).toBeVisible()
    },
  ],
  [
    'offline, on the bookmarks tab',
    async (locale) => {
      await mountReader({ content: accentedEssays, offline: true, locale })
      await panel().getByTestId('contents-tab').nth(2).click()
      await expect.element(panel().getByTestId('bookmarks-offline')).toBeVisible()
    },
  ],
  [
    'the scroll layout after a chapter’s first page, before the next chapter',
    async (locale) => {
      savePrefs({ layout: 'scroll' })
      await mountReader({ at: '/read/essays/history/3', content: accentedEssays, locale })
      await expect.element(page.getByTestId('reader-load-earlier')).toBeVisible()
      await expect.element(page.getByTestId('reader-end-link')).toBeInTheDocument()
    },
  ],
  [
    'the scroll layout at the end of the book',
    async (locale) => {
      savePrefs({ layout: 'scroll' })
      await mountReader({ at: '/read/essays/self-reliance', content: accentedEssays, locale })
      await expect.element(page.getByTestId('reader-end-link')).toBeInTheDocument()
    },
  ],
  [
    'the scroll layout loading the earlier page',
    async (locale) => {
      savePrefs({ layout: 'scroll' })
      await mountReader({ at: '/read/essays/history/2', content: accentedEssays, locale })
      getReaderPage.mockImplementationOnce(() => new Promise(() => {}))
      await page.getByTestId('reader-load-earlier').click()
      await expect.element(page.getByTestId('reader-load-earlier')).toBeDisabled()
    },
  ],
  [
    'the scroll layout loading the next page',
    async (locale) => {
      savePrefs({ layout: 'scroll' })
      keepBarsOnScreen()
      serve(accentedEssays)
      getReaderPage.mockImplementationOnce(() => new Promise(() => {}))
      await mountReader({ content: accentedEssays, locale })
      window.scrollTo({ top: document.documentElement.scrollHeight })
      await expect.element(page.getByTestId('reader-load-next-status')).toBeVisible()
    },
  ],
  [
    'the scroll layout when the next page couldn’t be loaded',
    async (locale) => {
      savePrefs({ layout: 'scroll' })
      keepBarsOnScreen()
      serve(accentedEssays)
      getReaderPage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await mountReader({ content: accentedEssays, locale })
      window.scrollTo({ top: document.documentElement.scrollHeight })
      await expect.element(page.getByTestId('reader-load-next-retry')).toBeVisible()
    },
  ],
  [
    'a printed page with a word’s meaning shown',
    async (locale) => {
      await mountReader({ at: '/read/confessions/7', content: accentedConfessions, locale })
      await page.getByRole('button', { name: 'ķàłàḿ' }).click()
      await expect.element(page.getByRole('tooltip')).toBeVisible()
    },
  ],
  [
    'a printed page’s footnote open',
    async (locale) => {
      await mountReader({ at: '/read/confessions/7', content: accentedConfessions, locale })
      await page.getByTestId('reader-footnote-ref').click()
      await expect.element(page.getByTestId('reader-footnote-sheet')).toBeVisible()
    },
  ],
  [
    'a picture open',
    async (locale) => {
      await mountReader({ at: '/read/essays/self-reliance', content: accentedEssays, locale })
      await page.getByRole('link', { name: 'À ḿàƥ óƒ Çóñçóŕđ' }).click()
      await expect.element(page.getByTestId('reader-picture-viewer')).toBeVisible()
    },
  ],
  [
    'fullscreen',
    async (locale) => {
      sessionStorage.setItem('reader-fullscreen', 'on')
      onTestFinished(() => sessionStorage.removeItem('reader-fullscreen'))
      await mountReader({ content: accentedEssays, locale })
      await expect.element(page.getByTestId('reader-exit-fullscreen')).toBeVisible()
    },
  ],
]

describe('the reader’s text', () => {
  beforeEach(async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    metaPatch.current = { title: 'Éśśàýś', author: 'Ŕàłƥĥ Ŵàłđó Éḿéŕśóñ' }
  })
  afterEach(() => {
    metaPatch.current = {}
  })

  it.each(READER_STATES)('reads in English as it did before translation: %s', async (_state, open) => {
    await open('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(READER_STATES)('leaves no English in the pseudo-locale: %s', async (_state, open) => {
    await open('en-XA')
    expect(untranslatedWords(visibleText(document.body), FONT_NAMES)).toEqual([])
  })
})

/**
 * The fonts' names, the same in every language. Without the stylesheet the settings' font tiles run together, so the
 * names are joined where one tile ends and the next begins.
 */
const FONT_NAMES = ['LiterataSource', 'SerifGeistAtkinson', 'HyperlegibleOpenDyslexic']
