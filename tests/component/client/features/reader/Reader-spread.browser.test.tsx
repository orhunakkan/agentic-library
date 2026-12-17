import '~/client/styles/app.css'
import { useRouterState } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import type * as BrowserReadAloud from '~/client/features/read-aloud/browser-read-aloud'
import type * as OwnFontModule from '~/client/features/reader/own-font'
import type { OwnFontStore } from '~/client/features/reader/own-font'
import { DEFAULT_PREFS, PREFS_AT_KEY, PREFS_KEY, type ReaderPrefs } from '~/client/features/reader/prefs'
import { Reader } from '~/client/features/reader/Reader'
import { SPREAD_GAP, spreadScroll } from '~/client/features/reader/spread'
import type { ReaderPage } from '~/server/books/book'
import { readerParams } from '~/shared/content/position'
import { buildReaderView } from '~/shared/content/reader-view'
import type { BookContent, ChapterBook, PagedBook } from '~/shared/content/schema'
import type { HighlightView } from '~/shared/highlights/group'
import type { NoteLinkView } from '~/shared/notes/contract'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { fontFile, testOwnFont } from '../../../../support/client/own-font'
import { selectPhrase } from '../../../../support/client/page-text'
import { withPlayer } from '../../../../support/client/player'
import { deviceVoice, type FakeSpeech, fakeSpeech } from '../../../../support/client/read-aloud'
import { mountAt } from '../../../../support/client/router'

/** The scroll layout's page loads, which these tests never reach, and the server's read aloud text, faked below. */
const getReaderPage = vi.hoisted(() => vi.fn<(options: unknown) => Promise<ReaderPage>>())
vi.mock('~/server/functions', () => ({ getReaderPage, searchInBook: vi.fn(), getSpeechChapter: vi.fn() }))
/** What a signed-in reader loads: the highlight tests answer the highlights, and the rest is refused. */
const account = vi.hoisted(() => ({
  getAskSetup: vi.fn(),
  getAudioBookmarks: vi.fn(),
  getBookBookmarks: vi.fn(),
  getBookHighlights: vi.fn(),
  getBookNoteLinks: vi.fn(),
  getNewNote: vi.fn(),
  getNoteEditor: vi.fn(),
  getOverlayClips: vi.fn(),
  getReadingPlace: vi.fn(),
  getSpeechVoices: vi.fn(),
}))
vi.mock('~/server/account-functions', () => account)
/** Read aloud speaks through `speech` when a test sets it, and through the browser's own voices otherwise. */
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

const WIDE = { width: 1920, height: 1080 }
const DESKTOP = { width: 1280, height: 800 }

/** Paragraphs `from` to `to` of a page, numbered. */
const paragraphs = (label: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `<p>${label}, paragraph ${from + i}.</p>`).join('')

const PICTURE =
  '<figure><a href="/images/essays/concord.svg"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2230%22/%3E" alt="A map of Concord"></a><figcaption>Concord in 1840</figcaption></figure>'

/** The essays with 200 paragraphs a page, so a page holds several spreads, and a picture after History's 150th. */
const spreadEssays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [
        `${paragraphs('History page 1', 1, 150)}${PICTURE}${paragraphs('History page 1', 151, 200)}`,
        paragraphs('History page 2', 1, 200),
        paragraphs('History page 3', 1, 200),
      ],
    },
    { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: [paragraphs('Self-Reliance page 1', 1, 200)] },
  ],
}

/** One page of a single paragraph of 4000 numbered words, several spreads long, as an unbroken passage in a book is. */
const longParagraph: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [`<p>${Array.from({ length: 4000 }, (_, i) => `word-${i + 1}`).join(' ')}</p>`],
    },
  ],
}

/** A printed page of 120 paragraphs with a glossed word in the 100th, in a later column than the first. */
const glossedPage: PagedBook = {
  kind: 'paged',
  slug: 'confessions',
  startPage: 7,
  endPage: 7,
  chapters: [{ id: 'ch_1', title: 'Introduction', startPage: 7, endPage: 7, children: [] }],
  pages: [
    {
      pageNumber: 7,
      blocks: Array.from({ length: 120 }, (_, i) => ({
        id: `b${i + 1}`,
        type: 'paragraph' as const,
        alignment: 'justify' as const,
        content:
          i + 1 === 100
            ? [
                { type: 'text' as const, text: 'The seeker turned to ' },
                { type: 'text' as const, text: 'kalam', gloss: 'Scholastic theology' },
              ]
            : [{ type: 'text' as const, text: `Printed paragraph ${i + 1}.` }],
      })),
      footnotes: [],
    },
  ],
}

