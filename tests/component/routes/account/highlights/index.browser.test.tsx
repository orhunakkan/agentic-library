import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/highlights/index'
import type { HighlightsPageState } from '~/server/highlights/page'
import type { HighlightHit } from '~/server/highlights/search'
import { privateBookSlug } from '~/shared/content/book-slug'
import { isFiltering, matchesHighlight, parseHighlightFilter } from '~/shared/highlights/filter'
import type { HighlightView } from '~/shared/highlights/group'
import { countTags } from '~/shared/highlights/tags'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText, shownText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

type PageData = Exclude<HighlightsPageState, { kind: 'signed_out' } | { kind: 'not_found' }>
type PageArgs = { data: { book?: string; q?: string; color?: string; noted?: true; tag?: string } }

const server = vi.hoisted(() => ({ getHighlightsPage: vi.fn<(args: PageArgs) => Promise<PageData>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the delete POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/highlights/actions', () => ({ handleHighlightsForm: vi.fn() }))

const BOOK = { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen', removed: false }

function view(
  id: string,
  text: string,
  color: HighlightView['color'],
  note: string | null,
  position: number,
  tags: string[] = [],
) {
  const highlight: HighlightView = {
    id: `6f1c0000-0000-4000-8000-00000000000${id}`,
    color,
    style: 'fill',
    note,
    tags,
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
  view('1', 'It is a truth universally acknowledged', 'yellow', 'The café opening', 1, ['stoicism', 'quotes']),
  view('2', 'A single man in possession of a good fortune', 'green', null, 2, ['quotes']),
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
      tags: countTags(HIGHLIGHTS),
      tagsInUse: ['quotes', 'stoicism', 'elsewhere'],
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
const tagFilters = page.getByRole('group', { name: 'Filter by tag' })
/** The chip for `tag`, named "#tag" then its count. */
const tagChip = (tag: string) => tagFilters.getByRole('button', { name: new RegExp(`^#${tag} \\d`) })
const allTags = tagFilters.getByRole('button', { name: 'All tags', exact: true })
const itemTags = page.getByTestId('my-highlights-item-tag')

describe('filtering one book’s highlights', () => {
  it('has no accessibility problems listing a book’s highlights', async () => {
    await open()
    await expect.element(search).toBeVisible()
    await expect.poll(() => items.elements().length).toBe(3)
    await expectNoAxeViolations()
  })

  it('says each highlight’s colour and style before its passage, for a screen reader', async () => {
    const [first, ...others] = HIGHLIGHTS
    if (!first) throw new Error('No highlights')
    server.getHighlightsPage.mockResolvedValue({
      kind: 'book',
      book: BOOK,
      total: HIGHLIGHTS.length,
      highlights: [{ ...first, style: 'underline' }, ...others],
      tags: [],
      tagsInUse: [],
    })
    await open()
    await expect.poll(() => items.elements().length).toBe(3)
    expect(items.elements().map((item) => item.querySelector('.sr-only')?.textContent?.trim())).toEqual([
      'Yellow underline:',
      'Green highlight:',
      'Green highlight:',
    ])
  })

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

  it('narrows to a tag from its chip, with the others, and All tags clears it', async () => {
    const router = await open()
    await expect.element(tagChip('quotes')).toHaveTextContent('#quotes 2 highlights')
    await expect.element(tagChip('stoicism')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(allTags).toHaveAttribute('aria-pressed', 'true')

    await tagChip('quotes').click()
    await expect.poll(() => router.state.location.search).toEqual({ book: BOOK.slug, tag: 'quotes' })
    await expect.element(tagChip('quotes')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(count).toHaveTextContent('Showing 2 of 3')

    await chip('Yellow').click()
    await expect.poll(() => router.state.location.search).toEqual({ book: BOOK.slug, tag: 'quotes', color: 'yellow' })
    await expect.element(count).toHaveTextContent('Showing 1 of 3')

    await allTags.click()
    await expect.poll(() => router.state.location.search).toEqual({ book: BOOK.slug, color: 'yellow' })
    await expect.element(allTags).toHaveAttribute('aria-pressed', 'true')
  })

  it('submits a tag chip as a plain form that keeps the other filters, and the others keep the tag', async () => {
    await open('?book=pride-and-prejudice&q=truth&color=yellow&tag=quotes')
    const sent = (button: Element) => {
      if (!(button instanceof HTMLButtonElement) || !button.form) throw new Error('not a form button')
      expect([button.form.method, new URL(button.form.action).pathname]).toEqual(['get', '/account/highlights'])
      return [...new FormData(button.form, button).entries()]
    }
    expect(sent(tagChip('stoicism').element())).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['color', 'yellow'],
      ['tag', 'stoicism'],
    ])
    expect(sent(allTags.element())).toEqual([
      ['book', BOOK.slug],
      ['q', 'truth'],
      ['color', 'yellow'],
    ])
    expect(sent(chip('Green').element())).toContainEqual(['tag', 'quotes'])
    expect(sent(chip('With a note').element())).toContainEqual(['tag', 'quotes'])
    const main = search.element()
    if (!(main instanceof HTMLInputElement) || !main.form) throw new Error('no search form')
    expect([...new FormData(main.form).entries()]).toContainEqual(['tag', 'quotes'])
  })

  it('filters by a tag the address bar reads as a value, such as ?tag=true from a plain form', async () => {
    const tagged = [view('7', 'A true story', 'yellow', null, 1, ['true']), view('8', 'Not this one', 'green', null, 2)]
    server.getHighlightsPage.mockImplementation(async ({ data }) => ({
      kind: 'book',
      book: BOOK,
      total: tagged.length,
      highlights: tagged.filter((highlight) => matchesHighlight(parseHighlightFilter(data), highlight)),
      tags: countTags(tagged),
      tagsInUse: ['true'],
    }))
    const router = await open('?book=pride-and-prejudice&tag=true')
    expect(router.state.location.search).toMatchObject({ tag: 'true' })
    await expect.element(tagChip('true')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(count).toHaveTextContent('Showing 1 of 2')
    expect(server.getHighlightsPage.mock.calls.at(-1)?.[0].data.tag).toBe('true')
  })

  it('shows no tag chips when no highlight has a tag', async () => {
    server.getHighlightsPage.mockResolvedValue({
      kind: 'book',
      book: BOOK,
      total: 1,
      highlights: [view('9', 'Untagged', 'yellow', null, 1)],
      tags: [],
      tagsInUse: [],
    })
    await open()
    await expect.element(search).toBeVisible()
    expect(tagFilters.query()).toBeNull()
    expect(itemTags.elements()).toHaveLength(0)
  })

  it('shows a highlight’s tags under it, each linking to that tag in every book', async () => {
    await open()
    const first = items.first()
    const tags = first.getByTestId('my-highlights-item-tag')
    expect(tags.elements().map((tag) => tag.textContent)).toEqual(['#stoicism', '#quotes'])
    const href = new URL(tags.first().element().getAttribute('href') ?? '', 'http://folio.test')
    expect([href.pathname, Object.fromEntries(href.searchParams)]).toEqual(['/account/highlights', { tag: 'stoicism' }])
    expect(items.nth(2).getByTestId('my-highlights-item-tag').elements()).toHaveLength(0)
  })

  it('edits a highlight’s tags in a plain POST form that keeps the filter, offering the tags in use', async () => {
    await open('?book=pride-and-prejudice&q=truth&tag=quotes')
    const first = items.first()
    await first.getByTestId('my-highlights-tags-open').click()
    const input = first.getByTestId('my-highlights-tags-input')
    await expect.element(input).toBeVisible()
    await expect.element(input).toHaveValue('stoicism quotes')
    await expect.element(input).toHaveAccessibleName('Tags')
    const field = input.element()
    if (!(field instanceof HTMLInputElement) || !field.form) throw new Error('no tags form')
    expect([...(field.list?.options ?? [])].map((option) => option.value)).toEqual(['quotes', 'stoicism', 'elsewhere'])
    await userEvent.clear(input)
    await userEvent.type(input, 'stoicism, later')
    const { form } = field
    expect([form.method, new URL(form.action).pathname]).toEqual(['post', '/account/highlights'])
    const save = first.getByTestId('my-highlights-tags-save').element()
    expect(save instanceof HTMLButtonElement && save.form).toBe(form)
    expect([...new FormData(form).entries()]).toEqual([
      ['intent', 'tags'],
      ['id', HIGHLIGHTS[0]?.id],
      ['q', 'truth'],
      ['tag', 'quotes'],
      ['tags', 'stoicism, later'],
    ])
  })

  it('says the tags were saved, or why they weren’t', async () => {
    await open('?book=pride-and-prejudice&status=tagged')
    await expect.element(page.getByTestId('my-highlights-tagged')).toHaveTextContent('Tags saved.')
    await open('?book=pride-and-prejudice&error=tags')
    await expect
      .element(page.getByTestId('my-highlights-error'))
      .toHaveTextContent('Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.')
  })

  it('exports the book’s highlights from a GET form with a format and citation', async () => {
    await open()
    const form = page.getByRole('form', { name: 'Export this book’s highlights' })
    await expect.element(form).toHaveAttribute('data-testid', 'my-highlights-export-book')
    await expect.element(form).toHaveAttribute('method', 'get')
    await expect.element(form).toHaveAttribute('action', '/account/highlights/export/pride-and-prejudice')
    await expect.element(form.getByLabelText('Format')).toBeVisible()
    await expect.element(form.getByLabelText('Citation')).toBeVisible()
    expect(page.getByRole('link', { name: 'Export as Markdown' }).query()).toBeNull()
  })

  it('offers no export for a removed book', async () => {
    server.getHighlightsPage.mockResolvedValue({
      kind: 'book',
      book: { ...BOOK, removed: true },
      total: HIGHLIGHTS.length,
      highlights: HIGHLIGHTS,
      tags: [],
      tagsInUse: [],
    })
    await open()
    await expect.element(items.first()).toBeVisible()
    expect(page.getByTestId('my-highlights-export-book').query()).toBeNull()
  })

  it('leaves out the filters for a book with no highlights', async () => {
    server.getHighlightsPage.mockResolvedValue({
      kind: 'book',
      book: BOOK,
      total: 0,
      highlights: [],
      tags: [],
      tagsInUse: [],
    })
    await open()
    await expect.element(page.getByTestId('my-highlights-empty')).toHaveTextContent('No highlights in this book.')
    expect(search.elements()).toHaveLength(0)
  })
})

/** Gives the browser a share sheet that takes files, as a phone has, for the length of the test. */
function shareSheet() {
  const share = vi.fn(async (_data: ShareData) => {})
  Object.defineProperties(navigator, {
    canShare: { value: () => true, configurable: true },
    share: { value: share, configurable: true },
  })
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'canShare')
    Reflect.deleteProperty(navigator, 'share')
  })
  return share
}

/** Answers the image's address with a PNG, and anything else as offline. */
function serveCard() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (!String(input).startsWith('/account/highlights/image/')) throw new TypeError('offline')
    return new Response(new Uint8Array([137, 80, 78, 71]), {
      headers: {
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="pride-and-prejudice-quote.png"',
      },
    })
  })
}

const shareLinkOf = (id: string) =>
  document.querySelector<HTMLAnchorElement>(`[data-testid="my-highlights-share-image"][data-key="${id}"]`)

describe('sharing a highlight as an image from a book’s list', () => {
  it('offers each highlight’s image as a link that downloads it, so it works without JavaScript', async () => {
    await open()
    await expect.poll(() => page.getByTestId('my-highlights-share-image').elements().length).toBe(3)
    for (const highlight of HIGHLIGHTS) {
      const link = shareLinkOf(highlight.id)
      expect(link?.getAttribute('href')).toBe(`/account/highlights/image/${highlight.id}?download=1`)
      expect(link?.hasAttribute('download')).toBe(true)
      expect(link?.textContent).toBe('Share as image of this highlight')
    }
  })

  it('shares the image with JavaScript instead, titled for the book, and stays on the page', async () => {
    const router = await open()
    const fetched = serveCard()
    const share = shareSheet()
    const [first] = HIGHLIGHTS
    await expect.poll(() => shareLinkOf(first?.id ?? '')).not.toBeNull()
    const before = router.state.location.href
    shareLinkOf(first?.id ?? '')?.click()
    await vi.waitFor(() => expect(share).toHaveBeenCalledOnce())
    expect(fetched).toHaveBeenCalledWith(`/account/highlights/image/${first?.id}`)
    expect(share.mock.calls[0]?.[0].title).toBe('Pride and Prejudice')
    expect(router.state.location.href).toBe(before)
  })
  it('leaves a click with a modifier key to the browser, which downloads or opens the image itself', async () => {
    await open()
    const share = shareSheet()
    const [first] = HIGHLIGHTS
    await expect.poll(() => shareLinkOf(first?.id ?? '')).not.toBeNull()
    let leftToBrowser = false
    /** Runs after the page's own handler, records whether it left the click alone, then stops the download. */
    const after = (event: MouseEvent) => {
      leftToBrowser = !event.defaultPrevented
      event.preventDefault()
    }
    window.addEventListener('click', after)
    onTestFinished(() => window.removeEventListener('click', after))
    shareLinkOf(first?.id ?? '')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
    )
    expect(leftToBrowser).toBe(true)
    expect(share).not.toHaveBeenCalled()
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
      style: 'fill',
      text: 'It is a truth universally acknowledged',
      note: 'The café opening',
      tags: ['stoicism'],
      updatedAt: '2026-11-29T10:00:00.000Z',
      book: BOOK,
    },
    {
      id: '6f1c0000-0000-4000-8000-0000000000c2',
      color: 'green',
      style: 'fill',
      text: 'The truth in my own notes',
      note: null,
      tags: [],
      updatedAt: '2026-11-28T10:00:00.000Z',
      book: PRIVATE,
    },
    {
      id: '6f1c0000-0000-4000-8000-0000000000c3',
      color: 'pink',
      style: 'fill',
      text: 'A truth from a removed book',
      note: null,
      tags: ['stoicism', 'later'],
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
      const tags = countTags(HITS)
      if (!isFiltering(filter)) return { kind: 'all', books: BOOKS, readwise, tags }
      return { kind: 'search', filter, hits: HITS.filter((hit) => matchesHighlight(filter, hit)), more, tags }
    })
  })

  const hits = page.getByTestId('my-highlights-hit')
  const bookLinks = page.getByTestId('my-highlights-hit-book')

  it('has no accessibility problems listing the books', async () => {
    await open('')
    await expect.poll(() => page.getByTestId('my-highlights-book').elements().length).toBe(2)
    await expectNoAxeViolations()
  })

  it('has no accessibility problems listing the matches from every book', async () => {
    await open('?q=truth')
    await expect.poll(() => hits.elements().length).toBe(3)
    await expectNoAxeViolations()
  })

  it('says each match’s colour and style before its passage, for a screen reader', async () => {
    const [first, ...others] = HITS
    if (!first) throw new Error('No matches')
    server.getHighlightsPage.mockResolvedValue({
      kind: 'search',
      filter: { q: 'truth' },
      hits: [{ ...first, style: 'strikethrough' }, ...others],
      more: false,
      tags: [],
    })
    await open('?q=truth')
    await expect.poll(() => hits.elements().length).toBe(3)
    expect(hits.elements().map((hit) => hit.querySelector('.sr-only')?.textContent?.trim())).toEqual([
      'Yellow strikethrough:',
      'Green highlight:',
      'Pink highlight:',
    ])
  })

  it('offers the tags in use as chips on the list of books, and a chip lists that tag’s highlights in every book', async () => {
    const router = await open('')
    await expect.element(tagChip('stoicism')).toHaveTextContent('#stoicism 2 highlights')
    await tagChip('stoicism').click()
    await expect.poll(() => router.state.location.search).toEqual({ tag: 'stoicism' })
    await expect.poll(() => hits.elements().length).toBe(2)
    await expect.element(tagChip('stoicism')).toHaveAttribute('aria-pressed', 'true')
    expect(
      hits
        .first()
        .getByTestId('my-highlights-item-tag')
        .elements()
        .map((tag) => tag.textContent),
    ).toEqual(['#stoicism'])
    expect(page.getByTestId('my-highlights-tags-open').elements()).toHaveLength(0)
  })

  it('finds a tag’s word typed in the box', async () => {
    const router = await open('')
    await userEvent.type(search, 'later')
    await expect.poll(() => router.state.location.search).toEqual({ q: 'later' })
    await expect.poll(() => hits.elements().length).toBe(1)
    await expect.element(hits.first()).toMatchTextContent('A truth from a removed book')
  })

  it('offers the filters above the list of books', async () => {
    await open('')
    await expect.element(search).toBeVisible()
    expect(page.getByTestId('my-highlights-book').elements()).toHaveLength(2)
    expect(hits.elements()).toHaveLength(0)
    const form = search.element()
    if (!(form instanceof HTMLInputElement) || !form.form) throw new Error('no search form')
    expect([...new FormData(form.form).keys()]).toEqual(['q'])
  })

  it('exports every book’s highlights from a GET form with a format and citation', async () => {
    await open('')
    const form = page.getByRole('form', { name: 'Export all highlights' })
    await expect.element(form).toHaveAttribute('data-testid', 'my-highlights-export-all')
    await expect.element(form).toHaveAttribute('method', 'get')
    await expect.element(form).toHaveAttribute('action', '/account/highlights/export')
    await expect.element(form.getByTestId('highlights-export-format')).toHaveAttribute('name', 'format')
    await expect.element(form.getByTestId('highlights-export-cite')).toHaveAttribute('name', 'cite')
    expect(page.getByRole('link', { name: 'Export all as Markdown' }).query()).toBeNull()
  })

  it('links to the daily review beside the exports', async () => {
    await open('')
    await expect.element(page.getByTestId('my-highlights-daily-review')).toHaveAttribute('href', '/account/review')
    await expect.element(page.getByTestId('organise-link')).toHaveAttribute('href', '/account/organise')
    await expect.element(page.getByRole('link', { name: 'Daily review' })).toBeVisible()
  })

  it('offers no export to a reader with no highlights', async () => {
    server.getHighlightsPage.mockResolvedValue({ kind: 'all', books: [], readwise: true, tags: [] })
    await open('')
    await expect.element(page.getByTestId('highlights-title')).toBeVisible()
    expect(page.getByTestId('my-highlights-export-all').query()).toBeNull()
    expect(page.getByTestId('my-highlights-daily-review').query()).toBeNull()
    expect(page.getByTestId('organise-link').query()).toBeNull()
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

  it('offers each match’s image as a link that downloads it, and shares it titled for its own book', async () => {
    await open('?q=truth')
    await expect.poll(() => hits.elements().length).toBe(3)
    for (const hit of HITS) {
      expect(shareLinkOf(hit.id)?.getAttribute('href')).toBe(`/account/highlights/image/${hit.id}?download=1`)
      expect(shareLinkOf(hit.id)?.hasAttribute('download')).toBe(true)
    }
    serveCard()
    const share = shareSheet()
    shareLinkOf(HITS[1]?.id ?? '')?.click()
    await vi.waitFor(() => expect(share).toHaveBeenCalledOnce())
    expect(share.mock.calls[0]?.[0].title).toBe('My notes')
  })
})

