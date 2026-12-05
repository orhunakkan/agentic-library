import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/highlights/index'
import type { HighlightHit, HighlightsPageState } from '~/server/highlights/page'
import { privateBookSlug } from '~/shared/content/book-slug'
import { isFiltering, matchesHighlight, parseHighlightFilter } from '~/shared/highlights/filter'
import type { HighlightView } from '~/shared/highlights/group'
import { mountRoute } from '../../../../support/client/router'

type PageData = Exclude<HighlightsPageState, { kind: 'signed_out' } | { kind: 'not_found' }>
type PageArgs = { data: { book?: string; q?: string; color?: string; noted?: true } }

const server = vi.hoisted(() => ({ getHighlightsPage: vi.fn<(args: PageArgs) => Promise<PageData>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the delete POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/highlights/actions', () => ({ handleHighlightsForm: vi.fn() }))

const BOOK = { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen', removed: false }

function view(id: string, text: string, color: HighlightView['color'], note: string | null, position: number) {
  const highlight: HighlightView = {
    id: `6f1c0000-0000-4000-8000-00000000000${id}`,
    color,
    note,
    tags: [],
    text,
    status: 'ok',
    place: {
      chapterIndex: 0,
      chapterTitle: 'Chapter 1',
      chapter: 'chapter-1',
      page: 1,
      pageHref: '/read/pride-and-prejudice/chapter-1/1',
      href: `/read/pride-and-prejudice/chapter-1/1#highlight-${id}`,
      label: 'Chapter 1, page 1',
      position,
      start: position,
      end: position + 1,
    },
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-29T10:00:00.000Z',
  }
  return highlight
}

const HIGHLIGHTS = [
  view('1', 'It is a truth universally acknowledged', 'yellow', 'The café opening', 1),
  view('2', 'A single man in possession of a good fortune', 'green', null, 2),
  view('3', 'Must be in want of a wife', 'green', 'Money', 3),
]

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
  server.getHighlightsPage.mockReset()
  /** Filters as the server does, so the list follows the URL. */
  server.getHighlightsPage.mockImplementation(async ({ data }) => {
    const filter = parseHighlightFilter(data)
    return {
      kind: 'book',
      book: BOOK,
      total: HIGHLIGHTS.length,
      highlights: HIGHLIGHTS.filter((highlight) => matchesHighlight(filter, highlight)),
    }
  })
})

const open = (query = '?book=pride-and-prejudice') =>
  mountRoute(
    Route,
    '/account/highlights/',
    { sourceUrl: null },
    {
      url: `/account/highlights${query}`,
      context: { viewer: { username: 'ada' } },
    },
  )

const search = page.getByRole('searchbox', { name: 'Search highlights' })
const filters = page.getByRole('group', { name: 'Filter highlights' })
const chip = (name: string) => filters.getByRole('button', { name, exact: true })
const items = page.getByTestId('my-highlights-item')
const count = page.getByTestId('my-highlights-count')

describe('filtering one book’s highlights', () => {
  it('shows every highlight with the filters above them, and no count until something is filtered', async () => {
    await open()
    await expect.element(search).toBeVisible()
    expect(items.elements()).toHaveLength(3)
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(chip('With a note')).toHaveAttribute('aria-pressed', 'false')
    expect(count.elements()).toHaveLength(0)
  })

  it('puts the words in the URL a moment after the last key, and shows only the highlights that match', async () => {
    const router = await open()
    await userEvent.type(search, 'TRUTH')
    await expect.poll(() => router.state.location.search).toMatchObject({ book: BOOK.slug, q: 'TRUTH' })
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
    expect(items.elements()).toHaveLength(1)
    await expect.element(items.first()).toMatchTextContent('It is a truth universally acknowledged')
    const asked = server.getHighlightsPage.mock.calls.map(([args]) => args.data.q)
    expect(asked).toEqual([undefined, 'TRUTH'])
  })

  it('sends the words at once on Enter, without waiting for the next key', async () => {
    const router = await open()
    await userEvent.type(search, 'wife{Enter}')
    expect(router.state.location.search).toMatchObject({ q: 'wife' })
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
  })

  it('finds words in a note, ignoring accents', async () => {
    const router = await open()
    await userEvent.type(search, 'cafe')
    await expect.poll(() => router.state.location.search.q).toBe('cafe')
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
  })

  it('narrows by colour and note at once from the chips, alone or with a query', async () => {
    const router = await open()
    await chip('Green').click()
    await expect.poll(() => router.state.location.search).toMatchObject({ color: 'green' })
    await expect.element(chip('Green')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(count).toHaveTextContent('Showing 2 of 3')

    await chip('With a note').click()
    await expect.poll(() => router.state.location.search).toMatchObject({ color: 'green', noted: true })
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
    await expect.element(items.first()).toMatchTextContent('Must be in want of a wife')

    await userEvent.type(search, 'single')
    await expect.poll(() => router.state.location.search.q).toBe('single')
    await expect.element(page.getByTestId('my-highlights-no-match')).toMatchTextContent('No highlights match.')

    await chip('With a note').click()
    await chip('All').click()
    await expect.poll(() => router.state.location.search).toEqual({ book: BOOK.slug, q: 'single' })
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
  })

  it('says nothing matches, and Clear filters shows everything and empties the box', async () => {
    const router = await open('?book=pride-and-prejudice&q=nothing&color=pink')
    await expect.element(search).toHaveValue('nothing')
    await expect.element(page.getByTestId('my-highlights-no-match')).toMatchTextContent('No highlights match.')
    expect(page.getByTestId('my-highlights-empty').elements()).toHaveLength(0)
    await expect.element(count).toHaveTextContent('Showing 0 of 3')

    await page.getByTestId('my-highlights-clear').click()
    await expect.poll(() => router.state.location.search).toEqual({ book: BOOK.slug })
    await expect.poll(() => items.elements().length).toBe(3)
    await expect.element(search).toHaveValue('')
    await expect.element(chip('All')).toHaveAttribute('aria-pressed', 'true')
  })

  it('still names every highlight in the book under Delete all while a filter is on', async () => {
    await open('?book=pride-and-prejudice&color=yellow')
    await expect.element(count).toHaveTextContent('Showing 1 of 3')
    await expect.element(page.getByTestId('my-highlights-delete-all-count')).toMatchTextContent('all 3 highlights')
  })

  it('keeps the filter through deleting one highlight', async () => {
    await open('?book=pride-and-prejudice&q=truth&color=yellow&noted=1')
    const form = page.getByTestId('my-highlights-delete').element().closest('form')
    if (!form) throw new Error('no delete form')
    expect([...new FormData(form).entries()]).toEqual([
      ['intent', 'delete'],
      ['id', HIGHLIGHTS[0]?.id],
      ['q', 'truth'],
      ['color', 'yellow'],
      ['noted', '1'],
    ])
  })

  it('submits the same filters as a plain form without JavaScript, each chip keeping the others', async () => {
    await open('?book=pride-and-prejudice&q=truth&color=yellow&noted=1')
    const sent = (button: Element) => {
      if (!(button instanceof HTMLButtonElement) || !button.form) throw new Error('not a form button')
      const { form } = button
      expect([form.method, new URL(form.action).pathname]).toEqual(['get', '/account/highlights'])
      return [...new FormData(form, button).entries()]
    }
    const main = search.element()
    if (!(main instanceof HTMLInputElement) || !main.form) throw new Error('no search form')
    expect([...new FormData(main.form).entries()]).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['color', 'yellow'],
      ['noted', '1'],
    ])
    expect(sent(chip('Green').element())).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['noted', '1'],
      ['color', 'green'],
    ])
    expect(sent(chip('All').element())).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['noted', '1'],
    ])
    expect(sent(chip('With a note').element())).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['color', 'yellow'],
    ])
  })

  it('leaves out the filters for a book with no highlights', async () => {
    server.getHighlightsPage.mockResolvedValue({ kind: 'book', book: BOOK, total: 0, highlights: [] })
    await open()
    await expect.element(page.getByTestId('my-highlights-empty')).toHaveTextContent('No highlights in this book.')
    expect(search.elements()).toHaveLength(0)
  })
})

