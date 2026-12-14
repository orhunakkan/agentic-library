import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { CommandPaletteProvider, forgetSearchIndex, useCommandPalette } from '~/client/components/CommandPalette'
import { privateBookHref, privateBookSlug } from '~/shared/content/book-slug'
import { chapterPageHref } from '~/shared/content/navigation'
import type { SearchEntry } from '~/shared/content/search-index'
import type { LibraryHit } from '~/shared/library-search/query'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt, type TestRouteContext } from '../../../support/client/router'

/**
 * The catalogue's index, cached for the page, the reader's own, asked for each time the palette opens, and the search
 * of the text of the reader's own books.
 */
const server = vi.hoisted(() => ({
  getSearchIndex: vi.fn<() => Promise<SearchEntry[]>>(),
  getMySearchIndex: vi.fn<() => Promise<SearchEntry[]>>(),
  searchMyLibrary: vi.fn<(input: { data: { q: string } }) => Promise<LibraryHit[]>>(),
}))
vi.mock('~/server/functions', () => ({ getSearchIndex: server.getSearchIndex }))
vi.mock('~/server/account-functions', () => ({
  getMySearchIndex: server.getMySearchIndex,
  searchMyLibrary: server.searchMyLibrary,
}))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }
const SIGNED_OUT: TestRouteContext = { viewer: null }

const CATALOGUE: SearchEntry[] = [
  { kind: 'series', title: 'Emerson', context: '', bookCount: 2, href: '/library/emerson' },
  { kind: 'book', title: 'Essays', context: 'Ralph Waldo Emerson', href: '/library/emerson/essays' },
  { kind: 'chapter', title: 'Self-Reliance', context: 'Essays', href: '/read/essays/self-reliance/1' },
]

const BOOK_ID = '0b5e0000-0000-4000-8000-000000000001'
const ARTICLE_ID = '0b5e0000-0000-4000-8000-000000000002'
const OWN: SearchEntry[] = [
  { kind: 'book', title: 'Emma', context: 'Jane Austen', href: privateBookHref(BOOK_ID) },
  {
    kind: 'chapter',
    title: 'Volume the First',
    context: 'Emma',
    href: chapterPageHref(privateBookSlug(BOOK_ID), 'chapter-1', 1),
  },
  { kind: 'book', title: 'Personal Essays', context: 'Ada Lovelace', href: privateBookHref(ARTICLE_ID) },
]

/** A button that opens the palette, as the top bar's search button does. */
function Opener() {
  const { setOpen } = useCommandPalette()
  return (
    <button type="button" onClick={() => setOpen(true)}>
      Open search
    </button>
  )
}

const openPage = (context: TestRouteContext) =>
  mountAt(
    '/library',
    <CommandPaletteProvider>
      <Opener />
    </CommandPaletteProvider>,
    context,
  )

const openPalette = () => userEvent.click(page.getByRole('button', { name: 'Open search' }))
const input = page.getByRole('combobox')
const results = page.getByTestId('search-result')
const titles = () =>
  results
    .elements()
    .map((result) => result.querySelector('.font-medium')?.textContent)
    .filter(Boolean)

beforeEach(() => {
  forgetSearchIndex()
  server.getSearchIndex.mockResolvedValue(CATALOGUE)
  server.getMySearchIndex.mockResolvedValue(OWN)
  server.searchMyLibrary.mockResolvedValue([])
})

describe('the search palette, signed out', () => {
  it('searches the catalogue only, with the library’s wording', async () => {
    await openPage(SIGNED_OUT)
    await openPalette()
    await expect.element(page.getByRole('dialog', { name: 'Search the library' })).toBeVisible()
    await expect.element(input).toHaveAttribute('placeholder', 'Search books, series and chapters')
    await expect.element(input).toHaveAccessibleName('Search books, series and chapters')
    await expect.poll(titles).toEqual(['Essays', 'Emerson'])
    expect(server.getMySearchIndex).not.toHaveBeenCalled()
  })

  it('never searches the text of books', async () => {
    await openPage(SIGNED_OUT)
    await openPalette()
    await userEvent.fill(input, 'essays')
    await expect.poll(titles).toEqual(['Essays', 'Self-Reliance'])
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.searchMyLibrary).not.toHaveBeenCalled()
    await expect.element(page.getByTestId('search-text-hits')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('search-text-loading')).not.toBeInTheDocument()
  })
})

