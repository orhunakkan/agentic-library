import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { dayLabel } from '~/client/features/book-journal/day-label'
import { Route } from '~/routes/account/journal/index'
import type { JournalEntryView, JournalPageState } from '~/shared/book-journal/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountRoute } from '../../../../support/client/router'
import { accented, intlWords, timesAsIso } from '../../../../support/client/text-states'

type PageData = Extract<JournalPageState, { kind: 'all' } | { kind: 'book' }>

const server = vi.hoisted(() => ({ getJournalPage: vi.fn<(args: { data: { book?: string } }) => Promise<PageData>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the forms' POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/book-journal/actions', () => ({ handleJournalForm: vi.fn() }))

const BOOK = {
  slug: 'the-prophet',
  title: 'The Prophet',
  author: 'Kahlil Gibran',
  removed: false,
  href: '/library/poetry-of-the-spirit/the-prophet',
}

function entry(id: string, day: string, text: string, ask?: string): JournalEntryView {
  return {
    id: `6f1c0000-0000-4000-8000-00000000000${id}`,
    book: 'the-prophet',
    day,
    text,
    source: ask ? 'ask' : 'mine',
    question: ask ?? null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

const ENTRIES = [
  entry('3', '2026-12-03', 'The narrator\ncan’t be trusted.'),
  entry('2', '2026-12-01', 'Love is its own reward.', 'What does he say about love?'),
  entry('1', '2026-12-01', 'Started today.'),
]

const BOOK_PAGE: PageData = {
  kind: 'book',
  book: BOOK,
  note: { text: 'A slow book.\nBest a few pages a day.', updatedAt: '2026-12-03T10:00:00.000Z' },
  entries: ENTRIES,
  today: '2026-12-07',
  latest: '2026-12-08',
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
  server.getJournalPage.mockReset()
  server.getJournalPage.mockResolvedValue(BOOK_PAGE)
})

const open = (query = '?book=the-prophet', locale?: 'en-XA') =>
  mountRoute(
    Route,
    '/account/journal/',
    { sourceUrl: null },
    { url: `/account/journal${query}`, context: { viewer: { username: 'ada' }, ...(locale && { locale }) } },
  )

describe('the Journal page', () => {
  it('lists each book with its entries, its note and when it changed', async () => {
    server.getJournalPage.mockResolvedValue({
      kind: 'all',
      zone: 'UTC',
      books: [
        { ...BOOK, entries: 3, hasNote: true, updatedAt: '2026-12-03T10:00:00.000Z' },
        {
          slug: 'gone-from-the-library',
          title: 'A book no longer in the library',
          author: '',
          removed: true,
          entries: 1,
          hasNote: false,
          updatedAt: '2026-11-01T10:00:00.000Z',
        },
      ],
    })
    await open('')
    await expect.element(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible()
    await expect
      .element(page.getByText('Your notes on each book and a dated journal as you read. Private to your account.'))
      .toBeVisible()
    const books = page.getByTestId('journal-book')
    expect(books.elements().map((b) => b.getAttribute('data-key'))).toEqual(['the-prophet', 'gone-from-the-library'])
    const first = books.nth(0)
    await expect
      .element(first.getByRole('link', { name: 'The Prophet' }))
      .toHaveAttribute('href', '/account/journal?book=the-prophet')
    await expect.poll(() => first.query()?.textContent).toMatch(/3 entries · Book note · changed 3 Dec 2026, 10:00/)
    await expect.poll(() => books.nth(1).query()?.textContent).toMatch(/1 entry · changed 1 Nov 2026/)
    expect(server.getJournalPage).toHaveBeenCalledWith({ data: { book: undefined } })
    await expectNoAxeViolations()
  })

  it('says so when there is no journal yet', async () => {
    server.getJournalPage.mockResolvedValue({ kind: 'all', zone: 'UTC', books: [] })
    await open('')
    await expect
      .element(page.getByTestId('journal-empty'))
      .toHaveTextContent('No journal yet. Open a book’s page to write about it.')
  })

  it('shows one book’s note and entries, newest day first, grouped by day', async () => {
    await open()
    expect(server.getJournalPage).toHaveBeenCalledWith({ data: { book: 'the-prophet' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'The Prophet' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Back to the book' })).toHaveAttribute('href', BOOK.href)
    const note = page.getByTestId('journal-note-input')
    await expect.element(note).toHaveValue('A slow book.\nBest a few pages a day.')
    await expect.element(page.getByTestId('journal-note-count')).toHaveTextContent('36 / 20,000 characters')
    await expect.element(page.getByTestId('journal-entry-day')).toHaveValue('2026-12-07')
    await expect.element(page.getByTestId('journal-entry-day')).toHaveAttribute('max', '2026-12-08')
    const days = page.getByRole('heading', { level: 3 })
    expect(days.elements().map((d) => d.textContent)).toEqual(['Thursday, 3 December 2026', 'Tuesday, 1 December 2026'])
    const entries = page.getByTestId('journal-entry')
    expect(entries.elements().map((e) => e.getAttribute('data-key'))).toEqual(ENTRIES.map((e) => e.id))
    expect(entries.nth(0).getByTestId('journal-entry-text').element().textContent).toBe(
      'The narrator\ncan’t be trusted.',
    )
    await expectNoAxeViolations()
  })

  it('marks an answer saved from Ask with its question', async () => {
    await open()
    const fromAsk = page.getByTestId('journal-entry').nth(1)
    await expect.poll(() => fromAsk.query()?.textContent).toMatch(/From Ask/)
    await expect
      .element(fromAsk.getByTestId('journal-entry-question'))
      .toHaveTextContent('Asked: What does he say about love?')
    await expect.element(page.getByTestId('journal-entry').nth(2).getByText('From Ask')).not.toBeInTheDocument()
  })

  it('posts each form to the page with its intent, and keeps delete inside Edit', async () => {
    await open()
    const noteForm = page.getByTestId('journal-note-save').element().closest('form')
    expect([noteForm?.getAttribute('method'), noteForm?.getAttribute('action')]).toEqual(['post', '/account/journal'])
    expect(Object.fromEntries(new FormData(noteForm as HTMLFormElement))).toMatchObject({
      intent: 'save-note',
      book: 'the-prophet',
    })
    const addForm = page.getByTestId('journal-entry-add').element().closest('form') as HTMLFormElement
    expect(Object.fromEntries(new FormData(addForm))).toEqual({
      intent: 'add-entry',
      book: 'the-prophet',
      day: '2026-12-07',
      text: '',
    })
    const first = page.getByTestId('journal-entry').nth(0)
    const remove = first.getByTestId('journal-entry-delete')
    await expect.element(remove).not.toBeVisible()
    await expect
      .element(first.getByTestId('journal-entry-edit'))
      .toHaveTextContent('Edit the entry of Thursday, 3 December 2026')
    await userEvent.click(first.getByTestId('journal-entry-edit'))
    await expect.element(remove).toBeVisible()
    await expect.element(remove).toHaveAccessibleName('Delete the entry of Thursday, 3 December 2026')
    await expect
      .element(first.getByRole('button', { name: 'Save the entry of Thursday, 3 December 2026' }))
      .toBeVisible()
    const editForm = first.getByTestId('journal-entry-save').element().closest('form') as HTMLFormElement
    expect(Object.fromEntries(new FormData(editForm))).toEqual({
      intent: 'edit-entry',
      book: 'the-prophet',
      id: ENTRIES[0]?.id,
      day: '2026-12-03',
      text: 'The narrator\ncan’t be trusted.',
    })
    const deleteForm = remove.element().closest('form') as HTMLFormElement
    expect(Object.fromEntries(new FormData(deleteForm))).toEqual({
      intent: 'delete-entry',
      book: 'the-prophet',
      id: ENTRIES[0]?.id,
    })
  })

  it('counts the note’s characters as the reader types', async () => {
    await open()
    const note = page.getByTestId('journal-note-input')
    /** `fill`, not `type`: Playwright types an emoji as two lone surrogate halves. */
    await userEvent.fill(note, 'Wise 😀')
    await expect.element(page.getByTestId('journal-note-count')).toHaveTextContent('6 / 20,000 characters')
  })

  it('shows an empty book with no entries yet, and a removed book without its link or new-entry form', async () => {
    server.getJournalPage.mockResolvedValue({ ...BOOK_PAGE, note: null, entries: [] })
    await open()
    await expect.element(page.getByTestId('journal-note-input')).toHaveValue('')
    await expect.element(page.getByTestId('journal-entries-empty')).toHaveTextContent('No entries yet.')
  })

  it('leaves out the link and the forms that start something on a removed book', async () => {
    server.getJournalPage.mockResolvedValue({
      ...BOOK_PAGE,
      book: { ...BOOK, title: 'A book no longer in the library', author: '', removed: true, href: null },
      note: null,
    })
    await open()
    await expect.element(page.getByRole('link', { name: 'Back to the book' })).not.toBeInTheDocument()
    await expect.element(page.getByTestId('journal-entry-add')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('journal-note-save')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('journal-removed')).toBeVisible()
    await expect.element(page.getByTestId('journal-entry').nth(0)).toBeVisible()
  })

  it.each([
    ['?book=the-prophet&status=note-saved', 'journal-saved', /Book note saved\./],
    ['?book=the-prophet&status=added', 'journal-saved', /Entry added\./],
    ['?book=the-prophet&status=saved', 'journal-saved', /Entry saved\./],
    ['?book=the-prophet&status=deleted', 'journal-saved', /Entry deleted\./],
    ['?book=the-prophet&error=missing', 'journal-error', /That book or entry wasn’t found/],
    ['?book=the-prophet&error=invalid', 'journal-error', /That wasn’t saved/],
    ['?book=the-prophet&error=quota', 'journal-error', /can’t hold more entries/],
    ['?book=the-prophet&error=unavailable', 'journal-error', /Something went wrong/],
  ] as const)('shows a notice for %s', async (query, testId, text) => {
    await open(query)
    await expect.poll(() => page.getByTestId(testId).query()?.textContent).toMatch(text)
  })
})

describe('the Journal page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  const book = (data: Data) => ({ ...BOOK, title: data(BOOK.title), author: data(BOOK.author) })
  const entries = (data: Data) =>
    ENTRIES.map((e) => ({ ...e, text: data(e.text), question: e.question && data(e.question) }))
  const bookPage = (data: Data): PageData => ({
    ...BOOK_PAGE,
    book: book(data),
    note: { text: data('A slow book.'), updatedAt: '2026-12-03T10:00:00.000Z' },
    entries: entries(data),
  })

  const STATES: [
    string,
    { query: string; page: (data: Data) => PageData; act?: () => Promise<void>; ready: string },
  ][] = [
    [
      'every book',
      {
        query: '?status=deleted',
        page: (data) => ({
          kind: 'all',
          zone: 'UTC',
          books: [
            { ...book(data), entries: 3, hasNote: true, updatedAt: '2026-12-03T10:00:00.000Z' },
            {
              slug: 'gone-from-the-library',
              title: data('A book no longer in the library'),
              author: '',
              removed: true,
              entries: 1,
              hasNote: false,
              updatedAt: '2026-11-01T10:00:00.000Z',
            },
          ],
        }),
        ready: 'journal-book',
      },
    ],
    [
      'no journal yet',
      { query: '?error=unavailable', page: () => ({ kind: 'all', zone: 'UTC', books: [] }), ready: 'journal-empty' },
    ],
    [
      'a book’s journal, with an entry being edited',
      {
        query: '?book=the-prophet&status=added',
        page: bookPage,
        act: () => userEvent.click(page.getByTestId('journal-entry-edit').first()),
        ready: 'journal-entry-save',
      },
    ],
    [
      'a book’s empty journal',
      {
        query: '?book=the-prophet&error=quota',
        page: (data) => ({ ...bookPage(data), note: null, entries: [] }),
        ready: 'journal-entries-empty',
      },
    ],
    [
      'a removed book’s journal',
      {
        query: '?book=the-prophet&error=invalid',
        page: (data) => ({
          ...bookPage(data),
          book: { ...book(data), author: '', removed: true, href: null },
          note: null,
        }),
        ready: 'journal-removed',
      },
    ],
  ]

  async function openState(
    { query, page: built, act, ready }: (typeof STATES)[number][1],
    data: Data,
    locale?: 'en-XA',
  ) {
    server.getJournalPage.mockResolvedValue(built(data))
    const router = await open(query, locale)
    await act?.()
    await expect.element(page.getByTestId(ready).first()).toBeVisible()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect({ title: pageTitle(router), text: visibleText(document.body) }).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    timesAsIso()
    /** The site's name, and the days' names, which `Intl` writes and no catalogue accents. */
    const allowed = ['Folio', ...intlWords(...ENTRIES.map((e) => dayLabel(e.day, 'en-XA')))]
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], allowed)).toEqual([])
  })
})