describe('searching every book from the main page', () => {
  const PRIVATE = {
    slug: privateBookSlug('6f1c0000-0000-4000-8000-0000000000bb'),
    title: 'My notes',
    author: 'Ada',
    removed: false,
  }
  const GONE = { slug: 'gone-book', title: 'A book no longer in the library', author: '', removed: true }
  const HITS: HighlightHit[] = [
    {
      id: '6f1c0000-0000-4000-8000-0000000000c1',
      color: 'yellow',
      text: 'It is a truth universally acknowledged',
      note: 'The café opening',
      updatedAt: '2026-11-29T10:00:00.000Z',
      book: BOOK,
    },
    {
      id: '6f1c0000-0000-4000-8000-0000000000c2',
      color: 'green',
      text: 'The truth in my own notes',
      note: null,
      updatedAt: '2026-11-28T10:00:00.000Z',
      book: PRIVATE,
    },
    {
      id: '6f1c0000-0000-4000-8000-0000000000c3',
      color: 'pink',
      text: 'A truth from a removed book',
      note: null,
      updatedAt: '2026-11-27T10:00:00.000Z',
      book: GONE,
    },
  ]
  const BOOKS = [
    { ...BOOK, highlights: 1, notes: 1, updatedAt: '2026-11-29T10:00:00.000Z' },
    { ...PRIVATE, highlights: 1, notes: 0, updatedAt: '2026-11-28T10:00:00.000Z' },
  ]
  let more = false
  let readwise = false

  beforeEach(() => {
    more = false
    readwise = false
    /** Searches as the server does, so the results follow the URL. */
    server.getHighlightsPage.mockImplementation(async ({ data }) => {
      const filter = parseHighlightFilter(data)
      if (!isFiltering(filter)) return { kind: 'all', books: BOOKS, readwise }
      return { kind: 'search', filter, hits: HITS.filter((hit) => matchesHighlight(filter, hit)), more }
    })
  })

  const hits = page.getByTestId('my-highlights-hit')
  const bookLinks = page.getByTestId('my-highlights-hit-book')

  it('offers the filters above the list of books', async () => {
    await open('')
    await expect.element(search).toBeVisible()
    expect(page.getByTestId('my-highlights-book').elements()).toHaveLength(2)
    expect(hits.elements()).toHaveLength(0)
    const form = search.element()
    if (!(form instanceof HTMLInputElement) || !form.form) throw new Error('no search form')
    expect([...new FormData(form.form).keys()]).toEqual(['q'])
  })

  it('points a reader with no Readwise token to the Readwise section', async () => {
    await open('')
    await expect
      .element(page.getByRole('link', { name: 'Send your highlights to Readwise' }))
      .toHaveAttribute('href', '/account/api-keys#readwise')
  })

  it('doesn’t point a reader who already has a Readwise token to it', async () => {
    readwise = true
    await open('')
    await expect.element(page.getByTestId('my-highlights-book').first()).toBeVisible()
    expect(page.getByRole('link', { name: 'Send your highlights to Readwise' }).query()).toBeNull()
  })

  it('lists the matches from every book as the reader types, each naming its book', async () => {
    const router = await open('')
    await userEvent.type(search, 'truth')
    await expect.poll(() => router.state.location.search).toEqual({ q: 'truth' })
    await expect.poll(() => hits.elements().length).toBe(3)
    expect(page.getByTestId('my-highlights-book').elements()).toHaveLength(0)
    await expect.element(hits.first()).toMatchTextContent('It is a truth universally acknowledged')
    await expect.element(hits.first()).toMatchTextContent('The café opening')
    await expect.element(hits.first()).toMatchTextContent('Pride and Prejudice')
    await expect.element(hits.first()).toMatchTextContent('Jane Austen')
    expect(page.getByTestId('my-highlights-delete').elements()).toHaveLength(0)
    expect(page.getByTestId('my-highlights-more').elements()).toHaveLength(0)
    await expect.element(page.getByTestId('my-highlights-count')).toHaveTextContent('3 highlights match.')
  })

  it('keeps the box focused and its text as the books give way to the matches', async () => {
    const router = await open('')
    await userEvent.type(search, 't')
    await expect.poll(() => router.state.location.search).toEqual({ q: 't' })
    await expect.poll(() => hits.elements().length).toBe(3)
    await userEvent.keyboard('ruth')
    await expect.poll(() => router.state.location.search).toEqual({ q: 'truth' })
    await expect.element(search).toHaveValue('truth')
  })

  it('links each book to its own list with the same filter', async () => {
    await open('?q=truth&color=yellow&noted=1')
    await expect.poll(() => bookLinks.elements().length).toBe(1)
    const href = new URL(bookLinks.first().element().getAttribute('href') ?? '', 'http://folio.test')
    expect(href.pathname).toBe('/account/highlights')
    expect(Object.fromEntries(href.searchParams)).toEqual({
      book: BOOK.slug,
      q: 'truth',
      color: 'yellow',
      noted: 'true',
    })
  })

  it('names a removed book without a link', async () => {
    await open('?q=removed')
    await expect.poll(() => hits.elements().length).toBe(1)
    await expect.element(hits.first()).toMatchTextContent('A book no longer in the library')
    expect(bookLinks.elements()).toHaveLength(0)
  })

  it('says when there were more than it shows', async () => {
    more = true
    await open('?q=truth')
    await expect
      .element(page.getByTestId('my-highlights-more'))
      .toHaveTextContent('Showing the 100 most recently changed matches. Add a word to narrow them.')
  })

  it('says nothing matches, and Clear filters goes back to the books', async () => {
    const router = await open('?q=nothing')
    await expect.element(page.getByTestId('my-highlights-no-match')).toMatchTextContent('No highlights match.')
    await page.getByTestId('my-highlights-clear').click()
    await expect.poll(() => router.state.location.search).toEqual({})
    await expect.poll(() => page.getByTestId('my-highlights-book').elements().length).toBe(2)
    await expect.element(search).toHaveValue('')
  })
})
