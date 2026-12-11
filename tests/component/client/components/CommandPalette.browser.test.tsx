import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { CommandPaletteProvider, forgetSearchIndex, useCommandPalette } from '~/client/components/CommandPalette'
import { privateBookHref, privateBookSlug } from '~/shared/content/book-slug'
import { chapterPageHref } from '~/shared/content/navigation'
import type { SearchEntry } from '~/shared/content/search-index'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt, type TestRouteContext } from '../../../support/client/router'

/** The catalogue's index, cached for the page, and the reader's own, asked for each time the palette opens. */
const server = vi.hoisted(() => ({
  getSearchIndex: vi.fn<() => Promise<SearchEntry[]>>(),
  getMySearchIndex: vi.fn<() => Promise<SearchEntry[]>>(),
}))
vi.mock('~/server/functions', () => ({ getSearchIndex: server.getSearchIndex }))
vi.mock('~/server/account-functions', () => ({ getMySearchIndex: server.getMySearchIndex }))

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

/** Every state of the palette: loading, its first results signed out and in, a search's results, and none found. */
const PALETTE_STATES: [string, { context: TestRouteContext; loading?: boolean; query?: string }][] = [
  ['loading the catalogue', { context: SIGNED_OUT, loading: true }],
  ['signed out, before a search', { context: SIGNED_OUT }],
  ['signed in, before a search', { context: SIGNED_IN }],
  ['signed in, with a chapter found', { context: SIGNED_IN, query: 'volume' }],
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
  else await expect.poll(titles).toEqual(['Ṽółúmé ţĥé Ƒìŕşţ'])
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
