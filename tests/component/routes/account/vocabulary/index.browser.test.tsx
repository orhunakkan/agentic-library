import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { saveProblemText } from '~/client/features/flashcards/flashcard-problems'
import { Route } from '~/routes/account/vocabulary/index'
import type { BookVocabularyState, VocabularyBooksState } from '~/server/vocabulary/page'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountRoute } from '../../../../support/client/router'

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