function RoutedReader({ content, signedIn, language }: { content: BookContent; signedIn: boolean; language?: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const params = readerParams(pathname)
  const meta = { ...metaFor(content.slug), ...(language ? { language } : {}) }
  const view = params && buildReaderView({ meta, catalog: fixtureCatalog }, content, params.part, params.n)
  if (!view) return <p>No such page</p>
  return <Reader view={view} signedIn={signedIn} />
}

function savePrefs(patch: Partial<ReaderPrefs>) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, ...patch }))
}

async function mountReader({
  at = '/read/essays/history',
  content = spreadEssays,
  signedIn = false,
  language,
}: {
  at?: string
  content?: BookContent
  signedIn?: boolean
  language?: string
} = {}) {
  const router = await mountAt(
    at,
    <SiteMotion>
      {/** The site's bar, as tall as `--site-nav-h` says, which the reader's floating buttons stick below. */}
      <div aria-hidden style={{ position: 'sticky', top: 0, height: 'var(--site-nav-h)' }} />
      {withPlayer(<RoutedReader content={content} signedIn={signedIn} language={language} />, false)}
    </SiteMotion>,
  )
  await expect.element(page.getByTestId('reader-page-nav')).toBeInTheDocument()
  return router
}

beforeEach(async () => {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  for (const load of Object.values(account)) load.mockRejectedValue(new Error('Not needed here'))
  window.scrollTo({ top: 0 })
  await page.viewport(WIDE.width, WIDE.height)
  savePrefs({ spread: true })
})

const spreadFlow = page.getByTestId('reader-spread')
const flowElement = () => spreadFlow.element() as HTMLElement
const pitch = () => flowElement().clientWidth + SPREAD_GAP
/** The spread shown, by the flow's scroll. */
const shownIndex = () => Math.round(Math.abs(flowElement().scrollLeft) / pitch())
const spreadCountNow = () => Math.ceil(flowElement().scrollWidth / pitch())
/** Whether spread `index` shows exactly, its columns at the flow's edges. */
const aligned = (index: number, progression: 'ltr' | 'rtl' = 'ltr') =>
  flowElement().scrollLeft === spreadScroll(index, pitch(), { axis: 'across', progression })

/** The paragraph whose text is `text`. */
const paragraph = (text: string) => {
  const found = pageParagraphs().find((p) => p.textContent === text)
  if (!found) throw new Error(`No paragraph “${text}”`)
  return found
}
/** Whether `el` shows in the flow, inside its box. */
const inFlow = (el: Element) => {
  const box = flowElement().getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  return rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.width > 0
}
/** The page's paragraphs, without the chapter's heading. */
const pageParagraphs = () => [...document.querySelectorAll('#reader-content [data-highlight-root] p')]
/** The paragraphs shown in the spread, in order. */
const shownParagraphs = () => pageParagraphs().filter(inFlow)

const at = (router: Awaited<ReturnType<typeof mountReader>>) => router.state.location.pathname

/** Taps the page at `x`, `y` with a finger. */
function tap(x: number, y: number) {
  const target = document.elementFromPoint(x, y)
  if (!target) throw new Error(`Nothing on screen at ${x}, ${y}`)
  const touch = new Touch({ identifier: 3, target, clientX: x, clientY: y })
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch] }))
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [touch] }))
}

/** Swipes a finger `dx` pixels across the page from `x`, `y`. */
function swipe(x: number, y: number, dx: number) {
  const target = document.elementFromPoint(x, y)
  if (!target) throw new Error(`Nothing on screen at ${x}, ${y}`)
  const start = new Touch({ identifier: 4, target, clientX: x, clientY: y })
  const end = new Touch({ identifier: 4, target, clientX: x + dx, clientY: y })
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [start] }))
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [end] }))
}

