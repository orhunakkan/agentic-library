import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/flashcards/index'
import type { BookFlashcards, FlashcardBookSummary, FlashcardView } from '~/shared/flashcards/contract'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'

type BooksAnswer = { kind: 'books'; books: FlashcardBookSummary[] }
type BookAnswer = { kind: 'book' } & BookFlashcards

const server = vi.hoisted(() => ({
  getFlashcardBooks: vi.fn<() => Promise<BooksAnswer>>(),
  getBookFlashcards: vi.fn<() => Promise<BookAnswer>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/flashcards/actions', () => ({ handleFlashcardsForm: vi.fn() }))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ádá' } }

/** Books and cards with accented text, so no data reads as English; due dates long past or far ahead. */
const WÁĻĐÉŃ = {
  slug: 'walden',
  title: 'Ŵáļđéñ',
  removed: false,
  cards: 3,
  due: 2,
  nextDueAt: '2020-11-01T10:00:00Z',
  activeAt: '2026-11-20T10:00:00Z',
} satisfies FlashcardBookSummary
const ÉŚŚÁÝŚ = { ...WÁĻĐÉŃ, slug: 'essays', title: 'Éśśáýś', cards: 1, due: 0, nextDueAt: '2099-03-01T12:00:00Z' }
const ĜÓŃÉ = { ...WÁĻĐÉŃ, slug: 'gone', title: 'Ĝóñé', removed: true, cards: 1234, due: 1234 }

const card = (n: number, dueAt: string, source: FlashcardView['source'] = null): FlashcardView => ({
  id: `6f1c0000-0000-4000-8000-00000000000${n}`,
  front: `Ŵĥó ŵŕóţé ${n}?`,
  back: `Ţĥóŕéáú ${n}`,
  source,
  dueAt,
  createdAt: '2026-11-01T10:00:00Z',
})
const DUE = card(1, '2020-11-01T10:00:00Z', { pageHref: '/read/walden/economy/2', label: 'Ch. 1 · p. 2' })
const ALSO_DUE = card(2, '2020-11-02T10:00:00Z', { pageHref: '/read/walden/12', label: 'p. 12' })
const LATER = card(3, '2099-03-01T12:00:00Z')
const BOOK: BookAnswer = {
  kind: 'book',
  book: { slug: 'walden', title: 'Ŵáļđéñ', href: '/library/walden/walden' },
  cards: [DUE, ALSO_DUE, LATER],
  due: [DUE, ALSO_DUE],
}

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function open(query = '', context: TestRouteContext = SIGNED_IN) {
  return mountRoute(Route, '/account/flashcards/', { sourceUrl: null }, { url: `/account/flashcards${query}`, context })
}

/** The book page's states past its first render, each reached by the reader's clicks. */
const BOOK_STEPS: Record<string, () => Promise<void>> = {
  'as it opens': async () => {},
  'reviewing a card': async () => {
    await page.getByTestId('review-start').click()
  },
  'the answer shown': async () => {
    await page.getByTestId('review-start').click()
    await page.getByTestId('review-show-answer').click()
  },
  'a grade that failed': async () => {
    fetchSpy.mockResolvedValue(json(500, { error: 'failed' }))
    await page.getByTestId('review-start').click()
    await page.getByTestId('review-show-answer').click()
    await page.getByTestId('review-good').click()
    await expect.element(page.getByTestId('review-error')).toBeVisible()
  },
  'every card reviewed': async () => {
    fetchSpy.mockImplementation(async (url) =>
      json(200, { card: { ...(String(url).endsWith('1') ? DUE : ALSO_DUE), dueAt: '2099-01-01T12:00:00Z' } }),
    )
    await page.getByTestId('review-start').click()
    for (const _ of [DUE, ALSO_DUE]) {
      await page.getByTestId('review-show-answer').click()
      await page.getByTestId('review-good').click()
    }
    await expect.element(page.getByTestId('review-finished')).toBeVisible()
  },
  'writing a new card': async () => {
    await page.getByTestId('flashcards-new').click()
  },
  'a new card refused': async () => {
    fetchSpy.mockResolvedValue(json(409, { error: 'quota', scope: 'book' }))
    await page.getByTestId('flashcards-new').click()
    await page.getByTestId('card-editor-front').fill('Ƒŕóñţ')
    await page.getByTestId('card-editor-back').fill('Ɓáçķ')
    await page.getByTestId('card-editor-save').click()
    await expect.element(page.getByTestId('card-editor-problem')).toBeVisible()
  },
  'editing a card': async () => {
    await page.getByTestId('flashcards-card-edit').first().click()
  },
  'deleting a card': async () => {
    await page.getByTestId('flashcards-card-delete').first().click()
  },
  'a delete that failed': async () => {
    fetchSpy.mockResolvedValue(json(500, { error: 'failed' }))
    await page.getByTestId('flashcards-card-delete').first().click()
    await page.getByTestId('flashcards-card-delete-confirm').first().click()
    await expect.element(page.getByTestId('flashcards-card-delete-error')).toBeVisible()
  },
}

/** What saving a card says for each problem the server gives. */
const SAVE_REFUSALS: [problem: string, status: number, body: unknown][] = [
  ['quota-book', 409, { error: 'quota', scope: 'book' }],
  ['quota-user', 409, { error: 'quota', scope: 'user' }],
  ['signed_out', 401, { error: 'signed_out' }],
  ['exists', 200, { card: DUE, existed: true }],
  ['failed', 500, { error: 'failed' }],
]

describe('the flashcards page’s text', () => {
  it.each([
    ['no cards', [], undefined],
    ['books with cards', [WÁĻĐÉŃ, ÉŚŚÁÝŚ, ĜÓŃÉ], undefined],
    ...(['deleted-book', 'missing', 'invalid', 'unavailable'] as const).map(
      (status) => [`notice ${status}`, [WÁĻĐÉŃ], status] as const,
    ),
  ] as const)('reads in English as it did before translation: %s', async (_state, books, status) => {
    server.getFlashcardBooks.mockResolvedValue({ kind: 'books', books: [...books] })
    const router = await open(status ? `?status=${status}` : '')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(Object.keys(BOOK_STEPS))('reads in English as it did before translation: a book, %s', async (step) => {
    server.getBookFlashcards.mockResolvedValue(BOOK)
    const router = await open('?book=walden')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await BOOK_STEPS[step]?.()
    expect(pageText(router)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: a book with no cards', async () => {
    server.getBookFlashcards.mockResolvedValue({ ...BOOK, cards: [], due: [] })
    const router = await open('?book=walden')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: a book with nothing due', async () => {
    server.getBookFlashcards.mockResolvedValue({ ...BOOK, cards: [LATER], due: [] })
    const router = await open('?book=walden')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(SAVE_REFUSALS)('says each save problem in English as before: %s', async (_problem, status, body) => {
    fetchSpy.mockResolvedValue(json(status, body))
    server.getBookFlashcards.mockResolvedValue(BOOK)
    await open('?book=walden')
    await page.getByTestId('flashcards-new').click()
    await page.getByTestId('card-editor-front').fill('Ƒŕóñţ')
    await page.getByTestId('card-editor-back').fill('Ɓáçķ')
    await page.getByTestId('card-editor-save').click()
    await expect.element(page.getByTestId('card-editor-problem')).toBeVisible()
    expect(page.getByTestId('card-editor-problem').element().textContent).toMatchSnapshot()
  })
})

const PSEUDO: TestRouteContext = { viewer: { username: 'ádá' }, locale: 'en-XA' }
const shownWords = (router: Awaited<ReturnType<typeof open>>) =>
  untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio', 'Anki'])

describe('the flashcards page in the pseudo-locale', () => {
  it.each([
    ['no cards', [], undefined],
    ['books with cards', [WÁĻĐÉŃ, ÉŚŚÁÝŚ, ĜÓŃÉ], undefined],
    ...(['deleted-book', 'missing', 'invalid', 'unavailable'] as const).map(
      (status) => [`notice ${status}`, [WÁĻĐÉŃ], status] as const,
    ),
  ] as const)('leaves no English: %s', async (_state, books, status) => {
    server.getFlashcardBooks.mockResolvedValue({ kind: 'books', books: [...books] })
    const router = await open(status ? `?status=${status}` : '', PSEUDO)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(shownWords(router)).toEqual([])
  })

  it.each(Object.keys(BOOK_STEPS))('leaves no English: a book, %s', async (step) => {
    server.getBookFlashcards.mockResolvedValue(BOOK)
    const router = await open('?book=walden', PSEUDO)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await BOOK_STEPS[step]?.()
    expect(shownWords(router)).toEqual([])
  })

  it.each([
    ['no cards', { ...BOOK, cards: [], due: [] }],
    ['nothing due', { ...BOOK, cards: [LATER], due: [] }],
  ])('leaves no English: a book with %s', async (_state, answer) => {
    server.getBookFlashcards.mockResolvedValue(answer)
    const router = await open('?book=walden', PSEUDO)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(shownWords(router)).toEqual([])
  })

  it.each(SAVE_REFUSALS)('leaves no English in a save problem: %s', async (_problem, status, body) => {
    fetchSpy.mockResolvedValue(json(status, body))
    server.getBookFlashcards.mockResolvedValue(BOOK)
    await open('?book=walden', PSEUDO)
    await page.getByTestId('flashcards-new').click()
    await page.getByTestId('card-editor-front').fill('Ƒŕóñţ')
    await page.getByTestId('card-editor-back').fill('Ɓáçķ')
    await page.getByTestId('card-editor-save').click()
    await expect.element(page.getByTestId('card-editor-problem')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio', 'Anki'])).toEqual([])
  })
})
