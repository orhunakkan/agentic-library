import '~/client/styles/app.css'
import { I18nProvider } from '@lingui/react'
import { useRouterState } from '@tanstack/react-router'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import type * as BrowserReadAloud from '~/client/features/read-aloud/browser-read-aloud'
import { Page } from '~/client/features/reader/Page'
import { DEFAULT_PREFS, PREFS_AT_KEY, PREFS_KEY, type ReaderPrefs } from '~/client/features/reader/prefs'
import { Reader } from '~/client/features/reader/Reader'
import { SPREAD_GAP } from '~/client/features/reader/spread'
import type { ReaderPage } from '~/server/books/book'
import { readerParams } from '~/shared/content/position'
import { buildReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import type { HighlightView } from '~/shared/highlights/group'
import { chapterPageText } from '~/shared/highlights/page-text'
import type { NoteLinkView } from '~/shared/notes/contract'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { useForcedColors } from '../../../../support/client/forced-colors'
import { testI18n } from '../../../../support/client/i18n'
import { selectPhrase } from '../../../../support/client/page-text'
import { withPlayer } from '../../../../support/client/player'
import { deviceVoice, type FakeSpeech, fakeSpeech } from '../../../../support/client/read-aloud'
import { mountAt } from '../../../../support/client/router'

/** The scroll layout's page loads and the chapter's listings, which these tests never reach. */
const getReaderPage = vi.hoisted(() => vi.fn<(options: unknown) => Promise<ReaderPage>>())
vi.mock('~/server/functions', () => ({
  getReaderPage,
  searchInBook: vi.fn(),
  getSpeechChapter: vi.fn(),
  getChapterListings: vi.fn(),
}))
/** What a signed-in reader loads: the tests that need it answer it, and the rest is refused. */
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

const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }

const FILLER =
  '吾輩は<ruby>猫<rt data-highlight-skip>ねこ</rt></ruby>である。名前はまだ無い。どこで生れたかとんと<ruby>見当<rt data-highlight-skip>けんとう</rt></ruby>がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。'

/** Paragraphs `from` to `to` of a page, numbered, each a few lines long. */
const paragraphs = (label: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `<p>${label}の${from + i}番。${FILLER}</p>`).join('')

/** A picture as tall as 1,600 px, which must shrink to its screen. */
const PICTURE =
  '<figure><a href="/images/essays/tower.svg"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%221600%22/%3E" alt="高い塔" width="800" height="1600"></a><figcaption>塔の絵</figcaption></figure>'
const TABLE = `<table><thead><tr>${Array.from({ length: 12 }, (_, i) => `<th>見出し番号${i + 1}</th>`).join('')}</tr></thead><tbody><tr>${Array.from({ length: 12 }, (_, i) => `<td>${'値'.repeat(4)}${i + 1}</td>`).join('')}</tr></tbody></table>`
const CODE = `<pre data-lang="javascript">${Array.from({ length: 80 }, (_, i) => `const line${i + 1} = ${i + 1}`).join('\n')}</pre>`
const FORMULA = '<p><math display="block"><mi>x</mi><mo>=</mo><mn>1</mn></math></p>'

const novel: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: '第一章',
      pages: [
        `${paragraphs('一頁', 1, 40)}<p>12月<em>大切</em>な<a data-chapter="2">次の章</a>!?</p>${paragraphs('一頁', 41, 60)}`,
        paragraphs('二頁', 1, 60),
        `<p>表の前。</p>${TABLE}<p>表の後。</p>${CODE}<p>コードの後。</p>${PICTURE}<p>絵の後<sup class="note-ref"><button type="button" data-note="1" aria-label="Note 1">1</button></sup>。</p>${FORMULA}<p>式の後。</p><aside class="notes" role="doc-endnotes" aria-label="Notes"><ol><li data-note-body="1" data-mark="1"><p>注の文。</p></li></ol></aside>`,
      ],
    },
    { id: 'ch_2', slug: 'self-reliance', title: '第二章', pages: [paragraphs('章', 1, 5)] },
    {
      id: 'ch_3',
      slug: 'compensation',
      title: '第三章',
      pages: [
        paragraphs('章', 1, 2),
        `${TABLE}<p>後。</p>`,
        `${CODE.replace('line1 =', `${'line'.repeat(60)} =`)}<p>後。</p>`,
        `${PICTURE.replace('height="1600"', 'height="100"').replace('height=%221600%22', 'height=%22100%22')}<p>後。</p>`,
      ],
    },
  ],
}

/** A view of the novel, set vertically unless `vertical` is false. */
function viewAt(pathname: string, vertical = true, language = 'ja') {
  const params = readerParams(pathname)
  const meta = { ...metaFor('essays'), language, ...(vertical ? { vertical: true as const } : {}) }
  return params && buildReaderView({ meta, catalog: fixtureCatalog }, novel, params.part, params.n)
}