describe('Reader in two columns on a wide screen', () => {
  it('lays the page out in two columns as tall as the free band, and the window doesn’t scroll', async () => {
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const box = flowElement().getBoundingClientRect()
    const shown = shownParagraphs()
    expect(shown[0]?.textContent).toBe('History page 1, paragraph 1.')
    const halves = new Set(shown.map((p) => p.getBoundingClientRect().left < box.left + box.width / 2))
    expect(halves, 'paragraphs in both columns').toEqual(new Set([true, false]))
    const bar = page.getByTestId('reader-page-nav').element().getBoundingClientRect()
    expect(document.getElementById('reader-content')?.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.top + 1)
    expect(spreadCountNow()).toBeGreaterThanOrEqual(5)

    await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(window.scrollY).toBe(0)
    expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(window.innerHeight)
  })

  it('shows the next spread with ArrowRight, PageDown, Space and a right-edge tap, then turns at the last', async () => {
    const router = await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const presses = [
      () => userEvent.keyboard('{ArrowRight}'),
      () => userEvent.keyboard('{PageDown}'),
      () => userEvent.keyboard(' '),
      /** On the page, inside the right edge's zone. */
      () => tap(flowElement().getBoundingClientRect().right - 20, WIDE.height / 2),
    ]
    for (const [i, press] of presses.entries()) {
      await press()
      await vi.waitFor(() => expect(shownIndex()).toBe(i + 1))
      expect(aligned(i + 1)).toBe(true)
      expect(at(router)).toBe('/read/essays/history')
    }
    const last = spreadCountNow() - 1
    for (let index = shownIndex(); index < last; index++) await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(last))
    expect(at(router)).toBe('/read/essays/history')

    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(at(router)).toBe('/read/essays/history/2'))
    await expect.element(page.getByText('History page 2, paragraph 1.', { exact: true })).toBeInTheDocument()
    await vi.waitFor(() => expect(shownParagraphs()[0]?.textContent).toBe('History page 2, paragraph 1.'))
    expect(aligned(0)).toBe(true)
  })

  it('steps back with ArrowLeft, and from a page’s first spread opens the page before at its last', async () => {
    const router = await mountReader({ at: '/read/essays/history/2' })
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(at(router)).toBe('/read/essays/history'))
    await expect.element(page.getByText('History page 1, paragraph 1.', { exact: true })).toBeInTheDocument()
    await vi.waitFor(() => {
      expect(shownIndex()).toBe(spreadCountNow() - 1)
      expect(shownParagraphs().at(-1)?.textContent).toBe('History page 1, paragraph 200.')
    })
    expect(aligned(shownIndex())).toBe(true)
    await userEvent.keyboard('{PageUp}')
    await vi.waitFor(() => expect(shownIndex()).toBe(spreadCountNow() - 2))
  })

  it('steps a spread with a swipe, forward to the left and back to the right', async () => {
    const router = await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const box = flowElement().getBoundingClientRect()
    const y = box.top + box.height / 2
    swipe(box.left + box.width / 2, y, -120)
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    swipe(box.left + box.width / 2, y, 120)
    await vi.waitFor(() => expect(shownIndex()).toBe(0))
    expect(at(router)).toBe('/read/essays/history')
  })

  it('reaches the book’s last spread whether its last column is a pair’s first or second, and stays', async () => {
    const router = await mountReader({ at: '/read/essays/self-reliance' })
    await expect.element(spreadFlow).toBeInTheDocument()
    const root = document.querySelector('#reader-content [data-highlight-root]')
    if (!root) throw new Error('No page text')
    for (const extraColumn of [false, true]) {
      if (extraColumn) {
        /** A block a column tall after the text adds one column, moving the last to the pair's other side. */
        const block = document.createElement('div')
        block.style.height = `${flowElement().clientHeight}px`
        root.append(block)
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
      const last = spreadCountNow() - 1
      for (let index = shownIndex(); index < last; index++) {
        await userEvent.keyboard('{ArrowRight}')
        await vi.waitFor(() => expect(shownIndex()).toBe(index + 1))
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(shownIndex()).toBe(last)
      expect(aligned(last)).toBe(true)
      await expect.element(page.getByTestId('reader-next-arrow')).toBeDisabled()

      /** Past the book's last spread there is nowhere to go: the spread stays, without sliding back. */
      await userEvent.keyboard('{ArrowRight}')
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(aligned(last)).toBe(true)
      await expect.element(page.getByTestId('reader-next-arrow')).toBeDisabled()
      expect(at(router)).toBe('/read/essays/self-reliance')
    }
  })

  it('steps with the side arrows, a spread at a time', async () => {
    const router = await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const previous = page.getByTestId('reader-previous-arrow')
    await expect.element(previous).toBeDisabled()
    await expect.element(previous).toHaveAccessibleName('Start of book')
    await expect.element(page.getByTestId('reader-next-arrow')).toHaveAccessibleName('Next columns')
    await page.getByTestId('reader-next-arrow').click()
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    await expect.element(previous).toBeEnabled()
    await expect.element(previous).toHaveAccessibleName('Previous columns')
    await previous.click()
    await vi.waitFor(() => expect(shownIndex()).toBe(0))
    expect(at(router)).toBe('/read/essays/history')
  })

  it('turns a whole page with the bottom bar’s Next page, to the next page’s first spread', async () => {
    const router = await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    await page.getByRole('navigation', { name: 'Page navigation' }).getByRole('link', { name: 'Next page' }).click()
    await vi.waitFor(() => expect(at(router)).toBe('/read/essays/history/2'))
    await vi.waitFor(() => expect(shownParagraphs()[0]?.textContent).toBe('History page 2, paragraph 1.'))
  })

  it('goes back to one column at the text read when the switch is turned off', async () => {
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(2))
    const first = shownParagraphs()[0]?.textContent ?? ''

    await page.getByRole('button', { name: 'Settings', exact: true }).last().click()
    await page.getByRole('switch', { name: 'Two columns on wide screens' }).click()
    await expect.element(spreadFlow).not.toBeInTheDocument()
    await vi.waitFor(() => {
      const rect = paragraph(first).getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(0)
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight - 60)
    })
  })

  it('has no accessibility problems with a spread shown', async () => {
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    await expectNoAxeViolations()
  })
})

