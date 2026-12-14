import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import { Route } from '~/routes/library/$series/$book'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import { buildBookPage } from '~/shared/content/book-page'
import { type BookSearchHit, searchBook } from '~/shared/content/book-search'
import type { AudioBook, BookContent } from '~/shared/content/schema'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import type { ShelvesState } from '~/shared/shelves/contract'
import { chapterFixture, pagedFixture } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'
import { accented, settleCovers } from '../../../../support/client/text-states'

/** The loader and the in-book search are server functions; read aloud's chapter text is one too, unused here. */
const server = vi.hoisted(() => ({
  getBookPage: vi.fn<() => Promise<unknown>>(),
  searchInBook: vi.fn<(input: { data: { book: string; q: string } }) => Promise<BookSearchHit[]>>(),
  getShelves: vi.fn<() => Promise<ShelvesState>>(),
}))
vi.mock('~/server/functions', () => ({
  getBookPage: server.getBookPage,
  searchInBook: server.searchInBook,
  getSpeechChapter: vi.fn(),
}))
vi.mock('~/server/account-functions', () => ({ getShelves: server.getShelves }))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }
const SIGNED_OUT: TestRouteContext = { viewer: null }
const RATING: RatingState = { state: 'hidden' }
const HIDDEN: BookStatusState = { state: 'hidden' }

const ESSAYS_AUDIO: AudioBook = {
  bookSlug: 'essays',
  credit: 'LibriVox',
  sourceUrl: 'https://librivox.org/essays',
  episodes: [
    {
      id: 'e1',
      slug: 'history',
      title: 'History',
      number: 1,
      durationMs: 25 * 60_000,
      audioUrl: '/audio/essays/1.mp3',
      chapterRef: 'history',
    },
    {
      id: 'e2',
      slug: 'self-reliance',
      title: 'Self-Reliance',
      number: 2,
      durationMs: 50 * 60_000,
      audioUrl: '/audio/essays/2.mp3',
    },
  ],
}

/** The page getBookPage sends for a fixture book, built by the server's own buildBookPage. */
function bookPage(content: BookContent, where: { series: string; book: string }, audio: AudioBook | null) {
  const built = buildBookPage(fixtureCatalog, content, audio, where.series, where.book)
  if (!built) throw new Error(`No fixture book ${where.book}`)
  return { ...built, removed: false, rating: RATING, status: HIDDEN, journal: HIDDEN }
}

const ESSAYS = { series: 'emerson', book: 'essays' }
const CONFESSIONS = { series: 'inner-path', book: 'confessions' }

let played: string[]
let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  localStorage.clear()
  played = playAtOnce()
  server.getBookPage.mockResolvedValue(bookPage(chapterFixture, ESSAYS, ESSAYS_AUDIO))
  server.searchInBook.mockImplementation(async ({ data }) => searchBook(chapterFixture, data.q))
  server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

function openBook(where = ESSAYS, { context = SIGNED_OUT, query = '' } = {}) {
  return mountRoute(
    Route,
    '/library/$series/$book',
    { sourceUrl: null },
    { url: `/library/${where.series}/${where.book}${query}`, context, wrap: withPlayer },
  )
}

const main = page.getByRole('main')
const tabs = page.getByRole('tablist', { name: 'Format' })
const textTab = tabs.getByRole('tab', { name: 'Text' })
const audioTab = tabs.getByRole('tab', { name: 'Audiobook' })
const contents = page.getByRole('region', { name: 'Contents' })
const audioList = page.getByRole('region', { name: 'Audiobook' })
const searchBox = contents.getByRole('searchbox', { name: 'Search in book' })
/** The matches heading and list are announced as they change, but have no role of their own. */
const hits = page.getByTestId('book-text-hits')