function RoutedReader({ signedIn, language }: { signedIn: boolean; language?: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const view = viewAt(pathname, true, language)
  if (!view) return <p>No such page</p>
  return <Reader view={view} signedIn={signedIn} />
}

function savePrefs(patch: Partial<ReaderPrefs>) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, ...patch }))
}

async function mountReader({
  at = '/read/essays/history',
  signedIn = false,
  language,
}: {
  at?: string
  signedIn?: boolean
  language?: string
} = {}) {
  const router = await mountAt(
    at,
    <SiteMotion>
      <div aria-hidden style={{ position: 'sticky', top: 0, height: 'var(--site-nav-h)' }} />
      {withPlayer(<RoutedReader signedIn={signedIn} language={language} />, false)}
    </SiteMotion>,
  )
  await expect.element(page.getByTestId('reader-page-nav')).toBeInTheDocument()
  await settled()
  return router
}

beforeEach(async () => {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  document.documentElement.removeAttribute('data-reader-vertical')
  for (const load of Object.values(account)) load.mockRejectedValue(new Error('Not needed here'))
  window.scrollTo({ top: 0 })
  await page.viewport(DESKTOP.width, DESKTOP.height)
})

const verticalFlow = page.getByTestId('reader-vertical')
const flowElement = () => verticalFlow.element() as HTMLElement
const pitch = () => flowElement().clientHeight + SPREAD_GAP
/** The screen shown, by the flow's scroll. */
const shownIndex = () => Math.round(flowElement().scrollTop / pitch())
const screenCount = () => Math.ceil(flowElement().scrollHeight / pitch())
const aligned = () => Math.abs(flowElement().scrollTop - shownIndex() * pitch()) < 1
const nextFrames = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))))
/** Waits until the page is measured, and its type and layout have settled. */
async function settled() {
  await expect.element(verticalFlow).toHaveAttribute('data-measured', 'on')
  await document.fonts.ready
  await nextFrames()
}

const at = (router: Awaited<ReturnType<typeof mountReader>>) => router.state.location.pathname
const textRoot = () => document.querySelector<HTMLElement>('#reader-content [data-highlight-root]') as HTMLElement

/** The paragraph that begins with `text`. */
const paragraph = (text: string) => {
  const found = [...textRoot().querySelectorAll('p')].find((p) => p.textContent?.startsWith(text))
  if (!found) throw new Error(`No paragraph “${text}”`)
  return found
}
/** The boxes of an element's lines, or the box of one kept whole. */
const linesOf = (el: Element) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
}
/** Whether a box shows whole on the screen. */
const onScreen = (box: DOMRect) => {
  const flow = flowElement().getBoundingClientRect()
  return (
    box.top >= flow.top - 1 && box.bottom <= flow.bottom + 1 && box.left >= flow.left - 1 && box.right <= flow.right + 1
  )
}
const shows = (el: Element) => linesOf(el).some(onScreen)
/** The first line of an element shows. */
const starts = (el: Element) => {
  const [first] = linesOf(el)
  return first !== undefined && onScreen(first)
}

/** Every line of the page's text that a screen's edge cuts, as a box partly inside the flow. */
function cutLines(): DOMRect[] {
  const flow = flowElement().getBoundingClientRect()
  return [...textRoot().querySelectorAll(':scope > p')].flatMap(linesOf).filter((box) => {
    const showsSome =
      box.bottom > flow.top + 1 && box.top < flow.bottom - 1 && box.right > flow.left + 1 && box.left < flow.right - 1
    return showsSome && !onScreen(box)
  })
}

/** Taps the page at `x`, `y` with a finger. */
function tap(x: number, y: number) {
  touch(x, y, 0)
}
/** Swipes a finger `dx` pixels across the page from `x`, `y`. */
function touch(x: number, y: number, dx: number) {
  const target = document.elementFromPoint(x, y)
  if (!target) throw new Error(`Nothing on screen at ${x}, ${y}`)
  const start = new Touch({ identifier: 4, target, clientX: x, clientY: y })
  const end = new Touch({ identifier: 4, target, clientX: x + dx, clientY: y })
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [start] }))
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [end] }))
}