/** A book and its highlights with accented text, so no data reads as English: two chapters and a lost passage. */
const ÉMMÁ = { slug: 'emma', title: 'Éḿḿá', author: 'Јáñé Áúśţéñ', removed: false }

function placed(id: string, chapterIndex: number, page: number, extra: Partial<HighlightView> = {}): HighlightView {
  const base = view(id, 'Ŵíţĥ á çóḿƒóŕţáƀļé ĥóḿé', 'blue', null, chapterIndex * 10 + page)
  return {
    ...base,
    place: base.place && {
      ...base.place,
      chapterIndex,
      chapterTitle: `Ćĥáƥţéŕ ${chapterIndex + 1}`,
      page,
      label: `Ch. ${chapterIndex + 1} · p. ${page}`,
    },
    ...extra,
  }
}

const ÉMMÁ_HIGHLIGHTS = [
  placed('1', 0, 1, { color: 'yellow', note: 'Á ńóţé', tags: ['ţáĝ'] }),
  placed('2', 0, 2, { color: 'green' }),
  placed('3', 1, 1, { color: 'pink', tags: ['ţáĝ', 'óţĥéŕ'] }),
  placed('4', 1, 2, { status: 'missing', place: null }),
]

const bookPage = (highlights: HighlightView[], book = ÉMMÁ, total = ÉMMÁ_HIGHLIGHTS.length): PageData => ({
  kind: 'book',
  book,
  total,
  highlights,
  tags: countTags(ÉMMÁ_HIGHLIGHTS),
  tagsInUse: ['ţáĝ', 'óţĥéŕ'],
})