describe('Reader’s reading aids with two columns', () => {
  const settings = page.getByRole('button', { name: 'Settings', exact: true }).last()
  const autoScroll = page.getByRole('dialog', { name: 'Reading settings' }).getByRole('button', { name: 'Auto-scroll' })
  const bar = page.getByRole('group', { name: 'Auto-scroll' })

  it('can’t start while two columns show, which don’t scroll', async () => {
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await settings.click()
    await expect.element(autoScroll).toBeDisabled()
    await expect.element(autoScroll).toHaveAccessibleDescription('Not with two columns.')
  })

  it('speed reads from the spread’s first word, and shows the spread holding the last word on close', async () => {
    const speedReader = page.getByRole('dialog', { name: 'Speed reading' })
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    const first = shownParagraphs()[0]?.textContent ?? ''
    await settings.click()
    /** It opens playing. Its timer is held until it is paused, so a slow machine still pauses on the first word. */
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    ;(page.getByRole('button', { name: 'Speed read' }).element() as HTMLButtonElement).click()
    await expect.element(speedReader).toBeVisible()
    await userEvent.keyboard(' ')
    await expect.element(speedReader.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true')
    vi.useRealTimers()
    const firstNumber = Number(/paragraph (\d+)\./.exec(first)?.[1])
    const progress = page.getByTestId('reader-speed-progress')
    await expect.element(progress).toHaveAttribute('value', String((firstNumber - 1) * 5 + 1))
    for (let i = 0; i < 60; i++) await userEvent.keyboard('{ArrowRight}')
    const last = `History page 1, paragraph ${firstNumber + 60}.`
    await userEvent.keyboard('{Escape}')
    await expect.element(speedReader).not.toBeInTheDocument()
    await vi.waitFor(() => expect(inFlow(paragraph(last))).toBe(true))
    expect(shownIndex()).toBeGreaterThan(1)
  })

  it('stops when the window widens enough for two columns', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await expect.element(spreadFlow).not.toBeInTheDocument()
    await settings.click()
    await autoScroll.click()
    await expect.element(bar).toBeVisible()
    await page.viewport(WIDE.width, WIDE.height)
    await expect.element(spreadFlow).toBeInTheDocument()
    await expect.element(bar).not.toBeInTheDocument()
  })
})