describe('the search palette, signed in', () => {
  it('says it searches the reader’s books', async () => {
    await openPage(SIGNED_IN)
    await openPalette()
    await expect.element(page.getByRole('dialog', { name: 'Search your books, series and chapters' })).toBeVisible()
    await expect.element(input).toHaveAttribute('placeholder', 'Search your books, series and chapters')
    await expect.element(input).toHaveAccessibleName('Search your books, series and chapters')
  })

  it('has no accessibility problems open with results', async () => {
    await openPage(SIGNED_IN)
    await openPalette()
    await expect.poll(titles).toEqual(['Emma', 'Personal Essays', 'Essays', 'Emerson'])
    await expectNoAxeViolations()
  })

  it('lists the reader’s own books before the catalogue’s', async () => {
    await openPage(SIGNED_IN)
    await openPalette()
    await expect.poll(titles).toEqual(['Emma', 'Personal Essays', 'Essays', 'Emerson'])
  })

  it('finds the reader’s own book by its author and its chapter by its title', async () => {
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'austen')
    await expect.poll(titles).toEqual(['Emma'])
    await expect.element(page.getByRole('option').first().getByText('Book · Jane Austen')).toBeVisible()
    await userEvent.fill(input, 'volume first')
    await expect.poll(titles).toEqual(['Volume the First'])
    await expect.element(page.getByRole('option').first().getByText('Chapter · Emma')).toBeVisible()
    await userEvent.fill(input, 'essays')
    await expect.poll(titles).toEqual(['Personal Essays', 'Essays', 'Self-Reliance'])
  })

  it('opens the reader’s own book with Enter', async () => {
    const router = await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.poll(titles).toEqual(['Emma', 'Volume the First'])
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => router.state.location.pathname).toBe(privateBookHref(BOOK_ID))
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks for the reader’s books each time it opens, so a new import is found', async () => {
    await openPage(SIGNED_IN)
    await openPalette()
    await expect.poll(titles).toContain('Emma')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    server.getMySearchIndex.mockResolvedValue([
      {
        kind: 'book',
        title: 'Persuasion',
        context: 'Jane Austen',
        href: privateBookHref('0b5e0000-0000-4000-8000-000000000003'),
      },
      ...OWN,
    ])
    await openPalette()
    await expect.poll(titles).toContain('Persuasion')
    expect(server.getMySearchIndex).toHaveBeenCalledTimes(2)
    expect(server.getSearchIndex).toHaveBeenCalledTimes(1)
  })

  it('still shows the catalogue when the reader’s books can’t be read', async () => {
    server.getMySearchIndex.mockRejectedValue(new TypeError('Failed to fetch'))
    await openPage(SIGNED_IN)
    await openPalette()
    await expect.poll(titles).toEqual(['Essays', 'Emerson'])
  })
})

/**
 * The indexes with accented titles and lines, as a book's title, its author and a series' line are the library's data,
 * which stays as it is in every language.
 */
const ACCENTED_CATALOGUE: SearchEntry[] = [
  { kind: 'series', title: 'Éméŕşóñ', context: '', bookCount: 2, href: '/library/emerson' },
  { kind: 'book', title: 'Éşşàýş', context: 'Ŕàłƥĥ Ŵàłđó Éméŕşóñ', href: '/library/emerson/essays' },
  { kind: 'chapter', title: 'Şéłƒ-Ŕéłìàñçé', context: 'Éşşàýş', href: '/read/essays/self-reliance/1' },
]
const ACCENTED_OWN: SearchEntry[] = [
  { kind: 'book', title: 'Émmà', context: 'Ĵàñé Àúşţéñ', href: privateBookHref(BOOK_ID) },
  {
    kind: 'chapter',
    title: 'Ṽółúmé ţĥé Ƒìŕşţ',
    context: 'Émmà',
    href: chapterPageHref(privateBookSlug(BOOK_ID), 'chapter-1', 1),
  },
]