describe.each([
  ['a phone', PHONE],
  ['a desktop', DESKTOP],
])('Reader of a vertical book on %s', (_, size) => {
  /** With the Contents panel hidden, so the sheet's edges are where a tap turns the page. */
  beforeEach(async () => {
    savePrefs({ sidebarHidden: true })
    await page.viewport(size.width, size.height)
  })

  it('runs its lines down and from right to left, on screens that cut no line, clear of the bars', async () => {
    await mountReader()
    const lines = linesOf(paragraph('一頁の1番'))
    const first = lines.slice(0, 3)
    expect(
      first.map((part) => part.top),
      'down the first line',
    ).toEqual(first.map((part) => part.top).toSorted((a, b) => a - b))
    expect(new Set(first.map((part) => Math.round(part.left + part.width / 2))).size).toBe(1)
    expect(lines.at(-1)?.right, 'the last line, left of the first').toBeLessThanOrEqual(first[0]?.left ?? 0)
    const box = flowElement().getBoundingClientRect()
    expect(document.getElementById('reader-content')?.getAttribute('dir')).toBe('ltr')
    const bar = page.getByTestId('reader-page-nav').element().getBoundingClientRect()
    expect(box.bottom).toBeLessThanOrEqual(bar.top)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(window.innerWidth)
    expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(window.innerHeight)

    const count = screenCount()
    expect(count).toBeGreaterThan(3)
    for (let index = 0; index < count; index++) {
      await vi.waitFor(() => expect(shownIndex()).toBe(index))
      expect(aligned()).toBe(true)
      expect(cutLines(), `screen ${index + 1}`).toEqual([])
      if (index < count - 1) await userEvent.keyboard('{PageDown}')
    }
    expect(shows(paragraph('一頁の60番'))).toBe(true)
  })

  it('steps a screen at a time with the keys, taps and swipes, leftward, and then turns the page', async () => {
    const router = await mountReader()
    const middle = size.height / 2
    const steps = [
      () => userEvent.keyboard('{ArrowLeft}'),
      () => userEvent.keyboard(' '),
      () => tap(flowElement().getBoundingClientRect().left + 4, middle),
      () => touch(size.width / 2, middle, 120),
    ]
    for (const [i, step] of steps.entries()) {
      await step()
      await vi.waitFor(() => expect(shownIndex()).toBe(i + 1))
      expect(at(router)).toBe('/read/essays/history')
    }
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(shownIndex()).toBe(3))
    touch(size.width / 2, middle, -120)
    await vi.waitFor(() => expect(shownIndex()).toBe(2))
    tap(flowElement().getBoundingClientRect().right - 4, middle)
    await vi.waitFor(() => expect(shownIndex()).toBe(1))

    for (let index = 1; index < screenCount(); index++) await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(at(router)).toBe('/read/essays/history/2'))
    await vi.waitFor(() => expect(starts(paragraph('二頁の1番'))).toBe(true))
    expect(shownIndex()).toBe(0)
    await settled()

    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(at(router)).toBe('/read/essays/history'))
    await vi.waitFor(() => expect(shows(paragraph('一頁の60番'))).toBe(true))
    expect(shownIndex()).toBe(screenCount() - 1)
  })

  it('keeps a wide table, a long listing, a tall picture and a formula whole and no larger than the screen', async () => {
    await mountReader({ at: '/read/essays/history/3' })
    const box = flowElement().getBoundingClientRect()
    for (const selector of ['table', 'pre', 'figure', 'img', 'math']) {
      const el = textRoot().querySelector(selector) as HTMLElement
      expect(getComputedStyle(el).writingMode, selector).toBe('horizontal-tb')
      const rect = el.getBoundingClientRect()
      expect(rect.width, selector).toBeGreaterThan(0)
      expect(rect.width, selector).toBeLessThanOrEqual(box.width + 1)
      expect(rect.height, selector).toBeLessThanOrEqual(box.height + 1)
      expect(el.getClientRects(), `${selector} in one piece`).toHaveLength(1)
      const top = rect.top - box.top + flowElement().scrollTop
      expect(Math.floor(top / pitch()), `${selector} on one screen`).toBe(Math.floor((top + rect.height - 2) / pitch()))
    }
    const listing = textRoot().querySelector('pre') as HTMLElement
    expect(listing.scrollHeight).toBeGreaterThan(listing.clientHeight)
    expect(listing.tabIndex).toBe(0)
    const table = textRoot().querySelector('table') as HTMLElement
    if (size === PHONE) expect(table.scrollWidth).toBeGreaterThan(table.clientWidth)
    for (const text of ['表の前', '表の後', 'コードの後', '絵の後', '式の後']) {
      const [line] = linesOf(paragraph(text))
      for (const el of textRoot().querySelectorAll('table, pre, figure, math')) {
        const other = el.getBoundingClientRect()
        const apart =
          !line ||
          line.right <= other.left + 1 ||
          line.left >= other.right - 1 ||
          line.bottom <= other.top + 1 ||
          line.top >= other.bottom - 1
        expect(apart, `${text} clear of the ${el.tagName}`).toBe(true)
      }
    }
  })

  it.each([
    ['table', 2],
    ['pre', 3],
    ['figure', 4],
  ])('cuts nothing off a wide %s that starts its page', async (selector, pageNumber) => {
    await mountReader({ at: `/read/essays/compensation/${pageNumber}` })
    const flow = flowElement().getBoundingClientRect()
    const box = (textRoot().querySelector(selector) as HTMLElement).getBoundingClientRect()
    expect(box.left).toBeGreaterThanOrEqual(flow.left - 1)
    expect(box.right).toBeLessThanOrEqual(flow.right + 1)
  })

  it('has no accessibility problems', async () => {
    await mountReader({ at: '/read/essays/history/3' })
    await vi.waitFor(() =>
      expect(getComputedStyle(document.getElementById('reader-content') as Element).opacity).toBe('1'),
    )
    await expectNoAxeViolations(document.body)
  })
})