describe('Reader with no room for two columns', () => {
  it.each([
    ['a 1280 × 800 window with the rail shown', DESKTOP, {}],
    ['a 1920 × 1080 window at 27px type and the narrow page width', WIDE, { fontSize: 27, measure: 'narrow' }],
  ] as const)('shows one column in %s, and PageDown scrolls the window', async (_name, size, prefs) => {
    await page.viewport(size.width, size.height)
    savePrefs({ spread: true, ...prefs })
    await mountReader()
    await expect.element(page.getByText('History page 1, paragraph 1.', { exact: true })).toBeInTheDocument()
    await expect.element(spreadFlow).not.toBeInTheDocument()
    expect(document.getElementById('reader-content')?.hasAttribute('data-spread')).toBe(false)
    await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(window.scrollY).toBeGreaterThan(100))
  })

  it('turns two columns off when the Ask panel narrows the area, keeping the text read in view', async () => {
    savePrefs({ spread: true, fontSize: 23 })
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(2))
    const first = shownParagraphs()[0]?.textContent ?? ''
    expect(first).not.toBe('')

    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await expect.element(page.getByRole('complementary', { name: 'Ask this book' })).toBeVisible()
    await expect.element(spreadFlow).not.toBeInTheDocument()
    await vi.waitFor(() => {
      const rect = paragraph(first).getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(0)
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight - 60)
    })
  })

  it('turns two columns on as the window widens, showing the spread with the text at the window’s top', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await mountReader()
    await expect.element(page.getByText('History page 1, paragraph 1.', { exact: true })).toBeInTheDocument()
    const target = paragraph('History page 1, paragraph 90.')
    window.scrollBy({ top: target.getBoundingClientRect().top - 120 })
    await vi.waitFor(() => expect(target.getBoundingClientRect().top).toBeLessThan(200))

    await page.viewport(WIDE.width, WIDE.height)
    await expect.element(spreadFlow).toBeInTheDocument()
    await vi.waitFor(() => {
      const shown = shownParagraphs().map((p) => p.textContent)
      expect(shown.length).toBeGreaterThan(0)
      expect(shown.some((text) => /paragraph (8\d|9\d)\.$/.test(text ?? ''))).toBe(true)
    })
    expect(shownIndex()).toBeGreaterThan(0)
    expect(aligned(shownIndex())).toBe(true)
    expect(window.scrollY).toBe(0)
  })
})

describe('Reader in two columns in a right-to-left book', () => {
  it('flows the columns right to left, and steps forward with ArrowLeft', async () => {
    const router = await mountReader({ language: 'ar' })
    await expect.element(spreadFlow).toBeInTheDocument()
    const box = flowElement().getBoundingClientRect()
    const shown = shownParagraphs()
    expect(shown[0]?.getBoundingClientRect().right, 'the first column on the right').toBeGreaterThan(
      box.left + box.width / 2,
    )
    const next = pageParagraphs().find((p) => !inFlow(p))
    if (!next) throw new Error('No paragraph in the next spread')
    expect(next.getBoundingClientRect().right, 'the next spread to the left').toBeLessThanOrEqual(box.left)

    await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    expect(aligned(1, 'rtl')).toBe(true)
    expect(flowElement().scrollLeft).toBeLessThan(0)
    expect(inFlow(next)).toBe(true)
    expect(at(router)).toBe('/read/essays/history')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(0))
  })
})