const ÉMMÁ_HIT = {
  id: '6f1c0000-0000-4000-8000-0000000000d1',
  color: 'yellow' as const,
  style: 'fill' as const,
  text: 'Ŵíţĥ á çóḿƒóŕţáƀļé ĥóḿé',
  note: 'Á ńóţé',
  tags: ['ţáĝ'],
  updatedAt: '2026-11-29T10:00:00.000Z',
  book: ÉMMÁ,
}

/** The page's states: a query, and what getHighlightsPage sends. */
const TEXT_STATES: [state: string, query: string, data: PageData][] = [
  ['no highlights yet', '', { kind: 'all', books: [], readwise: false, tags: [] }],
  [
    'books with highlights',
    '',
    {
      kind: 'all',
      books: [
        { ...ÉMMÁ, highlights: 4, notes: 1, updatedAt: '2026-11-29T10:00:00.000Z' },
        {
          ...ÉMMÁ,
          slug: 'gone',
          title: 'Ĝóñé',
          author: '',
          removed: true,
          highlights: 1,
          notes: 0,
          updatedAt: '2026-11-28T10:00:00.000Z',
        },
      ],
      readwise: true,
      tags: countTags(ÉMMÁ_HIGHLIGHTS),
    },
  ],
  [
    'matches in every book',
    '?q=%C3%A1',
    {
      kind: 'search',
      filter: { q: 'á' },
      hits: [
        ÉMMÁ_HIT,
        {
          ...ÉMMÁ_HIT,
          id: '6f1c0000-0000-4000-8000-0000000000d2',
          note: null,
          tags: [],
          book: { ...ÉMMÁ, author: '' },
        },
      ],
      more: false,
      tags: [],
    },
  ],
  [
    'one match in every book',
    '?q=%C3%A1',
    { kind: 'search', filter: { q: 'á' }, hits: [ÉMMÁ_HIT], more: false, tags: [] },
  ],
  ['too many matches', '?q=%C3%A1', { kind: 'search', filter: { q: 'á' }, hits: [ÉMMÁ_HIT], more: true, tags: [] }],
  ['no match in every book', '?q=%C3%A1', { kind: 'search', filter: { q: 'á' }, hits: [], more: false, tags: [] }],
  ['a book’s highlights', '?book=emma', bookPage(ÉMMÁ_HIGHLIGHTS)],
  ['a book’s highlights, filtered', '?book=emma&color=green', bookPage(ÉMMÁ_HIGHLIGHTS.slice(1, 2))],
  ['one highlight in a book', '?book=emma', bookPage(ÉMMÁ_HIGHLIGHTS.slice(0, 1), ÉMMÁ, 1)],
  ['no match in a book', '?book=emma&color=pink&noted=1', bookPage([])],
  ['a book with no highlights', '?book=emma', bookPage([], ÉMMÁ, 0)],
  ['a removed book', '?book=emma', bookPage(ÉMMÁ_HIGHLIGHTS, { ...ÉMMÁ, removed: true })],
]