describe('Reader of a vertical book', () => {
  it('steps with the side arrows, the left one forward, named for the part of the page they show', async () => {
    savePrefs({ sidebarHidden: true })
    const router = await mountReader()
    const next = page.getByTestId('reader-next-arrow')
    const back = page.getByTestId('reader-previous-arrow')
    await expect.element(next).toHaveAccessibleName('Next part of the page')
    expect(next.element().getBoundingClientRect().left).toBeLessThan(back.element().getBoundingClientRect().left)
    await next.click()
    await vi.waitFor(() => expect(shownIndex()).toBe(1))
    await expect.element(back).toHaveAccessibleName('Previous part of the page')
    await back.click()
    await vi.waitFor(() => expect(shownIndex()).toBe(0))
    expect(at(router)).toBe('/read/essays/history')
    const nextPage = page.getByTestId('reader-next-page').element().getBoundingClientRect()
    expect(nextPage.left, 'the page bar runs right to left too').toBeLessThan(window.innerWidth / 2)
  })

  it.each([{ layout: 'scroll' }, { spread: true }] as const)(
    'reads in pages with %o saved, and leaves the setting as it was',
    async (patch) => {
      savePrefs(patch)
      const before = localStorage.getItem(PREFS_KEY)
      await page.viewport(1920, 1080)
      await mountReader()
      expect(document.querySelector('.reader-spread')).toBeNull()
      expect(document.querySelector('[data-page-href]')).toBeNull()
      expect(document.documentElement.getAttribute('data-reader-layout')).toBe('pages')
      await userEvent.keyboard('{PageDown}')
      await vi.waitFor(() => expect(shownIndex()).toBe(1))
      expect(localStorage.getItem(PREFS_KEY)).toBe(before)
    },
  )

  it('keeps the text read as the window and the type change', async () => {
    await mountReader()
    for (let i = 0; i < 3; i++) await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(3))
    const read = [...textRoot().querySelectorAll('p')].find(starts) as HTMLElement
    await page.viewport(700, 620)
    await vi.waitFor(() => expect(shows(read)).toBe(true))
    expect(aligned()).toBe(true)
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await vi.waitFor(() => expect(shows(read)).toBe(true))

    await page.getByTestId('reader-settings').last().click()
    for (let i = 0; i < 3; i++) await page.getByTestId('reader-settings-font-larger').click()
    await vi.waitFor(() => expect(shows(read)).toBe(true))
    expect(cutLines()).toEqual([])
  })

  it('shows the screen of a highlight a #highlight- link names, and paints the words alone', async () => {
    const text = '一頁の50番。'
    const start = chapterPageText(novel.chapters[0]?.pages[0] ?? '').indexOf(text)
    const id = '7a1c0000-0000-4000-8000-000000000120'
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
        chapterTitle: '第一章',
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
    await vi.waitFor(() => expect([...(CSS.highlights.get('hl-green') ?? [])][0]?.toString()).toBe(text))
    await vi.waitFor(() => expect(starts(paragraph(text))).toBe(true))
    expect(shownIndex()).toBeGreaterThan(0)
    expect(aligned()).toBe(true)
  })

  it('shows the next screen as read aloud moves on to it', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: novel })
    onTestFinished(() => {
      speech.current = null
    })
    await mountReader()
    const last = [...textRoot().querySelectorAll('p')].filter(shows).at(-1) as HTMLElement
    const next = last.nextElementSibling as HTMLElement
    const opening = `${last.textContent?.split('。')[0]}。`
    selectPhrase(last, '番')
    await page.getByRole('button', { name: 'Read aloud from here' }).click()
    await vi.waitFor(() => expect(speech.current?.said.at(-1)).toContain('番'))
    expect(opening).toContain('番')
    for (let i = 0; i < 12 && !starts(next); i++) {
      speech.current?.finish()
      await nextFrames()
    }
    expect(starts(next)).toBe(true)
    expect(shownIndex()).toBe(1)
    expect(aligned()).toBe(true)
  })

  it('shows the screen of a link Tab moves to', async () => {
    await mountReader()
    const link = textRoot().querySelector('a[data-chapter]') as HTMLElement
    expect(shows(link)).toBe(false)
    document.getElementById('reader-content')?.focus()
    for (let i = 0; i < 4 && document.activeElement !== link; i++) await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(link)
    await vi.waitFor(() => expect(shows(link)).toBe(true))
    expect(aligned()).toBe(true)
  })

  it('stands short numbers upright, dots what is emphasised, and shows furigana beside its word', async () => {
    await mountReader()
    const line = paragraph('12月')
    const numbers = [...line.querySelectorAll('.tcy')]
    expect(numbers.map((el) => el.textContent)).toEqual(['12', '!?'])
    const [number] = numbers
    if (!number) throw new Error('No number')
    const square = number.getBoundingClientRect()
    expect(Math.abs(square.width - square.height), 'one character’s square').toBeLessThan(square.width / 2)
    const emphasis = getComputedStyle(line.querySelector('em') as Element)
    expect([emphasis.fontStyle, emphasis.textEmphasisStyle]).toEqual(['normal', 'sesame'])
    const ruby = paragraph('一頁の1番').querySelector('ruby') as HTMLElement
    const reading = ruby.querySelector('rt')?.getBoundingClientRect()
    const word = linesOf(ruby.firstChild?.parentElement as Element)[0]
    expect(reading && word && reading.left >= word.left).toBe(true)
  })

  it.each([
    ['ja', 'literata', /^"Hiragino Mincho ProN".*"Noto Serif JP", serif$/],
    ['ja-JP', 'geist', /^"Hiragino Sans".*"Noto Sans JP", sans-serif$/],
    ['zh', 'source-serif', /^"Songti SC"/],
    ['zh-TW', 'atkinson', /^"PingFang TC"/],
    ['zh-Hant-HK', 'literata', /^"Songti TC"/],
    ['yue', 'literata', /^"Songti TC"/],
    ['ko', 'literata', /^AppleMyungjo/],
    ['en', 'literata', /^"Literata Variable"/],
  ] as const)('draws %s text, with %s chosen, in the system’s font of its language', async (language, font, family) => {
    savePrefs({ font })
    await mountReader({ language })
    const text = getComputedStyle(paragraph('一頁の1番')).fontFamily
    expect(text).toMatch(family)
    expect(getComputedStyle(page.getByTestId('reader-chapter-title').element()).fontFamily).toBe(text)
  })

  it('keeps Run on its listing, which scrolls by its own keys until its end', async () => {
    await mountReader({ at: '/read/essays/history/3' })
    const listing = textRoot().querySelector('pre') as HTMLElement
    const run = page.getByTestId('run-open')
    await expect.element(run).toBeInTheDocument()
    await vi.waitFor(() => {
      const box = listing.getBoundingClientRect()
      const button = run.element().getBoundingClientRect()
      expect(Math.abs(button.top - box.top - 6)).toBeLessThan(2)
      expect(Math.abs(box.right - button.right - 6)).toBeLessThan(2)
      expect(button.width).toBeGreaterThan(button.height)
    })
    listing.focus()
    await vi.waitFor(() => expect(onScreen(listing.getBoundingClientRect())).toBe(true))
    const shown = shownIndex()
    await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(listing.scrollTop).toBeGreaterThan(0))
    expect(shownIndex()).toBe(shown)
    listing.scrollTop = listing.scrollHeight
    await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(shown + 1))
  })

  it('opens a footnote and the picture viewer', async () => {
    await mountReader({ at: '/read/essays/history/3' })
    const marker = textRoot().querySelector<HTMLElement>('[data-note]') as HTMLElement
    marker.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('dialog').getByText('注の文。')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    const picture = textRoot().querySelector<HTMLElement>('figure a') as HTMLElement
    picture.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('dialog')).toBeVisible()
  })

  it('shows a handwritten note in the text whole, on one screen, across the page', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    const passage = '一頁の3番。'
    const note: NoteLinkView = {
      noteId: '6f1c0000-0000-4000-8000-000000000001',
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
        chapterTitle: '第一章',
        chapter: 'history',
        page: 1,
        pageHref: '/read/essays/history',
        label: 'Ch. 1 · p. 1',
        position: 0,
      },
      strip: {
        start: chapterPageText(novel.chapters[0]?.pages[0] ?? '').indexOf(passage),
        height: 2970,
        text: null,
      },
    }
    account.getBookNoteLinks.mockResolvedValue({ state: 'ready', pageColor: 'light', links: [note] })
    await mountReader({ signedIn: true })
    await vi.waitFor(() => expect(document.querySelector('[data-ink-strip]')).not.toBeNull())
    const strip = document.querySelector('[data-ink-strip]') as HTMLElement
    expect(getComputedStyle(strip).writingMode).toBe('horizontal-tb')
    const rect = strip.getBoundingClientRect()
    expect(strip.getClientRects()).toHaveLength(1)
    expect(rect.width).toBeLessThanOrEqual(flowElement().clientWidth + 1)
    expect(rect.width).toBeGreaterThan(200)
    expect(rect.height).toBeLessThanOrEqual(flowElement().clientHeight + 1)
    expect(strip.previousElementSibling?.textContent).toContain(passage)
    expect(strip.scrollHeight, 'all of it shows').toBeLessThanOrEqual(strip.clientHeight + 1)
  })
})