describe('Reader in two columns, bringing a place into view', () => {
  /** The page text's offset of a paragraph of History's first page: 28 characters each to 9, 29 to 99, then 30. */
  const offsetOf = (n: number) =>
    Array.from({ length: n - 1 }, (_, i) => (i + 1 < 10 ? 28 : i + 1 < 100 ? 29 : 30)).reduce((a, b) => a + b, 0)

  it('shows the spread holding the highlight a #highlight- link names', async () => {
    const id = '7a1c0000-0000-4000-8000-000000000120'
    const text = 'History page 1, paragraph 120.'
    const start = offsetOf(120)
    const highlight: HighlightView = {
      id,
      color: 'green',
      style: 'fill',
      note: null,
      tags: [],
      text,
      status: 'ok',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 1,
        pageHref: '/read/essays/history',
        href: `/read/essays/history#highlight-${id}`,
        label: 'Ch. 1 · p. 1',
        position: 0,
        start,
        end: start + text.length,
      },
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    }
    CSS.highlights.clear()
    account.getBookHighlights.mockResolvedValue({ state: 'ready', highlights: [highlight] })
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
    await mountReader({ at: `/read/essays/history#highlight-${id}`, signedIn: true })
    await expect.element(spreadFlow).toBeInTheDocument()
    await vi.waitFor(() => {
      const [range] = [...(CSS.highlights.get('hl-green') ?? [])]
      expect(range?.toString()).toBe(text)
    })
    await vi.waitFor(() => expect(inFlow(paragraph(text))).toBe(true))
    expect(shownIndex()).toBeGreaterThan(0)
    expect(aligned(shownIndex())).toBe(true)
    expect(window.scrollY).toBe(0)
  })

  /** A note in History's text below a paragraph, `height` page units tall. */
  const strip = (id: number, paragraphNumber: number, height: number): NoteLinkView => {
    const text = `${Array.from({ length: 150 }, (_, i) => `History page 1, paragraph ${i + 1}.`).join('')}Concord in 1840${Array.from({ length: 50 }, (_, i) => `History page 1, paragraph ${i + 151}.`).join('')}`
    const passage = `History page 1, paragraph ${paragraphNumber}.`
    return {
      noteId: `6f1c0000-0000-4000-8000-00000000000${id}`,
      title: null,
      revision: 1,
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      book: { slug: 'essays', title: 'Essays' },
      kind: 'page',
      highlightId: null,
      passage,
      status: 'ok',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 1,
        pageHref: '/read/essays/history',
        label: 'Ch. 1 · p. 1',
        position: 0,
      },
      strip: { start: text.indexOf(passage), height, text: null },
    }
  }
  const strips = () => [...document.querySelectorAll<HTMLElement>('[data-ink-strip]')]

  it('fits a note as tall as its whole page in one column, and goes on showing the text read', async () => {
    const links = Promise.withResolvers<unknown>()
    account.getBookNoteLinks.mockReturnValue(links.promise)
    await mountReader({ signedIn: true })
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    const first = shownParagraphs()[0]
    links.resolve({ state: 'ready', pageColor: 'light', links: [strip(1, 2, 2970), strip(2, 90, 2970)] })
    await vi.waitFor(() => expect(strips()).toHaveLength(2))
    await vi.waitFor(() => expect(first && inFlow(first)).toBe(true))
    expect(aligned(shownIndex())).toBe(true)
    for (const host of strips()) {
      expect(host.getClientRects()).toHaveLength(1)
      expect(host.getBoundingClientRect().height).toBeLessThanOrEqual(flowElement().clientHeight)
      expect(host.previousElementSibling?.textContent).toMatch(/paragraph (2|90)\.$/)
    }
  })

  it('opens a page turned back to at its last spread, counting the notes in its text', async () => {
    account.getBookNoteLinks.mockResolvedValue({
      state: 'ready',
      pageColor: 'light',
      links: [strip(1, 2, 2970), strip(2, 90, 2970)],
    })
    await mountReader({ at: '/read/essays/history/2', signedIn: true })
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(strips()).toHaveLength(2))
    await vi.waitFor(() => expect(shownIndex()).toBe(spreadCountNow() - 1))
    expect(shownParagraphs().at(-1)?.textContent).toBe('History page 1, paragraph 200.')
  })

  it('shows the next spread as read aloud moves on to it', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: spreadEssays })
    onTestFinished(() => {
      speech.current = null
    })
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const lastShown = shownParagraphs().at(-1)
    const lastText = lastShown?.textContent ?? ''
    const following = lastShown?.nextElementSibling?.textContent ?? ''
    expect(following).toMatch(/^History page 1, paragraph \d+\.$/)
    expect(inFlow(paragraph(following))).toBe(false)

    selectPhrase(document.getElementById('reader-content'), lastText)
    await page.getByRole('button', { name: 'Read aloud from here' }).click()
    await vi.waitFor(() => expect(speech.current?.said.at(-1)).toBe(lastText))
    expect(shownIndex()).toBe(0)
    speech.current?.finish()
    await vi.waitFor(() => expect(speech.current?.said.at(-1)).toBe(following))
    await vi.waitFor(() => expect(inFlow(paragraph(following))).toBe(true))
    expect(shownIndex()).toBe(1)
    expect(aligned(1)).toBe(true)
  })

  it('shows the spread holding the picture’s link when Tab moves to it', async () => {
    await mountReader()
    await expect.element(spreadFlow).toBeInTheDocument()
    const link = document.querySelector<HTMLElement>('#reader-content figure a')
    if (!link) throw new Error('No picture link')
    expect(inFlow(link)).toBe(false)
    document.getElementById('reader-content')?.focus()
    for (let i = 0; i < 4 && document.activeElement !== link; i++) await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(link)
    await vi.waitFor(() => {
      expect(inFlow(link)).toBe(true)
      expect(aligned(shownIndex())).toBe(true)
    })
    expect(shownIndex()).toBeGreaterThan(0)
  })
})

/** The text at the start edge of the shown spread, where the browser places a caret. */
function textAtSpreadStart(): { node: Text; offset: number } {
  const box = flowElement().getBoundingClientRect()
  const caret = document.caretPositionFromPoint(box.left + 2, box.top + 8)
  if (!(caret?.offsetNode instanceof Text)) throw new Error('No text at the spread’s start')
  return { node: caret.offsetNode, offset: caret.offset }
}