/** A page of the reader's own book that a text search found, accented as the book's text is its own. */
const ACCENTED_HITS: LibraryHit[] = [
  {
    href: chapterPageHref(privateBookSlug(BOOK_ID), 'chapter-1', 3),
    kind: 'book',
    bookTitle: 'Émmà',
    chapterTitle: 'Ṽółúmé ţĥé Ƒìŕşţ',
    page: 3,
    snippet: [
      { text: 'À çóḿƒóŕţàƀłé ', hit: false },
      { text: 'ĥómé', hit: true },
    ],
  },
]

/**
 * Every state of the palette: loading, its first results signed out and in, a search's results, text found in a book,
 * and none found.
 */
const PALETTE_STATES: [string, { context: TestRouteContext; loading?: boolean; query?: string }][] = [
  ['loading the catalogue', { context: SIGNED_OUT, loading: true }],
  ['signed out, before a search', { context: SIGNED_OUT }],
  ['signed in, before a search', { context: SIGNED_IN }],
  ['signed in, with a chapter found', { context: SIGNED_IN, query: 'volume' }],
  ['signed in, with text found in a book', { context: SIGNED_IN, query: 'home' }],
  ['signed in, with nothing found', { context: SIGNED_IN, query: 'zzz' }],
]

async function openPaletteIn(
  locale: TestRouteContext['locale'],
  { context, loading, query }: { context: TestRouteContext; loading?: boolean; query?: string },
) {
  server.getSearchIndex.mockImplementation(() =>
    loading ? new Promise<SearchEntry[]>(() => {}) : Promise.resolve(ACCENTED_CATALOGUE),
  )
  server.getMySearchIndex.mockResolvedValue(ACCENTED_OWN)
  server.searchMyLibrary.mockResolvedValue(query === 'home' ? ACCENTED_HITS : [])
  await openPage({ ...context, locale })
  await openPalette()
  if (loading) {
    await expect.element(page.getByTestId('search-loading')).toBeVisible()
    return
  }
  await expect.poll(titles).toContain('Éşşàýş')
  if (query === undefined) return
  await userEvent.fill(input, query)
  if (query === 'zzz') await expect.element(page.getByTestId('search-empty')).toBeVisible()
  else if (query === 'home') await expect.element(page.getByTestId('search-text-hit')).toBeVisible()
  else await expect.poll(titles).toEqual(['Ṽółúmé ţĥé Ƒìŕşţ'])
  await expect.element(page.getByTestId('search-text-loading')).not.toBeInTheDocument()
}