describe('Reader of a vertical book, with its settings and tools', () => {
  const settings = page.getByRole('button', { name: 'Settings', exact: true }).last()
  const verticalText = page.getByRole('switch', { name: 'Vertical text' })
  /** The first paragraph that starts in view below the bars, once the page is horizontal. */
  const inWindow = (el: Element) => {
    const box = el.getBoundingClientRect()
    return box.bottom > 60 && box.top < window.innerHeight - 60
  }

  it('turns horizontal at the text read, and back, with the switch', async () => {
    await mountReader()
    for (let i = 0; i < 4; i++) await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(4))
    const text = [...textRoot().querySelectorAll('p')].find(starts)?.textContent ?? ''
    await settings.click()
    await verticalText.click()
    await expect.element(verticalFlow).not.toBeInTheDocument()
    expect(getComputedStyle(textRoot()).writingMode).toBe('horizontal-tb')
    await vi.waitFor(() => expect(inWindow(paragraph(text.slice(0, 12)))).toBe(true))
    expect(window.scrollY).toBeGreaterThan(200)

    /** From the keyboard, as a click by the test first scrolls the window. */
    await userEvent.keyboard(' ')
    await settled()
    await vi.waitFor(() => expect(shows(paragraph(text.slice(0, 12)))).toBe(true))
    expect(window.scrollY).toBe(0)
    expect(aligned()).toBe(true)
  })

  it('keeps the text read between vertical text and two columns', async () => {
    savePrefs({ spread: true })
    await page.viewport(1920, 1080)
    await mountReader()
    for (let i = 0; i < 3; i++) await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(3))
    const text = ([...textRoot().querySelectorAll('p')].find(starts)?.textContent ?? '').slice(0, 12)
    await settings.click()
    await verticalText.click()
    const spreadFlow = page.getByTestId('reader-spread')
    await expect.element(spreadFlow).toBeInTheDocument()
    const inSpread = () => {
      const flow = spreadFlow.element().getBoundingClientRect()
      return linesOf(paragraph(text)).some((box) => box.left >= flow.left - 1 && box.right <= flow.right + 1)
    }
    await vi.waitFor(() => expect(inSpread()).toBe(true))
    await verticalText.click()
    await settled()
    await vi.waitFor(() => expect(shows(paragraph(text))).toBe(true))
  })

  it('keeps the text read between the scroll layout and vertical pages, and the layout saved', async () => {
    savePrefs({ vertical: false, layout: 'scroll' })
    document.documentElement.setAttribute('data-reader-vertical', 'off')
    await mountAt('/read/essays/history', withPlayer(<RoutedReader signedIn={false} />, false))
    await vi.waitFor(() => expect(document.querySelector('[data-page-href]')).not.toBeNull())
    await document.fonts.ready
    window.scrollBy({ top: paragraph('一頁の30番').getBoundingClientRect().top - 90 })
    await settings.click()
    /** From the keyboard, as a click by the test first scrolls the window. */
    verticalText.element().focus({ preventScroll: true })
    await userEvent.keyboard(' ')
    await settled()
    expect(document.querySelector('[data-page-href]')).toBeNull()
    await vi.waitFor(() => expect(shows(paragraph('一頁の30番'))).toBe(true))
    expect(window.scrollY).toBe(0)

    const text = ([...textRoot().querySelectorAll('p')].find(starts)?.textContent ?? '').slice(0, 8)
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(document.querySelector('[data-page-href]')).not.toBeNull())
    await vi.waitFor(() => expect(inWindow(paragraph(text))).toBe(true))
    expect(window.scrollY).toBeGreaterThan(200)
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({ layout: 'scroll', vertical: false })
  })

  it('opens horizontally from its top where vertical text was turned off', async () => {
    document.documentElement.setAttribute('data-reader-vertical', 'off')
    savePrefs({ vertical: false })
    await mountAt('/read/essays/history', withPlayer(<RoutedReader signedIn={false} />, false))
    await expect.element(page.getByTestId('reader-chapter-title')).toBeVisible()
    await expect.element(verticalFlow).not.toBeInTheDocument()
    await nextFrames()
    expect(window.scrollY).toBe(0)
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(textRoot().textContent).toContain('二頁の1番'))
  })

  it.each([PHONE, { width: 820, height: 1180 }, DESKTOP])(
    'is as tall before it is measured as after at %o, so the page doesn’t jump',
    async (size) => {
      await page.viewport(size.width, size.height)
      await mountReader()
      const article = document.getElementById('reader-content') as HTMLElement
      const measured = flowElement().getBoundingClientRect()
      /** As the server writes it, without the measurements set on it. */
      article.style.removeProperty('--reader-spread-h')
      article.style.removeProperty('--reader-vertical-w')
      const before = flowElement().getBoundingClientRect()
      expect(Math.abs(before.height - measured.height)).toBeLessThanOrEqual(1)
      expect(before.width).toBe(measured.width)
    },
  )

  it('stops auto-scroll, which the switch can turn on under', async () => {
    savePrefs({ vertical: false })
    document.documentElement.setAttribute('data-reader-vertical', 'off')
    await mountAt('/read/essays/history', withPlayer(<RoutedReader signedIn={false} />, false))
    await expect.element(page.getByTestId('reader-chapter-title')).toBeVisible()
    await settings.click()
    await page.getByRole('button', { name: 'Auto-scroll' }).click()
    const bar = page.getByTestId('reader-auto-scroll')
    await expect.element(bar).toBeInTheDocument()
    await settings.click()
    await verticalText.click()
    await settled()
    await expect.element(bar).not.toBeInTheDocument()
  })

  it.each([PHONE, DESKTOP])(
    'highlights a whole paragraph dragged over with the mouse, the toolbar within %o',
    async (size) => {
      await page.viewport(size.width, size.height)
      account.getBookHighlights.mockResolvedValue({ state: 'ready', highlights: [] })
      account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links: [], pageColor: 'auto' })
      await mountReader({ signedIn: true })
      /** Dragged from the paragraph's first character, at its top right, to its last, at the end of its last line. */
      /** Whole on the first screen, and on a desktop far enough in for the toolbar to be centred on its last line. */
      const opening = size === PHONE ? '一頁の1番。' : '一頁の2番。'
      const line = paragraph(opening)
      const whole = line.getBoundingClientRect()
      const lineEnd = linesOf(line).at(-1)
      if (!lineEnd) throw new Error('No lines')
      await userEvent.dragAndDrop(line, line, {
        sourcePosition: { x: whole.width - 10, y: 2 },
        targetPosition: { x: lineEnd.left - whole.left + lineEnd.width / 2, y: lineEnd.bottom - whole.top - 2 },
      })
      const toolbar = page.getByTestId('selection-toolbar')
      await expect.element(toolbar).toBeInTheDocument()
      const box = toolbar.element().getBoundingClientRect()
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.bottom).toBeLessThanOrEqual(size.height)
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(size.width)
      const last = linesOf(line).at(-1)
      if (!last) throw new Error('No lines')
      if (size === DESKTOP) {
        /** Placed by the widest it can be, which its own labels may not fill. */
        const { style } = toolbar.element() as HTMLElement
        const centre = Number.parseFloat(style.left) + Number.parseFloat(style.maxWidth) / 2
        expect(Math.abs(centre - (last.left + last.width / 2))).toBeLessThan(2)
      }

      const sent: unknown[] = []
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (String(input) === '/account/highlights/new') sent.push(JSON.parse(String(init?.body)))
        return Response.json({}, { status: 500 })
      })
      await toolbar.getByRole('button', { name: 'Highlight', exact: true }).click()
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      expect(sent[0], 'its words, without the readings').toMatchObject({
        /** From 番 on: CI's fallback font draws the characters before it under a pixel tall, too small to start a drag at. */
        text: expect.stringMatching(/番。吾輩は猫である。.*記憶している。$/),
      })
    },
  )

  it('speed reads from the first word on the screen, and shows the screen of the last word on close', async () => {
    await mountReader()
    for (let i = 0; i < 2; i++) await userEvent.keyboard('{PageDown}')
    await vi.waitFor(() => expect(shownIndex()).toBe(2))
    const first = [...textRoot().querySelectorAll('p')].find(shows)?.textContent ?? ''
    await settings.click()
    /** It opens playing. Its timer is held until it is paused, so a slow machine still pauses on the first word. */
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    ;(page.getByRole('button', { name: 'Speed read' }).element() as HTMLButtonElement).click()
    const reader = page.getByRole('dialog', { name: 'Speed reading' })
    await expect.element(reader).toBeVisible()
    await userEvent.keyboard(' ')
    await expect.element(reader.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true')
    vi.useRealTimers()
    expect(getComputedStyle(reader.element()).writingMode).toBe('horizontal-tb')
    const word = page.getByTestId('reader-speed-word').element().textContent ?? ''
    expect(word).not.toBe('')
    expect(first).toContain(word)

    for (let i = 0; i < 60; i++) await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{Escape}')
    await expect.element(reader).not.toBeInTheDocument()
    await vi.waitFor(() => expect(shownIndex()).toBeGreaterThan(2))
    expect(aligned()).toBe(true)
  })

  it('shows its reading ruler upright, also under forced colours, and has no accessibility problems there', async () => {
    savePrefs({ ruler: true, eink: true })
    await useForcedColors()
    await mountReader()
    const pane = page.getByTestId('reader-ruler-above')
    await expect.element(pane).toBeInTheDocument()
    expect(pane.element().getBoundingClientRect().height).toBe(window.innerHeight)
    expect(getComputedStyle(pane.element()).borderRightWidth).toBe('2px')
    await expectNoAxeViolations(document.body)
  })
})