describe('Reader in two columns of one long paragraph', () => {
  it('keeps the words read in view when the Ask panel ends the spreads', async () => {
    savePrefs({ spread: true, fontSize: 23 })
    await mountReader({ content: longParagraph })
    await expect.element(spreadFlow).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(2))
    const { node, offset } = textAtSpreadStart()
    const word = /word-\d+/.exec(node.data.slice(offset))?.[0]
    if (!word) throw new Error('No word at the spread’s start')

    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await expect.element(spreadFlow).not.toBeInTheDocument()
    await vi.waitFor(() => {
      const text = document.querySelector('#reader-content [data-highlight-root] p')?.firstChild
      if (!(text instanceof Text)) throw new Error('No paragraph')
      const at = text.data.indexOf(`${word} `)
      const range = document.createRange()
      range.setStart(text, at)
      range.setEnd(text, at + word.length)
      const rect = range.getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(0)
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight / 2)
    })
  })
})

describe('Reader in two columns, when the type changes', () => {
  /** A spread far enough in for its first words to be in another one once the text before them widens or narrows. */
  const FAR = 9
  const settings = page.getByRole('button', { name: 'Settings', exact: true }).last()
  /** Presses a choice's tile, which covers its radio. */
  const choose = (group: string, choice: string) =>
    page.getByRole('radiogroup', { name: group }).getByText(choice, { exact: true }).click()
  /** The box of a whole word of the long paragraph. */
  const wordBox = (word: string) => {
    const text = document.querySelector('#reader-content [data-highlight-root] p')?.firstChild
    if (!(text instanceof Text)) throw new Error('No paragraph')
    const at = text.data.indexOf(`${word} `)
    const range = document.createRange()
    range.setStart(text, at)
    range.setEnd(text, at + word.length)
    return range.getBoundingClientRect()
  }
  const wordShown = (word: string) => {
    const box = flowElement().getBoundingClientRect()
    const rect = wordBox(word)
    return rect.left >= box.left - 1 && rect.right <= box.right + 1
  }

  it.each([
    { group: 'Text weight', choice: 'Light' },
    { group: 'Letter spacing', choice: 'Wider' },
  ])(
    'shows the spread with the words read after a new $group, though the text’s box stays as it was',
    async (setting) => {
      savePrefs({ spread: true, fontSize: 23 })
      await mountReader({ content: longParagraph })
      await expect.element(spreadFlow).toBeInTheDocument()
      /** As tall as it could ever need to be, so nothing that watches its size hears of the change. */
      const root = document.querySelector<HTMLElement>('#reader-content [data-highlight-root]')
      if (!root) throw new Error('No page text')
      root.style.height = '60000px'
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      for (let i = 1; i <= FAR; i++) {
        await userEvent.keyboard('{ArrowRight}')
        await vi.waitFor(() => expect(shownIndex()).toBe(i))
      }
      const { node, offset } = textAtSpreadStart()
      const word = /word-\d+/.exec(node.data.slice(offset))?.[0]
      if (!word) throw new Error('No word at the spread’s start')
      expect(wordShown(word)).toBe(true)
      const width = wordBox(word).width

      await settings.click()
      await choose(setting.group, setting.choice)

      await vi.waitFor(() => expect(wordBox(word).width).not.toBe(width))
      await vi.waitFor(() => expect(wordShown(word)).toBe(true))
      expect(shownIndex(), 'the words moved to another spread').not.toBe(FAR)
      expect(aligned(shownIndex())).toBe(true)
    },
  )

  it('shows the spread with the words read once a font of the reader’s own arrives late', async () => {
    await fontOnDevice.store().save('regular', await fontFile('static', 'Mine.woff'))
    fontOnDevice.reload()
    let find: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      find = resolve
    })
    const match = fontOnDevice.caches.match.bind(fontOnDevice.caches)
    vi.spyOn(fontOnDevice.caches, 'match').mockImplementation(async (...args) => {
      await held
      return match(...args)
    })
    savePrefs({ spread: true, fontSize: 23, ownFont: true })
    await mountReader({ content: longParagraph })
    await expect.element(spreadFlow).toBeInTheDocument()
    /** The text is hidden for a moment first, in case the font comes in time. */
    await vi.waitFor(() => expect(getComputedStyle(flowElement()).visibility).toBe('visible'))
    const root = document.querySelector<HTMLElement>('#reader-content [data-highlight-root]')
    if (!root) throw new Error('No page text')
    root.style.height = '60000px'
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    for (let i = 1; i <= FAR; i++) {
      await userEvent.keyboard('{ArrowRight}')
      await vi.waitFor(() => expect(shownIndex()).toBe(i))
    }
    const { node, offset } = textAtSpreadStart()
    const word = /word-\d+/.exec(node.data.slice(offset))?.[0]
    if (!word) throw new Error('No word at the spread’s start')
    const width = wordBox(word).width

    find()

    await vi.waitFor(() => expect(wordBox(word).width).not.toBe(width))
    await vi.waitFor(() => expect(wordShown(word)).toBe(true))
    expect(shownIndex()).not.toBe(FAR)
  })

  it('shows the spread with the words read when a font of the reader’s own brings more weights', async () => {
    await fontOnDevice.store().save('regular', await fontFile('static', 'Mine.woff'))
    savePrefs({ spread: true, fontSize: 23, ownFont: true, weight: 'light' })
    await mountReader({ content: longParagraph })
    await expect.element(spreadFlow).toBeInTheDocument()
    const weight = () => document.documentElement.style.getPropertyValue('--reader-weight')
    expect(weight()).toBe('400')
    const root = document.querySelector<HTMLElement>('#reader-content [data-highlight-root]')
    if (!root) throw new Error('No page text')
    root.style.height = '60000px'
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    for (let i = 1; i <= FAR; i++) {
      await userEvent.keyboard('{ArrowRight}')
      await vi.waitFor(() => expect(shownIndex()).toBe(i))
    }
    const { node, offset } = textAtSpreadStart()
    const word = /word-\d+/.exec(node.data.slice(offset))?.[0]
    if (!word) throw new Error('No word at the spread’s start')

    await fontOnDevice.store().save('regular', await fontFile('variable', 'Variable.woff2'))

    await vi.waitFor(() => expect(weight()).toBe('300'))
    await vi.waitFor(() => expect(wordShown(word)).toBe(true))
  })

  it('keeps a highlight on the same words', async () => {
    const id = '7a1c0000-0000-4000-8000-000000000200'
    const text = 'word-200 word-201'
    const start = Array.from({ length: 199 }, (_, i) => `word-${i + 1} `).join('').length
    CSS.highlights.clear()
    account.getBookHighlights.mockResolvedValue({
      state: 'ready',
      highlights: [
        {
          id,
          color: 'green',
          style: 'fill',
          note: null,
          tags: [],
          text,
          status: 'ok',
          place: {
            chapterIndex: 0,
            chapterTitle: 'History',
            chapter: 'history',
            page: 1,
            pageHref: '/read/essays/history',
            href: `/read/essays/history#highlight-${id}`,
            label: 'Ch. 1 · p. 1',
            position: 0,
            start,
            end: start + text.length,
          },
          createdAt: '2026-11-01T10:00:00Z',
          updatedAt: '2026-11-01T10:00:00Z',
        },
      ],
    })
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
    await mountReader({ content: longParagraph, signedIn: true })
    await expect.element(spreadFlow).toBeInTheDocument()
    const marked = () => [...(CSS.highlights.get('hl-green') ?? [])].map((range) => range.toString())
    await vi.waitFor(() => expect(marked()).toEqual([text]))
    const width = wordBox('word-200').width

    await settings.click()
    for (const [group, choice] of [
      ['Text weight', 'Bold'],
      ['Letter spacing', 'Wider'],
    ] as const)
      await choose(group, choice)

    await vi.waitFor(() => expect(wordBox('word-200').width).toBeGreaterThan(width))
    expect(marked()).toEqual([text])
  })
})