describe('the search palette’s text', () => {
  it.each(PALETTE_STATES)('reads in English as it did before translation: %s', async (_state, state) => {
    await openPaletteIn('en', state)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(PALETTE_STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    await openPaletteIn('en-XA', state)
    /** The opener is the test's own button, and what was typed is the reader's own. */
    expect(untranslatedWords(visibleText(document.body), ['Open', 'search', 'zzz'])).toEqual([])
  })
})

const EMMA_PAGE = chapterPageHref(privateBookSlug(BOOK_ID), 'chapter-1', 3)
const ARTICLE_PAGE = chapterPageHref(privateBookSlug(ARTICLE_ID), 'essays', 1)
const TEXT_HITS: LibraryHit[] = [
  {
    href: EMMA_PAGE,
    kind: 'book',
    bookTitle: 'Emma',
    chapterTitle: 'Volume the First',
    page: 3,
    snippet: [
      { text: '…handsome, clever, and rich, with a comfortable ', hit: false },
      { text: 'home', hit: true },
      { text: ' and happy disposition…', hit: false },
    ],
  },
  {
    href: ARTICLE_PAGE,
    kind: 'article',
    bookTitle: 'Personal Essays',
    chapterTitle: 'Essays',
    page: 1,
    snippet: [
      { text: 'A ', hit: false },
      { text: 'home', hit: true },
      { text: ' of one’s own.', hit: false },
    ],
  },
]
const textHits = page.getByTestId('search-text-hit')
const hitGroup = page.getByRole('group', { name: 'In the text of your books' })

describe('the search palette’s text hits', () => {
  it('shows pages of the reader’s books under the title matches, with book, chapter, page and marked words', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.element(hitGroup).toBeVisible()
    expect(server.searchMyLibrary).toHaveBeenLastCalledWith({ data: { q: 'emma' } })
    await expect.poll(titles).toEqual(['Emma', 'Volume the First'])
    const options = page.getByRole('option').elements()
    expect(options.map((option) => option.dataset.testid)).toEqual([
      'search-result',
      'search-result',
      'search-text-hit',
      'search-text-hit',
    ])
    expect(textHits.first().element().textContent).toMatch(/^Emma.*Volume the First · p\. 3/)
    expect([...textHits.first().element().querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['home'])
    expect(textHits.nth(1).element().textContent).toBe('Personal EssaysEssays · p. 1A home of one’s own.')
  })

  it('goes through titles then text hits with the arrow keys, and opens a hit with Enter', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    const router = await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.element(textHits.nth(1)).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}')
    const active = input.element().getAttribute('aria-activedescendant') ?? ''
    expect(document.getElementById(active)?.textContent).toContain('Volume the First · p. 3')
    expect(document.getElementById(active)?.getAttribute('aria-selected')).toBe('true')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => router.state.location.pathname).toBe(EMMA_PAGE)
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens a hit when it is clicked', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    const router = await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'home')
    await expect.element(textHits.nth(1)).toBeVisible()
    /** A DOM click: without the app's styles, the dialog's inert layer lies over the popup for the pointer. */
    textHits
      .nth(1)
      .element()
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await expect.poll(() => router.state.location.pathname).toBe(ARTICLE_PAGE)
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })

  it('says it is searching the text, and waits for it before saying nothing was found', async () => {
    const answer = Promise.withResolvers<LibraryHit[]>()
    server.searchMyLibrary.mockReturnValue(answer.promise)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'zzz')
    await expect.element(page.getByTestId('search-text-loading')).toHaveTextContent('Searching the text of your books…')
    await expect.element(page.getByRole('status')).toHaveTextContent('Searching the text of your books…')
    await expect.element(page.getByTestId('search-empty')).not.toBeInTheDocument()
    answer.resolve([])
    await expect.element(page.getByTestId('search-empty')).toBeVisible()
    await expect.element(page.getByTestId('search-text-loading')).not.toBeInTheDocument()
    await expect.element(page.getByRole('status')).toHaveTextContent('Nothing found in the text of your books')
  })

  it('tells a screen reader how many pages it found in the text', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.element(page.getByRole('status')).toHaveTextContent('2 pages found in the text of your books')
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS.slice(0, 1))
    await userEvent.fill(input, 'emma home')
    await expect.element(page.getByRole('status')).toHaveTextContent('1 page found in the text of your books')
    await userEvent.fill(input, 'e')
    await expect.element(page.getByRole('status')).toHaveTextContent('')
  })

  it('highlights the first option again when the catalogue arrives after the text hits', async () => {
    const catalogue = Promise.withResolvers<SearchEntry[]>()
    server.getSearchIndex.mockReturnValue(catalogue.promise)
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'essays')
    await expect.element(textHits.nth(1)).toBeVisible()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(input).toHaveAttribute('aria-activedescendant', 'palette-1')
    catalogue.resolve(CATALOGUE)
    await expect.poll(titles).toEqual(['Personal Essays', 'Essays', 'Self-Reliance'])
    await expect.element(input).toHaveAttribute('aria-activedescendant', 'palette-0')
  })

  it('shows text hits alone when no title matches, without saying nothing was found', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'home')
    await expect.element(textHits.nth(1)).toBeVisible()
    expect(titles()).toEqual([])
    await expect.element(page.getByTestId('search-empty')).not.toBeInTheDocument()
  })

  it('keeps the title results when the text search fails', async () => {
    server.searchMyLibrary.mockRejectedValue(new TypeError('Failed to fetch'))
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.poll(() => server.searchMyLibrary.mock.calls.length).toBe(1)
    await expect.element(page.getByTestId('search-text-loading')).not.toBeInTheDocument()
    await expect.poll(titles).toEqual(['Emma', 'Volume the First'])
    await expect.element(page.getByTestId('search-text-hits')).not.toBeInTheDocument()
  })

  it('has no accessibility problems with text hits shown', async () => {
    server.searchMyLibrary.mockResolvedValue(TEXT_HITS)
    await openPage(SIGNED_IN)
    await openPalette()
    await userEvent.fill(input, 'emma')
    await expect.element(textHits.nth(1)).toBeVisible()
    await expectNoAxeViolations()
  })
})