describe('a vertical page from the server', () => {
  const ui = (path: string) => {
    const view = viewAt(path)
    if (!view) throw new Error('No such page')
    return (
      <I18nProvider i18n={testI18n('en')}>
        <div data-reader data-tone="default">
          <Page
            view={view}
            vertical
            turn="fade"
            onFootnote={vi.fn()}
            onSwipe={vi.fn()}
            onTap={() => false}
            areaRef={null}
            onRoot={vi.fn()}
          />
        </div>
      </I18nProvider>
    )
  }

  it('is a strip that starts at its right edge and scrolls sideways to its end, and hydrates as it is', async () => {
    const app = ui('/read/essays/history')
    const host = document.createElement('div')
    document.body.append(host)
    onTestFinished(() => host.remove())
    host.innerHTML = renderToString(app)
    const flow = host.querySelector('.reader-vertical') as HTMLElement
    expect(getComputedStyle(flow).writingMode).toBe('vertical-rl')
    expect(flow.tabIndex).toBe(0)
    expect(flow.scrollLeft).toBe(0)
    expect(flow.scrollWidth).toBeGreaterThan(flow.clientWidth)
    expect(flow.getBoundingClientRect().height).toBeGreaterThanOrEqual(240)
    const within = (el: Element) => {
      const [line] = linesOf(el)
      const box = flow.getBoundingClientRect()
      return line !== undefined && line.right <= box.right + 1 && line.left >= box.left - 1
    }
    const all = [...flow.querySelectorAll('p')].filter((p) => p.textContent?.startsWith('一頁'))
    expect(within(all[0] as Element)).toBe(true)
    expect(within(all.at(-1) as Element)).toBe(false)
    flow.scrollLeft = -flow.scrollWidth
    expect(within(all.at(-1) as Element)).toBe(true)

    const recovered = vi.fn()
    const root = hydrateRoot(host, app, { onRecoverableError: recovered })
    onTestFinished(() => root.unmount())
    await nextFrames()
    expect(recovered).not.toHaveBeenCalled()
    expect(flow.isConnected).toBe(true)
  })

  it('is drawn horizontally from the start where vertical text is turned off', () => {
    document.documentElement.setAttribute('data-reader-vertical', 'off')
    const host = document.createElement('div')
    document.body.append(host)
    onTestFinished(() => host.remove())
    host.innerHTML = renderToString(ui('/read/essays/history'))
    const flow = host.querySelector('.reader-vertical') as HTMLElement
    expect(getComputedStyle(flow).writingMode).toBe('horizontal-tb')
    expect(getComputedStyle(flow).fontFamily).not.toContain('Hiragino')
    expect(flow.scrollWidth).toBeLessThanOrEqual(flow.clientWidth)
  })

  it('is drawn in a font of the reader’s own before the system’s', () => {
    document.documentElement.style.setProperty('--reader-own-font', '"Folio Own"')
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--reader-own-font')
    })
    const host = document.createElement('div')
    document.body.append(host)
    onTestFinished(() => host.remove())
    host.innerHTML = renderToString(ui('/read/essays/history'))
    const flow = host.querySelector('.reader-vertical') as HTMLElement
    expect(getComputedStyle(flow).fontFamily).toMatch(/^"Folio Own", "Hiragino Mincho ProN"/)
  })
})
