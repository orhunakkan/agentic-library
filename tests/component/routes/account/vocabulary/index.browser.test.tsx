import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { saveProblemMessage } from '~/client/features/flashcards/flashcard-problems'
import type { FlashcardProblem } from '~/client/features/flashcards/flashcards-client'
import { Route } from '~/routes/account/vocabulary/index'
import type { BookVocabularyState, VocabularyBooksState } from '~/server/vocabulary/page'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

const english = testI18n('en')
const saveProblemText = (problem: FlashcardProblem) => english._(saveProblemMessage(problem, 'en'))

type Books = Extract<VocabularyBooksState, { kind: 'all' }>
type Book = Extract<BookVocabularyState, { kind: 'book' }>

const server = vi.hoisted(() => ({
  getVocabularyBooks: vi.fn<() => Promise<Books>>(),
  getBookVocabulary: vi.fn<(args: { data: { book: string } }) => Promise<Book>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's form; that handler is server code, which never runs in the browser. */
vi.mock('~/server/vocabulary/actions', () => ({ handleVocabularyForm: vi.fn() }))

const WALDEN: Book = {
  kind: 'book',
  book: { slug: 'walden', title: 'Walden', href: '/library/walden/walden', language: 'en' },
  words: [
    {
      id: '6f1c0000-0000-4000-8000-000000000001',
      term: 'sauntering',
      lemma: null,
      language: 'en',
      sentence: null,
      definition: 'Verb: Strolling.',
      source: null,
      cardId: null,
      lookups: 1,
      createdAt: '2026-11-01T10:00:00Z',
    },
  ],
}

beforeEach(() => {
  server.getVocabularyBooks.mockResolvedValue({
    kind: 'all',
    saveWords: false,
    books: [{ slug: 'walden', title: 'Walden', removed: false, words: 1, activeAt: '2026-11-20T10:00:00Z' }],
  })
  server.getBookVocabulary.mockResolvedValue(WALDEN)
})

const open = (query = '') =>
  mountRoute(
    Route,
    '/account/vocabulary/',
    { sourceUrl: null },
    { url: `/account/vocabulary${query}`, context: { viewer: { username: 'ada' } } },
  )

describe('/account/vocabulary', () => {
  it('lists the books with words, with the saving switch as the reader set it, and the notice it came back with', async () => {
    await open('?status=saving-off')
    await expect.element(page.getByRole('heading', { level: 1, name: 'Words' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Walden' })).toBeVisible()
    await expect
      .element(page.getByRole('switch', { name: 'Save words I look up' }))
      .toHaveAttribute('aria-checked', 'false')
    await expect.element(page.getByRole('status')).toHaveTextContent('Words you look up are no longer saved.')
    expect(server.getBookVocabulary).not.toHaveBeenCalled()
  })

  it('shows one book’s words, and what making every card came to', async () => {
    await open('?book=walden&status=cards-made&made=2')
    await expect.element(page.getByRole('heading', { level: 2, name: 'Words (1)' })).toBeVisible()
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Made 2 flashcards. Review them on the Flashcards page.')
    expect(server.getBookVocabulary).toHaveBeenCalledWith({ data: { book: 'walden' } })
  })

  it('says which flashcard cap stopped the cards', async () => {
    await open('?book=walden&error=quota&scope=user&made=0')
    await expect.element(page.getByRole('alert')).toHaveTextContent(saveProblemText('quota-user'))
  })

  it('ignores a count or a scope it doesn’t know', async () => {
    await open('?book=walden&error=quota&scope=shelf&made=lots')
    await expect.element(page.getByRole('alert')).toHaveTextContent(saveProblemText('quota-book'))
  })

  it('has no accessibility problems listing the books', async () => {
    await open()
    await expect.element(page.getByRole('link', { name: 'Walden' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems showing a book’s words', async () => {
    await open('?book=walden')
    await expect.element(page.getByRole('heading', { level: 2, name: 'Words (1)' })).toBeVisible()
    await expectNoAxeViolations()
  })
})

/** Words with accented text, so no data reads as English. */
const word = (n: number, extra: Partial<Book['words'][number]> = {}): Book['words'][number] => ({
  id: `6f1c0000-0000-4000-8000-00000000001${n}`,
  term: `śáúñţéŕíñĝ${n}`,
  lemma: null,
  language: 'en',
  sentence: null,
  definition: 'Ṽéŕƀ: śţŕóļļíñĝ.',
  source: null,
  cardId: null,
  lookups: 1,
  createdAt: '2026-11-01T10:00:00Z',
  ...extra,
})

const ŴÁĻĐÉŃ: Book = {
  kind: 'book',
  book: { slug: 'walden', title: 'Ŵáļđéñ', href: '/library/walden/walden', language: 'en' },
  words: [
    word(1, {
      lemma: 'śáúñţéŕ',
      sentence: 'Í ŵéñţ śáúñţéŕíñĝ.',
      source: { pageHref: '/read/walden/1/2', label: 'Ch. 1 · p. 2' },
    }),
    word(2, { cardId: '6f1c0000-0000-4000-8000-000000000099', lookups: 3 }),
    word(3, { source: { pageHref: '/read/walden/12', label: 'p. 12' } }),
  ],
}

const BOOKS: Books = {
  kind: 'all',
  saveWords: true,
  books: [
    { slug: 'walden', title: 'Ŵáļđéñ', removed: false, words: 3, activeAt: '2026-11-20T10:00:00Z' },
    { slug: 'gone', title: 'Ĝóñé', removed: true, words: 1, activeAt: '2026-11-19T10:00:00Z' },
  ],
}

const TEXT_STATES: [state: string, query: string][] = [
  ['books', ''],
  ['no books', ''],
  ...['deleted-book', 'saving-on', 'saving-off', 'missing', 'invalid', 'unavailable'].map(
    (status): [string, string] => [`notice ${status}`, `?status=${status}`],
  ),
  ['a book’s words', '?book=walden'],
  ['every word has a card', '?book=walden&status=cards-made&made=0'],
  ['one card made', '?book=walden&status=cards-made&made=1'],
  ['cards made', '?book=walden&status=cards-made&made=2'],
  ['stopped at the book’s cap', '?book=walden&error=quota&scope=book&made=0'],
  ['stopped at the account’s cap after some', '?book=walden&error=quota&scope=user&made=2'],
  ['a book with no words left', '?book=walden&empty'],
]

describe('the words page’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (state, query) => {
    server.getVocabularyBooks.mockResolvedValue(
      state === 'no books' ? { ...BOOKS, saveWords: false, books: [] } : BOOKS,
    )
    server.getBookVocabulary.mockResolvedValue(query.endsWith('&empty') ? { ...ŴÁĻĐÉŃ, words: [] } : ŴÁĻĐÉŃ)
    const router = await open(query.replace('&empty', ''))
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: deleting a word', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    server.getBookVocabulary.mockResolvedValue(ŴÁĻĐÉŃ)
    const router = await open('?book=walden')
    await page.getByTestId('vocabulary-word-delete').first().click()
    expect(pageText(router)).toMatchSnapshot()
    await page.getByTestId('vocabulary-word-delete-confirm').click()
    await expect.element(page.getByTestId('vocabulary-word-delete-error')).toBeVisible()
    await page.getByTestId('vocabulary-word-make-card').first().click()
    await expect.element(page.getByTestId('vocabulary-word-card-error').first()).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })
})

describe('the words page in the pseudo-locale', () => {
  const openPseudo = (query: string) =>
    mountRoute(
      Route,
      '/account/vocabulary/',
      { sourceUrl: null },
      { url: `/account/vocabulary${query}`, context: { viewer: { username: 'ádá' }, locale: 'en-XA' } },
    )

  it.each(TEXT_STATES)('leaves no English: %s', async (state, query) => {
    server.getVocabularyBooks.mockResolvedValue(
      state === 'no books' ? { ...BOOKS, saveWords: false, books: [] } : BOOKS,
    )
    server.getBookVocabulary.mockResolvedValue(query.endsWith('&empty') ? { ...ŴÁĻĐÉŃ, words: [] } : ŴÁĻĐÉŃ)
    const router = await openPseudo(query.replace('&empty', ''))
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })

  it('leaves no English: deleting a word, and errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    server.getBookVocabulary.mockResolvedValue(ŴÁĻĐÉŃ)
    await openPseudo('?book=walden')
    await page.getByTestId('vocabulary-word-delete').first().click()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
    await page.getByTestId('vocabulary-word-delete-confirm').click()
    await expect.element(page.getByTestId('vocabulary-word-delete-error')).toBeVisible()
    await page.getByTestId('vocabulary-word-make-card').first().click()
    await expect.element(page.getByTestId('vocabulary-word-card-error').first()).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
