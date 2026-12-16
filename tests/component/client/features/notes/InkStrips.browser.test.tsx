import '~/client/styles/app.css'
import { useRouterState } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest'
import { commands, page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import { readPage } from '~/client/features/highlights/dom-text'
import { forgetThumbnails } from '~/client/features/notes/thumbnails'
import type * as BrowserReadAloud from '~/client/features/read-aloud/browser-read-aloud'
import { DEFAULT_PREFS, PREFS_AT_KEY, PREFS_KEY, type ReaderPrefs } from '~/client/features/reader/prefs'
import { Reader } from '~/client/features/reader/Reader'
import { textBlocks } from '~/client/features/reader/text-blocks'
import type { ReaderPage } from '~/server/books/book'
import { openingAt } from '~/shared/bookmarks/bookmarks'
import { readerParams } from '~/shared/content/position'
import { buildReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import type { HighlightView } from '~/shared/highlights/group'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { Stroke } from '~/shared/notes/format'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { selectPhrase } from '../../../../support/client/page-text'
import { withPlayer } from '../../../../support/client/player'
import { deviceVoice, type FakeSpeech, fakeSpeech } from '../../../../support/client/read-aloud'
import { mountAt, type TestRouteContext } from '../../../../support/client/router'

const getReaderPage = vi.hoisted(() => vi.fn<(options: unknown) => Promise<ReaderPage>>())
vi.mock('~/server/functions', () => ({ getReaderPage, searchInBook: vi.fn(), getSpeechChapter: vi.fn() }))
const account = vi.hoisted(() => ({
  getAskSetup: vi.fn(),
  getAudioBookmarks: vi.fn(),
  getBookBookmarks: vi.fn(),
  getBookHighlights: vi.fn(),
  getBookNoteLinks: vi.fn(),
  getNewNote: vi.fn(),
  getNoteEditor: vi.fn(),
  getNotesList: vi.fn(),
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
const PHONE = { width: 390, height: 800 }
const HISTORY = '/read/essays/history'

const LINES = 'There is one mind common to all individual men, and every man is an inlet to the same.'
const pageHtml = (label: string, count: number) =>
  Array.from({ length: count }, (_, i) => `<p>${label}, paragraph ${i + 1}. ${LINES}</p>`).join('')

const essays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [pageHtml('Page 1', 40), pageHtml('Page 2', 40), pageHtml('Page 3', 40)],
    },
    { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: [pageHtml('Self', 40)] },
  ],
}

const idOf = (n: number) => `6f1c0000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** The text of a page of `essays`, as the server reads it. */
const textOf = (pageNumber: number) => (essays.chapters[0]?.pages[pageNumber - 1] ?? '').replace(/<[^>]*>/g, '')

/** A note shown in the text of History, below the paragraph that has `words` in it. */
function stripAfter(words: string, over: Partial<NoteLinkView> = {}, height = 600, pageNumber = 1): NoteLinkView {
  const text = textOf(pageNumber)
  const start = text.indexOf(words)
  if (start < 0) throw new Error(`No “${words}”`)
  return {
    noteId: idOf(1),
    title: 'Remark',
    revision: 1,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    book: { slug: 'essays', title: 'Essays' },
    kind: 'page',
    highlightId: null,
    passage: openingAt(text, start)?.exact ?? '',
    status: 'ok',
    place: {
      chapterIndex: 0,
      chapterTitle: 'History',
      chapter: 'history',
      page: pageNumber,
      pageHref: pageNumber === 1 ? HISTORY : `${HISTORY}/${pageNumber}`,
      label: `Ch. 1 · p. ${pageNumber}`,
      position: pageNumber - 1,
    },
    strip: { start, height, text: null },
    ...over,
  }
}

const penTo = (y: number): Stroke => ({ tool: 'pen', color: 'red', width: 'bold', points: [100, 20, 90, 1900, y, 90] })

/** What each note's first page holds, by its id; one left out can't be read. */
let inks: Map<string, Stroke[]>
let fetchSpy: MockInstance<typeof fetch>

const serveLinks = (...links: NoteLinkView[]) =>
  account.getBookNoteLinks.mockResolvedValue({ state: 'ready', links, pageColor: 'light' })

beforeEach(async () => {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  forgetThumbnails()
  CSS.highlights.clear()
  inks = new Map([[idOf(1), [penTo(533)]]])
  for (const load of Object.values(account)) load.mockRejectedValue(new Error('Not needed here'))
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
    const id = /^\/account\/notes\/([^/]+)\/page\?first$/.exec(String(path))?.[1]
    const strokes = id && inks.get(id)
    if (!strokes) return json(500, { error: 'failed' })
    return json(200, {
      title: null,
      pages: [{ id: idOf(90), page: { version: 1, strokes } }],
      revision: 1,
      updatedAt: '2026-12-01T10:00:00.000Z',
    })
  })
  window.scrollTo({ top: 0 })
  await page.viewport(DESKTOP.width, DESKTOP.height)
})

function RoutedReader({ language, offline }: { language?: string; offline?: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const params = readerParams(pathname)
  const meta = { ...metaFor('essays'), ...(language ? { language } : {}) }
  const view = params && buildReaderView({ meta, catalog: fixtureCatalog }, essays, params.part, params.n)
  if (!view) return <p>No such page</p>
  return <Reader view={view} signedIn offline={offline} offlineAccount={offline ? 'ada' : null} />
}

async function mountReader({
  at = HISTORY,
  prefs = {},
  context = {},
  ...options
}: {
  at?: string
  prefs?: Partial<ReaderPrefs>
  context?: TestRouteContext
  language?: string
  offline?: boolean
} = {}) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, ...prefs }))
  const router = await mountAt(
    at,
    <SiteMotion>
      <div aria-hidden style={{ position: 'sticky', top: 0, height: 'var(--site-nav-h)' }} />
      {withPlayer(<RoutedReader {...options} />, false)}
    </SiteMotion>,
    { viewer: { username: 'ada' }, ...context },
  )
  await expect.element(page.getByTestId('reader-page-nav')).toBeInTheDocument()
  return router
}

const strip = page.getByTestId('ink-strip')
const ink = page.getByTestId('ink-strip-ink')
const hosts = () => [...document.querySelectorAll<HTMLElement>('[data-ink-strip]')]
const textRoot = () => {
  const root = document.querySelector<HTMLElement>('#reader-content [data-highlight-root]')
  if (!root) throw new Error('No page text')
  return root
}
/** The text of the block just above a strip. */
const above = (host: HTMLElement | undefined) => host?.previousElementSibling?.textContent?.split('.')[0]
/** Waits until the strip's ink is drawn. */
const drawn = () => expect.element(ink).toHaveAttribute('data-strokes', '1')

describe('a note shown in the text', () => {
  it('shows its ink below its paragraph, as tall as the ink and as wide as the text, named and described', async () => {
    const link = stripAfter('Page 1, paragraph 3.')
    serveLinks({ ...link, strip: { start: link.strip?.start ?? 0, height: 900, text: 'call the bank' } })
    await mountReader()
    await expect.element(strip).toHaveAccessibleName('Handwriting after “Page 1, paragraph 3. There is one mind c…”')
    await expect.element(strip).toHaveAccessibleDescription('AI read: call the bank')
    expect(above(hosts()[0])).toBe('Page 1, paragraph 3')
    await drawn()
    /** 900 was the server's, kept from an older save: the ink reaches 533, and its width and the margin make 605. */
    const box = ink.element().getBoundingClientRect()
    expect(box.height / box.width).toBeCloseTo(605 / 2100, 2)
    const paragraphWidth = textRoot().querySelector('p')?.getBoundingClientRect().width ?? 0
    expect(Math.abs(strip.element().getBoundingClientRect().width - paragraphWidth)).toBeLessThan(1)
    const canvas = ink.element() as HTMLCanvasElement
    const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? []
    let red = 0
    for (let i = 0; i < pixels.length; i += 4) if (Number(pixels[i]) > 150 && Number(pixels[i + 1]) < 110) red++
    expect(red).toBeGreaterThan(100)
  })

  it('moves no highlight, offset or read-aloud mark, with strips before, in and after them', async () => {
    const words = `Page 1, paragraph 3. ${LINES}Page 1, paragraph 4.`
    const start = textOf(1).indexOf(words)
    const highlight: HighlightView = {
      id: idOf(50),
      color: 'green',
      style: 'fill',
      note: null,
      tags: [],
      text: words,
      status: 'ok',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 1,
        pageHref: HISTORY,
        href: `${HISTORY}#highlight-${idOf(50)}`,
        label: 'Ch. 1 · p. 1',
        position: 0,
        start,
        end: start + words.length,
      },
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    }
    account.getBookHighlights.mockResolvedValue({ state: 'ready', highlights: [highlight] })
    const links = Promise.withResolvers<unknown>()
    account.getBookNoteLinks.mockReturnValue(links.promise)
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: essays })
    onTestFinished(() => {
      speech.current = null
    })
    await mountReader()
    const marked = (name: string) => [...(CSS.highlights.get(name) ?? [])].map(String)
    await vi.waitFor(() => expect(marked('hl-green')).toHaveLength(1))
    const spoken = `Page 1, paragraph 5.`
    selectPhrase(textRoot(), spoken)
    await page.getByRole('button', { name: 'Read aloud from here' }).click()
    await vi.waitFor(() => expect(marked('ra-sentence')[0]).toContain(spoken))
    const read = () => [readPage(textRoot()).text, textBlocks(textRoot()).map((block) => block.start)]
    const before = read()
    const sentence = marked('ra-sentence')

    links.resolve({
      state: 'ready',
      pageColor: 'light',
      links: [1, 3, 5].map((n) => stripAfter(`Page 1, paragraph ${n}.`, { noteId: idOf(n) })),
    })
    await vi.waitFor(() => expect(hosts()).toHaveLength(3))
    expect(read()).toEqual(before)
    expect(marked('ra-sentence')).toEqual(sentence)
    const [range] = [...(CSS.highlights.get('hl-green') ?? [])] as Range[]
    expect(range?.startContainer.textContent).toContain('Page 1, paragraph 3.')
    expect(range?.endContainer.textContent).toContain('Page 1, paragraph 4.')
  })

  it.each([false, true])('is painted by none of the marks that run across it (forced colours: %s)', async (forced) => {
    await commands.forcedColors(forced)
    onTestFinished(() => commands.forcedColors(false))
    serveLinks(stripAfter('Page 1, paragraph 1.'))
    await mountReader()
    const button = strip.getByTestId('ink-strip-open').element()
    const range = document.createRange()
    range.selectNodeContents(textRoot())
    const colors = ['yellow', 'green', 'blue', 'pink']
    const names = [
      ...colors.flatMap((color) => ['', '-underline', '-strikethrough'].map((style) => `hl-${color}${style}`)),
      ...['hl-note', 'hl-active', 'hl-flash', 'ra-sentence', 'ra-word'],
    ]
    for (const name of names) CSS.highlights.set(name, new Highlight(range))
    for (const eink of [false, true]) {
      document.documentElement.toggleAttribute('data-reader-eink', false)
      if (eink) document.documentElement.setAttribute('data-reader-eink', 'on')
      for (const name of names) {
        const mark = getComputedStyle(button, `::highlight(${name})`)
        expect([name, mark.backgroundColor, mark.textDecorationLine]).toEqual([
          name,
          expect.stringMatching(/, 0\)$/),
          'none',
        ])
      }
    }
    document.documentElement.removeAttribute('data-reader-eink')
  })

  it('keeps its drawing and its place as the type size, the width and the columns change', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    await mountReader()
    await drawn()
    const shape = () => {
      const { width, height } = ink.element().getBoundingClientRect()
      return [Math.round(width), (height / width).toFixed(2)]
    }
    const [wide, ratio] = shape()
    const host = hosts()[0]
    await page.viewport(PHONE.width, PHONE.height)
    await vi.waitFor(() => expect(shape()[0]).toBeLessThan(wide as number))
    expect(shape()[1]).toBe(ratio)
    document.documentElement.style.setProperty('--reader-font-size', '30px')
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--reader-font-size')
    })
    expect(shape()[1]).toBe(ratio)
    expect(above(hosts()[0])).toBe('Page 1, paragraph 2')
    expect(hosts()).toEqual([host])
    await vi.waitFor(() => {
      const canvas = ink.element() as HTMLCanvasElement
      expect(canvas.width).toBe(Math.round(canvas.clientWidth * window.devicePixelRatio))
    })
  })

  it('goes with its page when the page turns, and each page shows its own', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'), stripAfter('Page 2, paragraph 4.', { noteId: idOf(2) }, 600, 2), {
      ...stripAfter('Page 1, paragraph 6.'),
      noteId: idOf(3),
      strip: null,
    })
    const router = await mountReader()
    await vi.waitFor(() => expect(hosts()).toHaveLength(1))
    await router.navigate({ href: `${HISTORY}/2` })
    await vi.waitFor(() => expect(above(hosts()[0])).toBe('Page 2, paragraph 4'))
    expect(hosts()).toHaveLength(1)
    await router.navigate({ href: '/read/essays/self-reliance' })
    await vi.waitFor(() => expect(textRoot().textContent).toContain('Self, paragraph 1.'))
    expect(hosts()).toEqual([])
  })

  it('shows on every page of the scroll layout that has one', async () => {
    getReaderPage.mockImplementation(async () => {
      const view = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, essays, 'history', '2')
      return { view } as ReaderPage
    })
    serveLinks(stripAfter('Page 1, paragraph 2.'), stripAfter('Page 2, paragraph 4.', { noteId: idOf(2) }, 600, 2))
    await mountReader({ prefs: { layout: 'scroll' } })
    window.scrollTo({ top: document.documentElement.scrollHeight })
    await vi.waitFor(() => expect(hosts().map(above)).toEqual(['Page 1, paragraph 2', 'Page 2, paragraph 4']))
  })

  it('keeps the text read where it is when strips come in above it', async () => {
    const links = Promise.withResolvers<unknown>()
    account.getBookNoteLinks.mockReturnValue(links.promise)
    await mountReader()
    const target = [...textRoot().querySelectorAll('p')][12]
    if (!target) throw new Error('No paragraph')
    window.scrollTo({ top: target.getBoundingClientRect().top - 120 })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const top = target.getBoundingClientRect().top
    const scrolled = window.scrollY
    links.resolve({ state: 'ready', pageColor: 'light', links: [stripAfter('Page 1, paragraph 2.')] })
    await vi.waitFor(() => expect(hosts()).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(Math.abs(target.getBoundingClientRect().top - top)).toBeLessThan(2)
    expect(window.scrollY).toBeGreaterThan(scrolled + 100)
  })

  it('is in the text before a link to a highlight brings the page there', async () => {
    const id = idOf(50)
    const text = 'Page 1, paragraph 30.'
    const start = textOf(1).indexOf(text)
    const place = { ...stripAfter(text).place, href: `${HISTORY}#highlight-${id}`, start, end: start + text.length }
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
          place,
          createdAt: '',
          updatedAt: '',
        },
      ],
    })
    const links = Promise.withResolvers<unknown>()
    account.getBookNoteLinks.mockReturnValue(links.promise)
    await mountReader({ at: `${HISTORY}#highlight-${id}` })
    await vi.waitFor(() => expect(CSS.highlights.get('hl-green')?.size).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(window.scrollY).toBe(0)
    links.resolve({ state: 'ready', pageColor: 'light', links: [stripAfter('Page 1, paragraph 2.')] })
    const [range] = [...(CSS.highlights.get('hl-green') ?? [])] as Range[]
    const third = window.innerHeight / 3
    await vi.waitFor(() => expect(Math.abs((range?.getBoundingClientRect().top ?? 0) - third)).toBeLessThan(5))
    expect(hosts()).toHaveLength(1)
  })

  it('opens its note beside the text on a wide screen, and on its own page on a phone', async () => {
    account.getNoteEditor.mockImplementation(() => new Promise(() => {}))
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    const router = await mountReader()
    const openIt = strip.getByRole('link', { name: 'Open the note' })
    await openIt.click()
    await expect.element(page.getByTestId('reader-notes-panel')).toBeVisible()
    expect(account.getNoteEditor).toHaveBeenCalledWith({ data: { id: idOf(1) } })
    await page.viewport(PHONE.width, PHONE.height)
    await openIt.click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/account/notes/${idOf(1)}`))
  })

  it('lets a swipe and a click on it through to the page', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    const router = await mountReader()
    await drawn()
    const box = ink.element().getBoundingClientRect()
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
    const target = document.elementFromPoint(x, y)
    if (!target) throw new Error('Nothing there')
    expect(target.closest('[data-ink-strip]')).toBeNull()
    const touch = (clientX: number) => new Touch({ identifier: 4, target, clientX, clientY: y })
    const at = { bubbles: true, cancelable: true }
    target.dispatchEvent(new TouchEvent('touchstart', { ...at, touches: [touch(x)] }))
    target.dispatchEvent(new TouchEvent('touchend', { ...at, changedTouches: [touch(x - 120)] }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`${HISTORY}/2`))
  })

  it('leaves the paper empty when its ink can’t be read, and tries again when the notes next load', async () => {
    inks.clear()
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    await mountReader()
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const box = ink.element().getBoundingClientRect()
    expect(box.height / box.width).toBeCloseTo(600 / 2100, 2)
    expect(ink.element().hasAttribute('data-strokes')).toBe(false)
    inks.set(idOf(1), [penTo(533)])
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    now += 60_000
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await drawn()
  })

  it('isn’t shown in an offline copy', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    await mountReader({ offline: true })
    expect(hosts()).toEqual([])
  })

  it('follows a right-to-left book with its buttons, and not with its paper', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    await mountReader({ language: 'ar' })
    const box = strip.element().getBoundingClientRect()
    const button = strip.getByTestId('ink-strip-open').element().getBoundingClientRect()
    expect(button.left - box.left).toBeLessThan(box.right - button.right)
    expect(getComputedStyle(hosts()[0] as HTMLElement).writingMode).toBe('horizontal-tb')
  })

  it('has no accessibility problems, and no English in the pseudo-locale', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.', { passage: 'Ƥàŕàĝŕàƥĥ' }))
    await mountReader({ context: { locale: 'en-XA' } })
    await drawn()
    await expectNoAxeViolations(strip.element())
    expect(untranslatedWords(visibleText(strip.element() as HTMLElement))).toEqual([])
  })

  it('reaches its link from the keyboard', async () => {
    serveLinks(stripAfter('Page 1, paragraph 2.'))
    await mountReader()
    await expect.element(strip).toBeVisible()
    document.getElementById('reader-content')?.focus()
    const openIt = strip.getByTestId('ink-strip-open').element()
    for (let i = 0; i < 6 && document.activeElement !== openIt; i++) await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(openIt)
  })
})
