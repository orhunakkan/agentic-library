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

describe('writing in the text', () => {
  /** What the tests' server holds: each note's link, its page's strokes and its revision. */
  interface Held {
    link: NoteLinkView | null
    strokes: Stroke[]
    template?: 'blank'
    revision: number
  }
  let held: Map<string, Held>
  /** Whether saves reach the server. */
  let online: boolean
  /** Holds back the server's answer to a create, or to a load of the book's notes, until it settles. */
  let slowCreate: Promise<unknown> | null
  const sent: { path: string; body: Record<string, unknown> }[] = []

  const PAPER = page.getByRole('img', { name: 'Note page' })
  const writing = page.getByTestId('ink-strip-writing')
  const write = strip.getByRole('button', { name: 'Write', exact: true })
  const done = writing.getByRole('button', { name: 'Done' })
  const finger = writing.getByRole('button', { name: 'Draw with a finger' })
  const undo = writing.getByRole('button', { name: 'Undo' })
  const saveStatus = writing.getByRole('status', { name: 'Save status' })

  /** The link the server makes of a request, or null for a note taken off the text but kept on the page. */
  function linkFrom(noteId: string, request: { from?: { offset: number } }): NoteLinkView {
    const words = textOf(1).slice(request.from?.offset ?? 0, (request.from?.offset ?? 0) + 64)
    const link = stripAfter(words, { noteId })
    return request.from ? link : { ...link, strip: null }
  }

  const hold = (n: number, words: string, strokes: Stroke[] = [penTo(533)]) =>
    held.set(idOf(n), { link: stripAfter(words, { noteId: idOf(n), title: `Remark ${n}` }), strokes, revision: 1 })

  beforeEach(() => {
    held = new Map()
    online = true
    slowCreate = null
    sent.length = 0
    localStorage.removeItem('ink-strip-finger')
    account.getBookNoteLinks.mockImplementation(async () => ({
      state: 'ready',
      pageColor: 'light',
      links: [...held.values()].flatMap(({ link, revision }) => (link ? [{ ...link, revision }] : [])),
    }))
    account.getNoteEditor.mockImplementation(async ({ data }: { data: { id: string } }) => {
      const note = held.get(data.id)
      if (!note) throw new Error('not found')
      return {
        kind: 'note',
        pageColor: 'light',
        aiProvider: 'anthropic',
        note: {
          id: data.id,
          title: note.link?.title ?? null,
          pages: [{ id: `${data.id.slice(0, -2)}99`, page: { version: 1, strokes: note.strokes } }],
          revision: note.revision,
          createdAt: '2026-11-20T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
          link: note.link,
          texts: [],
        },
      }
    })
    account.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'light', book: null, aiProvider: 'anthropic' })
    fetchSpy.mockImplementation(async (input, init) => {
      const path = String(input)
      const id = /^\/account\/notes\/([0-9a-f-]+)/.exec(path)?.[1]
      const note = id ? held.get(id) : undefined
      if (path.endsWith('?first')) {
        if (!note) return json(404, { error: 'not_found' })
        const pages = [{ id: idOf(90), page: { version: 1, strokes: note.strokes } }]
        return json(200, { title: null, pages, revision: note.revision, updatedAt: '2026-12-01T10:00:00.000Z' })
      }
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      sent.push({ path, body })
      if (!online) throw new TypeError('Network connection lost')
      if (path.endsWith('/page')) {
        const pages = [{ id: `${id?.slice(0, -2)}99`, page: { version: 1, strokes: note?.strokes } }]
        return json(200, { title: null, pages, revision: note?.revision, updatedAt: '2026-12-01T10:00:00.000Z' })
      }
      if (path === '/account/notes') {
        await slowCreate
        held.set(body.id, { link: linkFrom(body.id, body.link), strokes: [], revision: 1 })
        return json(201, { id: body.id, revision: 1, existed: false })
      }
      if (!id || !note) return json(404, { error: 'not_found' })
      if (path.endsWith('/delete')) {
        held.delete(id)
        return new Response(null, { status: 204 })
      }
      if (body.link) {
        note.link = { ...linkFrom(id, body.link), title: note.link?.title ?? null }
        return json(200, { revision: note.revision })
      }
      note.strokes = body.page.strokes
      return json(200, { revision: ++note.revision })
    })
  })

  /** Draws a short line with one pointer, at fractions of the paper. */
  function draw(pointerType = 'pen', down = 0.3) {
    const target = PAPER.element()
    const rect = target.getBoundingClientRect()
    for (const [type, across] of [
      ['pointerdown', 0.2],
      ['pointermove', 0.4],
      ['pointerup', 0.6],
    ] as const)
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 7,
          pointerType,
          isPrimary: true,
          button: type === 'pointermove' ? -1 : 0,
          pressure: 0.6,
          clientX: rect.left + rect.width * across,
          clientY: rect.top + rect.height * down,
        }),
      )
  }
  const strokes = (count: number) => expect.element(PAPER).toHaveAttribute('data-strokes', String(count))
  const onlyNote = () => [...held.values()][0]

  it('opens paper below the paragraph a selection ends in, and keeps what is written there', async () => {
    await mountReader()
    selectPhrase(textRoot(), 'Page 1, paragraph 3.')
    await page.getByTestId('selection-toolbar').getByRole('button', { name: 'Write' }).click()
    await expect.element(writing).toHaveFocus()
    await expect.element(writing).toHaveAccessibleName('Writing after “Page 1, paragraph 3. There is one mind c…”')
    expect(above(hosts()[0])).toBe('Page 1, paragraph 3')
    await strokes(0)
    const paper = PAPER.element()
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(sent[0]).toMatchObject({
      path: '/account/notes',
      body: {
        link: {
          book: 'essays',
          position: { chapter: 'history', page: 1 },
          from: { offset: textOf(1).indexOf('Page 1, paragraph 3.'), opening: expect.stringMatching(/^Page 1, para/) },
        },
      },
    })
    /** Its link arrives while it is open, and the editor stays the same one. */
    await vi.waitFor(() => expect(account.getBookNoteLinks.mock.calls.length).toBeGreaterThan(1))
    expect(PAPER.element()).toBe(paper)
    expect(hosts()).toHaveLength(1)
    await done.click()
    await drawn()
    await expect.element(write).toHaveFocus()
    expect(above(hosts()[0])).toBe('Page 1, paragraph 3')
    expect(onlyNote()?.strokes).toHaveLength(1)
  })

  it('is written in, moved, and closed from the panel, by keyboard alone', async () => {
    hold(1, 'Page 1, paragraph 2.')
    await mountReader()
    const press = async (target: ReturnType<typeof page.getByTestId>, key = '{Enter}') => {
      await expect.element(target).toBeInTheDocument()
      ;(target.element() as HTMLElement).focus()
      await userEvent.keyboard(key)
    }
    await press(page.getByTestId('reader-notes').last())
    await press(page.getByRole('button', { name: 'Write in the text' }))
    await expect.element(writing).toHaveFocus()
    expect(hosts().map(above)).toEqual(['Page 1, paragraph 1', 'Page 1, paragraph 2'])
    await press(done)
    await expect.element(writing).not.toBeInTheDocument()
    expect(sent).toEqual([])
    expect(hosts()).toHaveLength(1)

    await press(write)
    await expect.element(writing).toHaveFocus()
    await strokes(1)
    const menu = writing.getByRole('button', { name: 'More for this note' })
    const choose = async (name: string) => {
      await press(menu)
      const item = page.getByRole('menuitem', { name })
      await expect.element(item).toBeVisible()
      for (let i = 0; i < 6 && !item.element().hasAttribute('data-highlighted'); i++)
        await userEvent.keyboard('{ArrowDown}')
      await userEvent.keyboard('{Enter}')
    }
    await choose('Move down')
    await vi.waitFor(() => expect(above(hosts()[0])).toBe('Page 1, paragraph 3'))
    await choose('Move up')
    await vi.waitFor(() => expect(above(hosts()[0])).toBe('Page 1, paragraph 2'))
    await strokes(1)
    await press(done)
    await expect.element(write).toHaveFocus()
  })

  it('can’t be moved past the page’s ends, and says when a move was refused', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await strokes(1)
    await writing.getByRole('button', { name: 'More for this note' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true')
    online = false
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await expect.element(writing.getByTestId('ink-strip-refused')).toBeVisible()
    expect(above(hosts()[0])).toBe('Page 1, paragraph 1')
    online = true
    await writing.getByRole('button', { name: 'More for this note' }).click()
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await vi.waitFor(() => expect(above(hosts()[0])).toBe('Page 1, paragraph 2'))
    await expect.element(writing.getByTestId('ink-strip-refused')).not.toBeInTheDocument()
  })

  it('is taken off the page, keeping the note there, and shown in the text again from its row', async () => {
    hold(1, 'Page 1, paragraph 4.')
    await mountReader()
    await write.click()
    await strokes(1)
    await writing.getByRole('button', { name: 'More for this note' }).click()
    await page.getByRole('menuitem', { name: 'Take it off the page' }).click()
    await vi.waitFor(() => expect(hosts()).toEqual([]))
    expect(sent.at(-1)?.body).toEqual({ link: { book: 'essays', position: { chapter: 'history', page: 1 } } })
    window.scrollTo({ top: 0 })
    await page.getByTestId('reader-notes').last().click()
    await page.getByRole('button', { name: 'Show in the text: Remark 1' }).click()
    await vi.waitFor(() => expect(above(hosts()[0])).toBe('Page 1, paragraph 1'))
    await expect.element(page.getByRole('button', { name: /^Show in the text/ })).not.toBeInTheDocument()
  })

  it('deletes its note after asking, and opens it beside the text', async () => {
    hold(1, 'Page 1, paragraph 2.')
    await mountReader()
    const choose = async (name: string) => {
      await write.click()
      await strokes(1)
      await writing.getByRole('button', { name: 'More for this note' }).click()
      await page.getByRole('menuitem', { name }).click()
    }
    await choose('Open the note')
    const panel = page.getByTestId('reader-notes-panel')
    await expect.element(panel.getByRole('heading', { name: 'Remark 1' })).toBeVisible()
    await expect.element(writing).not.toBeInTheDocument()
    /** The note is open in the panel, so its strip offers no second editor. */
    expect(write.query()).toBeNull()
    await panel.getByRole('button', { name: 'Close handwritten notes' }).click()
    await choose('Delete')
    await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
    await vi.waitFor(() => expect(hosts()).toEqual([]))
    expect(held.size).toBe(0)
  })

  it('goes to the strip from the note’s row in the panel while it is written in', async () => {
    hold(1, 'Page 1, paragraph 2.')
    await mountReader()
    await page.getByTestId('reader-notes').last().click()
    await write.click()
    await strokes(1)
    await page.getByTestId('reader-notes-panel').getByRole('link', { name: 'Remark 1' }).click()
    await expect.element(writing).toHaveFocus()
    expect(account.getNoteEditor).toHaveBeenCalledTimes(1)
  })

  it('saves and closes the open one before another opens', async () => {
    hold(1, 'Page 1, paragraph 1.')
    hold(2, 'Page 1, paragraph 2.')
    await mountReader()
    await write.first().click()
    await strokes(1)
    draw()
    await write.click()
    await vi.waitFor(() => expect(writing.element().getAttribute('data-key')).toBe(idOf(2)))
    expect(held.get(idOf(1))?.strokes).toHaveLength(2)
    expect(hosts().map(above)).toEqual(['Page 1, paragraph 1', 'Page 1, paragraph 2'])
    await drawnWith(2)
  })

  /** Waits until the one closed strip shows `count` strokes. */
  const drawnWith = (count: number) => expect.element(ink).toHaveAttribute('data-strokes', String(count))

  it('turns no page for a tap or a swipe while it is open, and saves when a key turns it', async () => {
    hold(1, 'Page 1, paragraph 2.')
    const router = await mountReader()
    await write.click()
    await strokes(1)
    draw()
    const target = textRoot().querySelector('p')
    if (!target) throw new Error('No paragraph')
    const y = target.getBoundingClientRect().top + 5
    const touch = (clientX: number) => new Touch({ identifier: 4, target, clientX, clientY: y })
    const at = { bubbles: true, cancelable: true }
    for (const [from, to] of [
      [900, 700],
      [1270, 1270],
    ] as const) {
      target.dispatchEvent(new TouchEvent('touchstart', { ...at, touches: [touch(from)] }))
      target.dispatchEvent(new TouchEvent('touchend', { ...at, changedTouches: [touch(to)] }))
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(router.state.location.pathname).toBe(HISTORY)

    const confirm = vi.spyOn(window, 'confirm')
    ;(done.element() as HTMLElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`${HISTORY}/2`))
    await vi.waitFor(() => expect(held.get(idOf(1))?.strokes).toHaveLength(2))
    expect(confirm).not.toHaveBeenCalled()
    await expect.element(writing).not.toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}')
    await drawnWith(2)
    await expect.element(write).toBeVisible()
  })

  it('asks before it loses what couldn’t be saved, and the next turn works after staying', async () => {
    hold(1, 'Page 1, paragraph 2.')
    const router = await mountReader()
    await write.click()
    await strokes(1)
    online = false
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Couldn’t save, retrying')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await done.click()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    await strokes(2)
    ;(done.element() as HTMLElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    expect(router.state.location.pathname).toBe(HISTORY)
    await strokes(2)
    online = true
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(3))
    confirm.mockReturnValue(true)
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`${HISTORY}/2`))
    await vi.waitFor(() => expect(held.get(idOf(1))?.strokes).toHaveLength(2))
  })

  it('keeps its undo history as two columns turn on and off, each time below its paragraph', async () => {
    await page.viewport(1920, 1080)
    hold(1, 'Page 1, paragraph 2.')
    await mountReader({ prefs: { spread: true } })
    const flow = page.getByTestId('reader-spread')
    await expect.element(flow).toBeInTheDocument()
    await write.click()
    await strokes(1)
    draw()
    await strokes(2)
    const host = hosts()[0]
    const column = flow.element().clientHeight
    expect(host?.getClientRects()).toHaveLength(1)
    expect(host?.offsetHeight).toBeLessThanOrEqual(column)
    await page.viewport(1000, 1080)
    await expect.element(flow).not.toBeInTheDocument()
    await page.viewport(1920, 1080)
    await expect.element(flow).toBeInTheDocument()
    expect(hosts()).toEqual([host])
    expect(above(host)).toBe('Page 1, paragraph 2')
    await undo.click()
    await strokes(1)
    expect(account.getNoteEditor).toHaveBeenCalledTimes(1)
  })

  it('shows the spread its paper has moved to as it grows', async () => {
    await page.viewport(1920, 1080)
    const low: Stroke = { tool: 'pen', color: 'ink', width: 'fine', points: [100, 300, 50] }
    hold(1, 'Page 1, paragraph 12.', [low])
    await mountReader({ prefs: { spread: true } })
    await expect.element(page.getByTestId('reader-spread')).toBeInTheDocument()
    await write.click()
    await strokes(1)
    const inFlow = () => {
      const box = page.getByTestId('reader-spread').element().getBoundingClientRect()
      const rect = writing.element().getBoundingClientRect()
      return rect.left >= box.left - 1 && rect.right <= box.right + 1
    }
    for (let i = 0; i < 6; i++) {
      draw('pen', 0.98)
      await strokes(i + 2)
      await vi.waitFor(() => expect(inFlow()).toBe(true))
    }
    expect(hosts()[0]?.getClientRects()).toHaveLength(1)
  })

  it('draws with a finger at first on a phone, until a pen is used, and as last chosen on this device', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await strokes(1)
    await expect.element(finger).toHaveAttribute('aria-pressed', 'true')
    draw('touch')
    await strokes(2)
    draw('pen', 0.4)
    await strokes(3)
    await expect.element(finger).toHaveAttribute('aria-pressed', 'false')
    draw('touch', 0.5)
    await strokes(3)
    await done.click()
    await write.click()
    await expect.element(finger).toHaveAttribute('aria-pressed', 'true')
    await finger.click()
    await done.click()
    await write.click()
    await expect.element(finger).toHaveAttribute('aria-pressed', 'false')
  })

  it('leaves a finger to scroll at first on a wide screen', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await expect.element(finger).toHaveAttribute('aria-pressed', 'false')
  })

  it('opens from the phone’s notes sheet, which closes and leaves focus on the paper', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    await mountReader()
    await page.getByTestId('reader-notes').first().click()
    const sheet = page.getByRole('dialog', { name: 'Handwritten notes' })
    await sheet.getByRole('button', { name: 'Write in the text' }).click()
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(writing).toHaveFocus()
    await strokes(0)
    const box = writing.element().getBoundingClientRect()
    expect(box.top).toBeLessThan(window.innerHeight)
  })

  it('shows all of the paper and its buttons on a phone, clear of the page bar, as it opens', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    hold(1, 'Page 1, paragraph 4.')
    await mountReader()
    await drawn()
    const closed = strip.element().getBoundingClientRect()
    window.scrollTo({ top: window.scrollY + closed.top - 500 })
    await write.click()
    await strokes(1)
    const bar = page.getByTestId('reader-page-nav')
    await vi.waitFor(() => {
      const top = bar.element().getBoundingClientRect().top
      expect(done.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(top)
    })
  })

  /** Opens paper below the paragraph that has `words` in it, from a selection. */
  async function writeBelow(words: string) {
    selectPhrase(textRoot(), words)
    await page.getByTestId('selection-toolbar').getByRole('button', { name: 'Write' }).click()
  }

  it('gives a note made late, after its page was turned, to its own strip and not the next one', async () => {
    const create = Promise.withResolvers<void>()
    slowCreate = create.promise
    const router = await mountReader()
    await writeBelow('Page 1, paragraph 3.')
    await strokes(0)
    draw()
    ;(done.element() as HTMLElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`${HISTORY}/2`))
    await vi.waitFor(() => expect(textRoot().textContent).toContain('Page 2, paragraph 1.'))
    await writeBelow('Page 2, paragraph 2.')
    await strokes(0)
    const loads = account.getBookNoteLinks.mock.calls.length
    create.resolve()
    await vi.waitFor(() => expect(account.getBookNoteLinks.mock.calls.length).toBeGreaterThan(loads))
    await new Promise((resolve) => setTimeout(resolve, 100))
    await expect.element(writing).toHaveAccessibleName(/^Writing after “Page 2, paragraph 2/)
    expect(writing.element().hasAttribute('data-key')).toBe(false)
    expect(above(hosts()[0])).toBe('Page 2, paragraph 2')
  })

  it('keeps a strip where it is when the one given up before it is saved after all', async () => {
    await mountReader()
    await writeBelow('Page 1, paragraph 1.')
    await strokes(0)
    online = false
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Couldn’t save, retrying')
    /** The save tried as the strip closes fails; the last one, sent as its editor goes, gets through. */
    vi.spyOn(window, 'confirm').mockImplementation(() => {
      online = true
      return true
    })
    await writeBelow('Page 1, paragraph 3.')
    await vi.waitFor(() => expect(held.size).toBe(1))
    await vi.waitFor(() => expect(hosts().map(above)).toEqual(['Page 1, paragraph 1', 'Page 1, paragraph 3']))
    expect(writing.element().hasAttribute('data-key')).toBe(false)
  })

  it('shows its ink, its selection and its tools in forced colours', async () => {
    await commands.forcedColors(true)
    onTestFinished(() => commands.forcedColors(false))
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await strokes(1)
    /** How many pixels of the paper, as it shows, are the red of its stroke. */
    const red = async () => {
      const picture = await page.screenshot({ element: PAPER.element(), save: false })
      const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
      context?.drawImage(bitmap, 0, 0)
      const { data } = context?.getImageData(0, 0, bitmap.width, bitmap.height) ?? { data: [] }
      let count = 0
      for (let i = 0; i < data.length; i += 4)
        if (Number(data[i]) > 150 && Number(data[i + 1]) < 110 && Number(data[i + 2]) < 110) count++
      return count
    }
    const shown = await red()
    expect(shown).toBeGreaterThan(300)
    await writing.getByRole('button', { name: 'Select', exact: true }).click()
    await writing.getByRole('button', { name: 'Select all on page 1' }).click()
    const selected = writing.getByTestId('note-selection')
    await expect.element(selected).toBeVisible()
    const clear = (element: Element) => getComputedStyle(element).backgroundColor
    for (const layer of [selected.element(), writing.getByTestId('note-selection-resize').element()])
      expect(clear(layer)).toMatch(/, 0\)$/)
    await writing.getByRole('button', { name: 'Pen', exact: true }).click()
    const dot = writing.getByRole('button', { name: 'Bold' }).element().firstElementChild
    expect(dot && clear(dot)).toBe(dot && getComputedStyle(dot).color)
  })

  it('goes to its note in the panel, and opens no second copy, when it is open there', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await strip.getByRole('link', { name: 'Open the note' }).click()
    const panel = page.getByTestId('reader-notes-panel')
    const panelPage = panel.getByTestId('note-page')
    await expect.element(panelPage).toHaveAttribute('data-strokes', '1')
    online = false
    const target = panelPage.element()
    const rect = target.getBoundingClientRect()
    for (const [type, across] of [
      ['pointerdown', 0.2],
      ['pointerup', 0.6],
    ] as const)
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 7,
          pointerType: 'pen',
          isPrimary: true,
          clientX: rect.left + rect.width * across,
          clientY: rect.top + 40,
        }),
      )
    await expect.element(panelPage).toHaveAttribute('data-strokes', '2')
    await strip.getByRole('link', { name: 'Open the note' }).click()
    await expect.element(panel).toHaveFocus()
    await expect.element(panelPage).toHaveAttribute('data-strokes', '2')
    expect(account.getNoteEditor).toHaveBeenCalledTimes(1)
  })

  it('saves before it opens the note from the end of its page', async () => {
    const low: Stroke = { tool: 'pen', color: 'ink', width: 'fine', points: [100, 2800, 50] }
    hold(1, 'Page 1, paragraph 1.', [low])
    await mountReader()
    await write.click()
    await strokes(1)
    draw()
    await strokes(2)
    await writing.getByRole('link', { name: 'Open the note to add pages' }).click()
    const panel = page.getByTestId('reader-notes-panel')
    await expect.element(panel.getByTestId('note-page')).toHaveAttribute('data-strokes', '2')
    await expect.element(writing).not.toBeInTheDocument()
  })

  it('gives focus back to the page when no strip is left to take it', async () => {
    await mountReader()
    const pageText = page.getByTestId('reader-page')
    await writeBelow('Page 1, paragraph 1.')
    await expect.element(writing).toHaveFocus()
    await strokes(0)
    await done.click()
    await expect.element(pageText).toHaveFocus()

    const choose = async (name: string) => {
      await writing.getByRole('button', { name: 'More for this note' }).click()
      await page.getByRole('menuitem', { name }).click()
    }
    for (const leave of [
      () => choose('Take it off the page'),
      async () => {
        await choose('Delete')
        await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
      },
    ]) {
      await writeBelow('Page 1, paragraph 2.')
      await strokes(0)
      draw()
      await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
      await leave()
      await expect.element(writing).not.toBeInTheDocument()
      await expect.element(pageText).toHaveFocus()
    }
  })

  it('goes on showing what was written when the notes can’t be loaded again', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await drawn()
    await write.click()
    await strokes(1)
    draw()
    account.getBookNoteLinks.mockRejectedValue(new Error('offline'))
    await done.click()
    await drawnWith(2)
    await new Promise((resolve) => setTimeout(resolve, 200))
    await drawnWith(2)
    expect(held.get(idOf(1))?.strokes).toHaveLength(2)
  })

  it('closes when its note is gone from the book, as when it is deleted in another tab', async () => {
    /** The reader reads the clock through the function there as it mounts. */
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    hold(1, 'Page 1, paragraph 1.')
    hold(2, 'Page 1, paragraph 4.')
    await mountReader()
    await write.first().click()
    await strokes(1)
    held.delete(idOf(1))
    /** Anything that loads the book's notes again finds it gone. */
    const other = held.get(idOf(2))
    if (other?.link) other.link = { ...other.link, strip: null }
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    now += 60_000
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await expect.element(writing).not.toBeInTheDocument()
    expect(hosts()).toEqual([])
  })

  it('goes at once when its note is deleted, even when the notes can’t be loaded again', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await strokes(1)
    account.getBookNoteLinks.mockRejectedValue(new Error('offline'))
    await writing.getByRole('button', { name: 'More for this note' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
    await vi.waitFor(() => expect(hosts()).toEqual([]))
  })

  it('asks once, not twice, before its note opens on its own page with changes unsaved', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    hold(1, 'Page 1, paragraph 1.')
    const router = await mountReader()
    await write.click()
    await strokes(1)
    online = false
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Couldn’t save, retrying')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await writing.getByRole('button', { name: 'More for this note' }).click()
    await page.getByRole('menuitem', { name: 'Open the note' }).click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/account/notes/${idOf(1)}`))
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('says when its note can’t be opened there, and closes', async () => {
    hold(1, 'Page 1, paragraph 1.')
    account.getNoteEditor.mockRejectedValue(new Error('offline'))
    await mountReader()
    await drawn()
    await write.click()
    await expect
      .element(writing.getByRole('status'))
      .toHaveTextContent('This note couldn’t be opened here. Check your connection and try again.')
    await expect.element(writing.getByTestId('ink-strip-ink')).toBeVisible()
    await done.click()
    await expect.element(write).toHaveFocus()
  })

  it('closes when its note is attached elsewhere meanwhile', async () => {
    hold(1, 'Page 1, paragraph 1.')
    await mountReader()
    await write.click()
    await strokes(1)
    await page.getByTestId('reader-notes').last().click()
    account.getNotesList.mockResolvedValue({
      kind: 'list',
      pageColor: 'light',
      q: null,
      total: 1,
      notes: [{ ...stripAfter('Page 1'), id: idOf(1), title: 'Remark 1', pageCount: 1, book: null }],
    })
    await page.getByRole('button', { name: 'Attach a note you have' }).click()
    await page.getByTestId('attach-note').click()
    await vi.waitFor(() => expect(hosts()).toEqual([]))
  })

  it('stops following the voice, which goes on', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], content: essays })
    onTestFinished(() => {
      speech.current = null
    })
    hold(1, 'Page 1, paragraph 1.')
    const router = await mountReader()
    textRoot().lastElementChild?.scrollIntoView({ block: 'center' })
    selectPhrase(textRoot(), `Page 1, paragraph 40. ${LINES}`)
    await page.getByRole('button', { name: 'Read aloud from here' }).click()
    await vi.waitFor(() => expect(speech.current?.said.length).toBe(1))
    await write.click()
    await strokes(1)
    for (let i = 0; i < 3; i++) {
      const said = speech.current?.said.length ?? 0
      speech.current?.finish()
      await vi.waitFor(() => expect(speech.current?.said.length).toBeGreaterThan(said))
    }
    expect(speech.current?.said.some((line) => line.includes('Page 2'))).toBe(true)
    expect(router.state.location.pathname).toBe(HISTORY)
    await expect.element(writing).toBeInTheDocument()
  })

  it('has no accessibility problems open, nor with its menu open, and no English in the pseudo-locale', async () => {
    hold(1, 'Page 1, paragraph 1.')
    const note = held.get(idOf(1))
    if (note?.link) note.link = { ...note.link, passage: 'Ƥàŕàĝŕàƥĥ', title: 'Ŕéɱàŕķ' }
    await mountReader({ context: { locale: 'en-XA' } })
    await strip.getByTestId('ink-strip-write').click()
    await strokes1()
    await expectNoAxeViolations(writing.element())
    expect(untranslatedWords(visibleText(writing.element() as HTMLElement))).toEqual([])
    await writing.getByTestId('ink-strip-menu').click()
    const menu = page.getByRole('menu')
    await expect.element(menu).toBeVisible()
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})))
    await expectNoAxeViolations(menu.element())
    expect(untranslatedWords(visibleText(menu.element() as HTMLElement))).toEqual([])
  })
  /** The paper with one stroke, whatever the language its name is in. */
  const strokes1 = () => expect.element(writing.getByTestId('note-page')).toHaveAttribute('data-strokes', '1')
})