const NOTICE_QUERIES = [
  ...['deleted', 'deleted-book', 'tagged'].map((status) => `?book=emma&status=${status}`),
  ...['missing', 'invalid', 'unavailable', 'tags'].map((error) => `?book=emma&error=${error}`),
]

describe('the highlights page’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, query, data) => {
    server.getHighlightsPage.mockResolvedValue(data)
    const router = await open(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (const summary of document.querySelectorAll('summary')) summary.click()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(NOTICE_QUERIES)('says each notice in English as before: %s', async (query) => {
    server.getHighlightsPage.mockResolvedValue(bookPage(ÉMMÁ_HIGHLIGHTS))
    await open(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    const notices = [...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')]
    expect(notices.flatMap((notice) => shownText(notice))).toMatchSnapshot()
  })
})

/** Names that stay as they are in every language: the export formats and citation styles. */
const FORMATS = ['Folio', 'Markdown', 'CSV', 'JSON', 'APA', 'MLA', 'Chicago']

const openPseudo = (query: string) =>
  mountRoute(
    Route,
    '/account/highlights/',
    { sourceUrl: null },
    { url: `/account/highlights${query}`, context: { viewer: { username: 'ádá' }, locale: 'en-XA' } },
  )

describe('the highlights page in the pseudo-locale', () => {
  it.each(TEXT_STATES)('leaves no English: %s', async (_state, query, data) => {
    server.getHighlightsPage.mockResolvedValue(data)
    const router = await openPseudo(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (const summary of document.querySelectorAll('summary')) summary.click()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], FORMATS)).toEqual([])
  })

  it.each(NOTICE_QUERIES)('leaves no English in a notice: %s', async (query) => {
    server.getHighlightsPage.mockResolvedValue(bookPage(ÉMMÁ_HIGHLIGHTS))
    await openPseudo(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    const notices = [...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')]
    expect(untranslatedWords(notices.flatMap((notice) => visibleText(notice)))).toEqual([])
  })
})