describe('Reader in two columns of a printed page', () => {
  it('opens a gloss’s meaning just below the word, in whichever column the word is', async () => {
    await mountReader({ at: '/read/confessions/7', content: glossedPage })
    await expect.element(spreadFlow).toBeInTheDocument()
    const gloss = page.getByTestId('reader-gloss')
    for (let i = 0; i < 6 && !inFlow(gloss.element()); i++) {
      await userEvent.keyboard('{ArrowRight}')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(inFlow(gloss.element())).toBe(true)
    const box = flowElement().getBoundingClientRect()
    const word = gloss.element().getBoundingClientRect()
    const pastFirstColumn = shownIndex() > 0 || word.left > box.left + box.width / 2
    expect(pastFirstColumn, 'the word past the page’s first column').toBe(true)

    await gloss.click()
    const meaning = page.getByTestId('reader-gloss-meaning')
    await expect.element(meaning).toHaveTextContent('Scholastic theology')
    /** Its fade-in moves it a little as it comes in. */
    await Promise.all(
      meaning
        .element()
        .getAnimations()
        .map((animation) => animation.finished),
    )
    const shown = meaning.element().getBoundingClientRect()
    expect(Math.abs(shown.top - (word.bottom + 8))).toBeLessThan(2)
    expect(shown.left).toBeLessThan(word.right)
    expect(shown.right).toBeGreaterThan(word.left)
  })
})