describe('a catalogue book’s page', () => {
  it('has no accessibility problems', async () => {
    await openBook(ESSAYS, { context: SIGNED_IN })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Essays')
    await expect.element(contents).toBeVisible()
    await expectNoAxeViolations()
  })

  it('shows the book: its series, author, facts, contents, sources and more from its series', async () => {
    await openBook()
    expect(server.getBookPage).toHaveBeenCalledWith({ data: { series: 'emerson', book: 'essays' } })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Essays')
    await expect.element(main.getByText('Emerson', { exact: true })).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/library')
    const values = main.getByRole('definition')
    await expect.element(values.nth(0)).toHaveTextContent('3')
    await expect.element(main.getByRole('term').nth(1)).toHaveTextContent('Audiobook')
    await expect.element(values.nth(1)).toHaveTextContent('1 hr 15 min')
    await expect.element(values.nth(2)).toHaveTextContent('English')
    await expect
      .element(main.getByRole('link', { name: 'Start reading' }))
      .toHaveAttribute('href', '/read/essays/history')
    await expect
      .element(contents.getByRole('link', { name: '01 History' }))
      .toHaveAttribute('href', '/read/essays/history')
    await expect
      .element(contents.getByRole('link', { name: '02 Self-Reliance' }))
      .toHaveAttribute('href', '/read/essays/self-reliance')
    await expect.element(textTab).toHaveAttribute('aria-selected', 'true')
    const more = page.getByRole('complementary', { name: 'More from this series' })
    await expect
      .element(more.getByRole('link', { name: 'Representative Men' }))
      .toHaveAttribute('href', '/library/emerson/representative-men')
    await expect.element(main.getByRole('link', { name: 'Test' })).toHaveAttribute('href', 'https://example.com')
    await expect
      .element(main.getByRole('link', { name: 'LibriVox' }))
      .toHaveAttribute('href', 'https://librivox.org/essays')
    expect(main.getByRole('button', { name: /Remove from library/ }).query()).toBeNull()
  })

  it('has no format tabs, Listen button or audio credit for a book without an audiobook', async () => {
    server.getBookPage.mockResolvedValue(bookPage(chapterFixture, ESSAYS, null))
    await openBook(ESSAYS, { query: '?tab=audio' })
    await expect.element(contents).toBeVisible()
    expect(tabs.query()).toBeNull()
    expect(main.getByRole('button', { name: 'Listen' }).query()).toBeNull()
    expect(
      main
        .getByRole('term')
        .elements()
        .map((term) => term.textContent),
    ).toEqual(['Chapters', 'Language'])
    expect(main.getByRole('link', { name: 'LibriVox' }).query()).toBeNull()
  })

  it('goes back to its series, not the library, for a paged book, with chapters at their printed pages', async () => {
    server.getBookPage.mockResolvedValue(bookPage(pagedFixture, CONFESSIONS, null))
    await openBook(CONFESSIONS)
    await expect
      .element(main.getByRole('link', { name: 'The Inner Path' }).first())
      .toHaveAttribute('href', '/library/inner-path')
    await expect
      .element(contents.getByRole('link', { name: '02 The Search' }))
      .toHaveAttribute('href', '/read/confessions/9')
  })

  it('shows a signed-out reader no reading status', async () => {
    await openBook()
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Essays')
    expect(main.getByTestId('book-status').query()).toBeNull()
  })

  it('shows a signed-in reader the book’s reading status under the rating', async () => {
    server.getBookPage.mockResolvedValue({
      ...bookPage(chapterFixture, ESSAYS, ESSAYS_AUDIO),
      status: { state: 'ready', status: 'finished', reads: 2, finishedAt: '2026-12-03T12:00:00.000Z', stopped: null },
    })
    await openBook(ESSAYS, { context: SIGNED_IN })
    await expect.element(main.getByRole('combobox', { name: 'Status' })).toHaveValue('finished')
    await expect.element(main.getByTestId('book-status-line')).toHaveTextContent('Finished 3 Dec 2026 · read 2 times')
  })

  it('shows a signed-in reader their journal of the book after the header', async () => {
    server.getBookPage.mockResolvedValue({
      ...bookPage(chapterFixture, ESSAYS, ESSAYS_AUDIO),
      journal: {
        state: 'ready',
        note: 'Read slowly.',
        entries: [
          {
            id: 'e1',
            book: 'essays',
            day: '2026-12-01',
            text: 'Self-reliance first.',
            source: 'mine',
            question: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z',
          },
        ],
        total: 4,
      },
    })
    await openBook(ESSAYS, { context: SIGNED_IN })
    const journal = main.getByTestId('book-journal')
    await expect.element(journal.getByRole('heading', { name: 'Your journal' })).toBeVisible()
    await expect.element(journal.getByTestId('book-journal-note')).toHaveTextContent('Read slowly.')
    await expect
      .element(journal.getByTestId('book-journal-entry'))
      .toHaveTextContent('Tuesday, 1 December 2026Self-reliance first.')
    await expect
      .element(journal.getByRole('link', { name: 'Open journal (4 entries)' }))
      .toHaveAttribute('href', '/account/journal?book=essays')
    const hero = page.getByRole('region', { name: 'Essays' }).element()
    expect(hero.compareDocumentPosition(journal.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('leaves the journal out for a visitor who is signed out', async () => {
    await openBook()
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Essays')
    expect(main.getByTestId('book-journal').query()).toBeNull()
  })

  it('offers a reader who is signed in to remove it from their library', async () => {
    await openBook(ESSAYS, { context: SIGNED_IN })
    await expect.element(main.getByRole('button', { name: /Remove from library/ })).toBeVisible()
  })
})

describe('a catalogue book’s audiobook', () => {
  it('switches to the audiobook’s chapters and back, keeping the tab in the address', async () => {
    const router = await openBook()
    await userEvent.click(audioTab)
    await expect.element(audioTab).toHaveAttribute('aria-selected', 'true')
    await expect.element(audioList.getByText('2 chapters · 1 hr 15 min')).toBeVisible()
    expect(router.state.location.search).toEqual({ tab: 'audio' })
    expect(contents.query()).toBeNull()
    await userEvent.click(textTab)
    await expect.element(contents).toBeVisible()
    expect(router.state.location.search).toEqual({})
  })

  it('opens on the audiobook’s chapters from the address', async () => {
    await openBook(ESSAYS, { query: '?tab=audio' })
    const history = audioList.getByRole('button', { name: /History/ })
    await expect.element(history).toHaveAttribute('aria-pressed', 'false')
  })

  it('names each audiobook chapter with its title, number and length kept apart', async () => {
    await openBook(ESSAYS, { query: '?tab=audio' })
    await expect
      .element(audioList.getByRole('button', { name: /History/ }))
      .toHaveAccessibleName('Play History, Chapter 1, 25 min')
  })

  it('plays a chapter the listener picks, marking it', async () => {
    await openBook(ESSAYS, { query: '?tab=audio' })
    const selfReliance = audioList.getByRole('button', { name: /Self-Reliance/ })
    await userEvent.click(selfReliance)
    await expect.element(selfReliance).toHaveAttribute('aria-pressed', 'true')
    await expect.element(selfReliance).toHaveAccessibleName(/^Pause Self-Reliance/)
    expect(played).toEqual(['/audio/essays/2.mp3'])
  })

  it('starts the first chapter on Listen and shows the audiobook, without starting it again', async () => {
    const router = await openBook()
    const listen = main.getByRole('button', { name: 'Listen' })
    await userEvent.click(listen)
    await expect.element(audioList.getByRole('button', { name: /History/ })).toHaveAttribute('aria-pressed', 'true')
    expect(router.state.location.search).toEqual({ tab: 'audio' })
    await userEvent.click(listen)
    expect(played).toEqual(['/audio/essays/1.mp3'])
  })
})

describe('a catalogue book’s page on an e-ink display', () => {
  it('jumps to the audiobook on Listen at once, not smoothly', async () => {
    document.documentElement.setAttribute('data-reader-eink', 'on')
    onTestFinished(() => document.documentElement.removeAttribute('data-reader-eink'))
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    await mountRoute(
      Route,
      '/library/$series/$book',
      { sourceUrl: null },
      { url: '/library/emerson/essays', context: SIGNED_OUT, wrap: (ui) => <SiteMotion>{withPlayer(ui)}</SiteMotion> },
    )
    await userEvent.click(main.getByRole('button', { name: 'Listen' }))
    await expect.poll(() => scrolled.mock.calls.length).toBeGreaterThan(0)
    expect(scrolled).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })
})

describe('a catalogue book’s search', () => {
  it('narrows the contents to the chapters whose titles match, and clears', async () => {
    await openBook()
    await userEvent.fill(searchBox, 'self')
    await expect.element(contents.getByRole('link', { name: '02 Self-Reliance' })).toBeVisible()
    expect(contents.getByRole('link', { name: '01 History' }).query()).toBeNull()
    await userEvent.click(contents.getByRole('button', { name: 'Clear' }))
    await expect.element(searchBox).toHaveValue('')
    await expect.element(contents.getByRole('link', { name: '01 History' })).toBeVisible()
  })

  it('searches the text, showing each match with its chapter and page', async () => {
    await openBook()
    await userEvent.fill(searchBox, 's1')
    await expect.element(hits.getByRole('heading', { level: 3 })).toHaveTextContent('In the text · 1 match')
    expect(server.searchInBook).toHaveBeenCalledWith({ data: { book: 'essays', q: 's1' } })
    const hit = hits.getByRole('link')
    await expect.element(hit).toHaveAttribute('href', '/read/essays/self-reliance')
    await expect.element(hit.getByText('Self-Reliance · page 1')).toBeVisible()
    await expect.element(hit.getByText('s1', { exact: true })).toHaveProperty('tagName', 'MARK')
    await expect.element(contents.getByText('No chapters match “s1”.')).toBeVisible()
  })

  it('names the printed page of a match in a paged book', async () => {
    server.getBookPage.mockResolvedValue(bookPage(pagedFixture, CONFESSIONS, null))
    server.searchInBook.mockImplementation(async ({ data }) => searchBook(pagedFixture, data.q))
    await openBook(CONFESSIONS)
    await userEvent.fill(searchBox, 'page 10')
    await expect.element(hits.getByText('The Search · p. 10')).toBeVisible()
  })

  it('waits for two characters before searching the text', async () => {
    await openBook()
    await userEvent.fill(searchBox, 'h')
    await expect.element(contents.getByRole('link', { name: '01 History' })).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.searchInBook).not.toHaveBeenCalled()
    expect(hits.query()).toBeNull()
  })

  it('sends one search once the reader stops typing', async () => {
    await openBook()
    await userEvent.type(searchBox, 'history')
    await expect.element(hits).toBeVisible()
    expect(server.searchInBook).toHaveBeenCalledTimes(1)
  })

  it('shows no matches when the search fails', async () => {
    server.searchInBook.mockRejectedValue(new TypeError('Failed to fetch'))
    await openBook()
    await userEvent.fill(searchBox, 'history')
    await expect.element(hits.getByRole('heading', { level: 3 })).toHaveTextContent('In the text · 0 matches')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('a catalogue book’s page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  const journalOf = (data: Data): JournalSummaryState => ({
    state: 'ready' as const,
    note: data('Read slowly.'),
    entries: [
      {
        id: 'e1',
        book: 'essays',
        day: '2026-12-01',
        text: data('Self-reliance first.'),
        source: 'ask' as const,
        question: data('What is trust?'),
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    total: 1,
  })

  /** The page for `where`, built as the server builds it from the fixtures with their text written by `data`. */
  /** What getBookPage sends: the page, and the reader's own marks on the book. */
  type PageData = NonNullable<ReturnType<typeof buildBookPage>> & {
    removed: boolean
    rating: RatingState
    status: BookStatusState
    journal: JournalSummaryState
  }

  function written(
    data: Data,
    content: BookContent,
    where: { series: string; book: string },
    audio: AudioBook | null,
  ): PageData {
    const catalog = {
      ...fixtureCatalog,
      collections: fixtureCatalog.collections.map((c) => ({ ...c, title: data(c.title) })),
      series: fixtureCatalog.series.map((s) => ({ ...s, title: data(s.title), description: data(s.description) })),
      books: fixtureCatalog.books.map((b) => ({
        ...b,
        title: data(b.title),
        author: data(b.author),
        shortDescription: data(b.shortDescription || 'A book of essays.'),
        source: { ...b.source, name: data(b.source.name), license: data(b.source.license) },
      })),
    }
    const chapters =
      content.kind === 'chapter'
        ? { ...content, chapters: content.chapters.map((c) => ({ ...c, title: data(c.title) })) }
        : { ...content, chapters: content.chapters.map((c) => ({ ...c, title: data(c.title) })) }
    const sound = audio && {
      ...audio,
      credit: data(audio.credit),
      episodes: audio.episodes.map((e) => ({ ...e, title: data(e.title) })),
    }
    const built = buildBookPage(catalog, chapters, sound, where.series, where.book)
    if (!built) throw new Error(`No fixture book ${where.book}`)
    return { ...built, removed: false, rating: RATING, status: HIDDEN, journal: { state: 'hidden' } }
  }

  interface TextState {
    context: TestRouteContext
    query?: string
    page: (data: Data) => PageData
    shelves?: (data: Data) => ShelvesState
    act?: () => Promise<void>
    ready: string
  }

  const shelf = (n: number, name: string, books: string[]) => ({
    id: `6f1c0000-0000-4000-8000-00000000000${n}`,
    name,
    books,
    rules: null,
  })

  const STATES: [string, TextState][] = [
    [
      'an ebook with an audiobook, signed out',
      {
        context: SIGNED_OUT,
        page: (data) => written(data, chapterFixture, ESSAYS, ESSAYS_AUDIO),
        ready: 'book-chapter',
      },
    ],
    [
      'the audiobook’s chapters, signed in, finished twice and rated',
      {
        context: SIGNED_IN,
        query: '?tab=audio',
        page: (data) => ({
          ...written(data, chapterFixture, ESSAYS, ESSAYS_AUDIO),
          rating: { state: 'ready', stars: 4 },
          status: {
            state: 'ready',
            status: 'finished',
            reads: 2,
            finishedAt: '2026-12-03T12:00:00.000Z',
            stopped: null,
          },
          journal: journalOf(data),
        }),
        shelves: (data) => ({ state: 'ready', shelves: [shelf(1, data('Favourites'), ['essays'])] }),
        ready: 'book-episode',
      },
    ],
    [
      'signed in, stopped partway, on two shelves, with an empty journal',
      {
        context: SIGNED_IN,
        page: (data) => ({
          ...written(data, chapterFixture, ESSAYS, null),
          rating: { state: 'ready', stars: 1 },
          status: {
            state: 'ready',
            status: 'did_not_finish',
            reads: 0,
            finishedAt: null,
            stopped: { label: 'Ch. 1 · p. 2', href: '/read/essays/history/2' },
          },
          journal: { state: 'ready', note: null, entries: [], total: 0 },
        }),
        shelves: (data) => ({
          state: 'ready',
          shelves: [shelf(1, data('Favourites'), ['essays']), shelf(2, data('Later'), ['essays'])],
        }),
        ready: 'book-status-stopped',
      },
    ],
    [
      'signed in, reading again, removed, with nothing loaded',
      {
        context: SIGNED_IN,
        page: (data) => ({
          ...written(data, chapterFixture, ESSAYS, null),
          removed: true,
          rating: { state: 'unavailable' },
          status: {
            state: 'ready',
            status: 'reading',
            reads: 1,
            finishedAt: '2026-12-03T12:00:00.000Z',
            stopped: null,
          },
          journal: { state: 'unavailable' },
        }),
        shelves: () => ({ state: 'unavailable' }),
        ready: 'book-removal-status',
      },
    ],
    [
      'signed in, with the status unavailable',
      {
        context: SIGNED_IN,
        page: (data) => ({ ...written(data, chapterFixture, ESSAYS, null), status: { state: 'unavailable' } }),
        ready: 'book-status-unavailable',
      },
    ],
    [
      'signed in, stopped with no place',
      {
        context: SIGNED_IN,
        page: (data) => ({
          ...written(data, chapterFixture, ESSAYS, null),
          status: { state: 'ready', status: 'did_not_finish', reads: 0, finishedAt: null, stopped: null },
        }),
        ready: 'book-status-line',
      },
    ],
    [
      'a paged book',
      { context: SIGNED_OUT, page: (data) => written(data, pagedFixture, CONFESSIONS, null), ready: 'book-chapter' },
    ],
    [
      'a search of the text',
      {
        context: SIGNED_OUT,
        page: (data) => {
          const content = {
            ...chapterFixture,
            chapters: chapterFixture.chapters.map((c) => ({ ...c, title: data(c.title) })),
          }
          server.searchInBook.mockImplementation(async ({ data: asked }) => searchBook(content, asked.q))
          return written(data, chapterFixture, ESSAYS, ESSAYS_AUDIO)
        },
        act: () => userEvent.fill(page.getByTestId('book-search'), 'h1'),
        ready: 'book-hit',
      },
    ],
    [
      'the shelf picker',
      {
        context: SIGNED_IN,
        page: (data) => written(data, chapterFixture, ESSAYS, null),
        shelves: (data) => ({ state: 'ready', shelves: [shelf(1, data('Favourites'), ['essays'])] }),
        act: () => userEvent.click(page.getByTestId('book-add-to-shelf')),
        ready: 'shelf-picker-shelf',
      },
    ],
    [
      'the shelf picker with no shelves',
      {
        context: SIGNED_IN,
        page: (data) => written(data, chapterFixture, ESSAYS, null),
        act: () => userEvent.click(page.getByTestId('book-add-to-shelf')),
        ready: 'shelf-picker-empty',
      },
    ],
  ]

  async function openState(
    { context, query = '', page: built, shelves, act, ready }: TextState,
    data: Data,
    locale?: 'en-XA',
  ) {
    server.getBookPage.mockResolvedValue(built(data))
    if (shelves) server.getShelves.mockResolvedValue(shelves(data))
    const router = await openBook(ESSAYS, { context: { ...context, ...(locale && { locale }) }, query })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await act?.()
    await expect.element(page.getByTestId(ready).first()).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
