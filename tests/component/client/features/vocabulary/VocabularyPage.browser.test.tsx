import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { saveProblemMessage } from '~/client/features/flashcards/flashcard-problems'
import type { FlashcardProblem } from '~/client/features/flashcards/flashcards-client'
import { BookVocabularyPage, VocabularyBooksPage } from '~/client/features/vocabulary/VocabularyPage'
import type { BookVocabulary, WordBookSummary, WordView } from '~/shared/vocabulary/contract'
import { testI18n } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const english = testI18n('en')
const saveProblemText = (problem: FlashcardProblem) => english._(saveProblemMessage(problem, 'en'))

const WALDEN = { slug: 'walden', title: 'Walden', removed: false, words: 3, activeAt: '2026-11-20T10:00:00Z' }
const ESSAYS = { slug: 'essays', title: 'Essays', removed: false, words: 1, activeAt: '2026-11-10T10:00:00Z' }
const GONE = { slug: 'gone-book', title: 'A Removed Book', removed: true, words: 2, activeAt: '2026-11-01T10:00:00Z' }
const SUMMARIES: WordBookSummary[] = [WALDEN, ESSAYS]

const word = (id: number, over: Partial<WordView> = {}): WordView => ({
  id: `6f1c0000-0000-4000-8000-00000000000${id}`,
  term: 'sauntering',
  lemma: 'saunter',
  language: 'en',
  sentence: 'I have met with but one or two persons who understood the art of sauntering.',
  definition: 'Verb: To stroll in a leisurely way.',
  source: { pageHref: '/read/walden/walking/2', label: 'Ch. 1 · p. 2' },
  cardId: null,
  lookups: 3,
  createdAt: '2026-11-01T10:00:00Z',
  ...over,
})
const SAUNTERING = word(1)
const POND = word(2, {
  term: 'pond',
  lemma: null,
  sentence: null,
  definition: 'Noun: A human being.',
  source: null,
  lookups: 1,
})
const BOOK: BookVocabulary = {
  book: { slug: 'walden', title: 'Walden', href: '/library/walden/walden', language: 'en' },
  words: [SAUNTERING, POND],
}

/** The vocabulary endpoints' answers. */
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

const books = page.getByRole('region', { name: 'Your books' })
const bookItem = (title: string) => books.getByRole('listitem').filter({ hasText: title })
const saving = page.getByRole('switch', { name: 'Save words I look up' })
const allWords = page.getByRole('region', { name: /^Words/ })
const wordItem = (term: string) => allWords.getByRole('listitem').filter({ hasText: term })

describe('VocabularyBooksPage', () => {
  it('lists each book with its words and a way to delete them all', async () => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={SUMMARIES} saveWords />)
    await expect.element(page.getByRole('heading', { level: 1, name: 'Words' })).toBeVisible()
    await expect.element(page.getByRole('navigation', { name: 'Account' })).toBeVisible()
    const walden = bookItem('Walden')
    await expect
      .element(walden.getByRole('link', { name: 'Walden' }))
      .toHaveAttribute('href', '/account/vocabulary?book=walden')
    /** A book's count is plain text, with no role of its own. */
    await expect.element(walden.getByText('3 words', { exact: true })).toBeVisible()
    await expect.element(bookItem('Essays').getByText('1 word', { exact: true })).toBeVisible()
    await expect.element(walden.getByRole('button', { name: 'Delete all words for Walden' })).toBeVisible()
    const form = (walden.getByRole('button', { name: /^Delete all/ }).element() as HTMLButtonElement).form
    expect(form?.getAttribute('action')).toBe('/account/vocabulary')
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'delete-book', book: 'walden' })
  })

  it('shows a removed book’s title without a link, and offers only to delete its words', async () => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[GONE]} saveWords />)
    const gone = bookItem('A Removed Book')
    await expect.element(gone.getByText('A Removed Book')).toBeVisible()
    await expect.element(gone.getByRole('link')).not.toBeInTheDocument()
    await expect.element(gone.getByRole('button', { name: 'Delete all words for A Removed Book' })).toBeVisible()
  })

  it('says how to save words when there are none', async () => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[]} saveWords />)
    await expect
      .element(books.getByText('No words yet. Select a word in a book and look it up in the dictionary.'))
      .toBeVisible()
    await expect.element(books.getByRole('list')).not.toBeInTheDocument()
  })

  it('has a switch that posts the opposite of the saving the reader has', async () => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[]} saveWords />)
    await expect.element(saving).toHaveAttribute('aria-checked', 'true')
    const form = (saving.element() as HTMLButtonElement).form
    expect(form?.getAttribute('method')).toBe('post')
    expect(form?.getAttribute('action')).toBe('/account/vocabulary')
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'save-words', save: 'off' })
  })

  it('shows saving off, and turns it back on', async () => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[]} saveWords={false} />)
    await expect.element(saving).toHaveAttribute('aria-checked', 'false')
    const form = (saving.element() as HTMLButtonElement).form
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'save-words', save: 'on' })
  })

  it.each([
    ['deleted-book', 'Deleted every word in that book.'],
    ['saving-on', 'Words you look up are saved here again.'],
    ['saving-off', 'Words you look up are no longer saved.'],
  ] as const)('confirms the change when the notice is %s', async (notice, text) => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[]} saveWords notice={notice} />)
    await expect.element(page.getByRole('status')).toHaveTextContent(text)
  })

  it.each([
    ['missing', 'Those words weren’t found. They may have been deleted already.'],
    ['invalid', 'That request wasn’t understood. Try again.'],
    ['unavailable', 'Something went wrong. Try again in a few minutes.'],
  ] as const)('says what went wrong when the notice is %s', async (notice, text) => {
    await mountAt('/account/vocabulary', <VocabularyBooksPage books={[]} saveWords notice={notice} />)
    await expect.element(page.getByRole('alert')).toHaveTextContent(text)
  })
})

describe('BookVocabularyPage', () => {
  it('links to the book and back to every book, and lists each word with its definition, sentence and page', async () => {
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} />)
    await expect.element(page.getByRole('link', { name: 'Walden' })).toHaveAttribute('href', BOOK.book.href)
    await expect.element(page.getByRole('link', { name: '← All books' })).toHaveAttribute('href', '/account/vocabulary')
    await expect.element(page.getByRole('heading', { level: 2, name: 'Words (2)' })).toBeVisible()

    const sauntering = wordItem('sauntering')
    await expect.element(sauntering.getByRole('heading', { level: 3 })).toHaveTextContent('sauntering · saunter')
    /** The definition and the count are plain text; the sentence is a quote. */
    await expect.element(sauntering.getByText('Verb: To stroll in a leisurely way.')).toBeVisible()
    await expect.element(sauntering.getByRole('blockquote')).toHaveTextContent(SAUNTERING.sentence ?? '')
    await expect.element(sauntering.getByRole('blockquote')).toHaveAttribute('lang', 'en')
    await expect
      .element(sauntering.getByRole('link', { name: 'From Ch. 1 · p. 2' }))
      .toHaveAttribute('href', '/read/walden/walking/2')
    await expect.element(sauntering.getByText('Looked up 3 times')).toBeVisible()

    const pond = wordItem('pond')
    await expect.element(pond.getByRole('heading', { level: 3 })).toHaveTextContent('pond')
    await expect.element(pond.getByRole('blockquote')).not.toBeInTheDocument()
    await expect.element(pond.getByRole('link')).not.toBeInTheDocument()
    await expect.element(pond.getByText('Looked up once')).toBeVisible()
  })

  it('deletes a word after a confirm step, and Cancel keeps it', async () => {
    fetchSpy.mockResolvedValue(json(200, { deleted: true }))
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} />)
    const sauntering = wordItem('sauntering')
    await sauntering.getByRole('button', { name: 'Delete this word' }).click()
    await sauntering.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(sauntering.getByRole('button', { name: 'Delete this word' })).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()

    await sauntering.getByRole('button', { name: 'Delete this word' }).click()
    await expect.element(sauntering.getByText('Delete this word?')).toBeVisible()
    await sauntering.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(wordItem('sauntering')).not.toBeInTheDocument()
    await expect.element(page.getByRole('heading', { level: 2, name: 'Words (1)' })).toBeVisible()
    expect(fetchSpy).toHaveBeenCalledWith(`/account/vocabulary/${SAUNTERING.id}`, expect.anything())
  })

  it('says so when a delete fails, and keeps the word', async () => {
    fetchSpy.mockResolvedValue(json(500, { error: 'failed' }))
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} />)
    const pond = wordItem('pond')
    await pond.getByRole('button', { name: 'Delete this word' }).click()
    await pond.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(pond.getByRole('alert')).toHaveTextContent('Couldn’t delete the word. Try again.')
  })

  it('says there are no words left once the last is deleted', async () => {
    fetchSpy.mockResolvedValue(json(404, { error: 'not_found' }))
    await mountAt('/account/vocabulary', <BookVocabularyPage data={{ ...BOOK, words: [POND] }} />)
    await wordItem('pond').getByRole('button', { name: 'Delete this word' }).click()
    await wordItem('pond').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(allWords.getByText('No words left in this book.')).toBeVisible()
  })
})

describe('BookVocabularyPage’s flashcards', () => {
  const CARD_ID = '6f1c0000-0000-4000-8000-0000000000c1'

  it('makes a card for a word, then links to the book’s flashcards', async () => {
    fetchSpy.mockResolvedValue(json(201, { word: { ...SAUNTERING, cardId: CARD_ID }, card: {}, existed: false }))
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} />)
    const sauntering = wordItem('sauntering')
    await sauntering.getByRole('button', { name: 'Make card for sauntering' }).click()
    await expect
      .element(sauntering.getByRole('link', { name: 'Card made for sauntering' }))
      .toHaveAttribute('href', '/account/flashcards?book=walden')
    await expect.element(sauntering.getByRole('button', { name: /^Make card/ })).not.toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith(
      `/account/vocabulary/${SAUNTERING.id}`,
      expect.objectContaining({ body: JSON.stringify({ card: true }) }),
    )
  })

  it('says why a card wasn’t made, with the message other cards give', async () => {
    fetchSpy.mockResolvedValue(json(409, { error: 'quota', scope: 'user', max: 10_000 }))
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} />)
    const pond = wordItem('pond')
    await pond.getByRole('button', { name: 'Make card for pond' }).click()
    await expect.element(pond.getByRole('alert')).toHaveTextContent(saveProblemText('quota-user'))
    await expect.element(pond.getByRole('button', { name: 'Make card for pond' })).toBeEnabled()
  })

  it('offers cards for every word without one, as a form, and not when each has one', async () => {
    const carded = { ...BOOK, words: [{ ...SAUNTERING, cardId: CARD_ID }, POND] }
    await mountAt('/account/vocabulary', <BookVocabularyPage data={carded} />)
    const all = page.getByRole('button', { name: 'Make cards for all (1)' })
    const form = (all.element() as HTMLButtonElement).form
    expect(form?.getAttribute('method')).toBe('post')
    expect(form?.getAttribute('action')).toBe('/account/vocabulary')
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'cards-book', book: 'walden' })
    await expect.element(wordItem('sauntering').getByRole('link', { name: 'Card made for sauntering' })).toBeVisible()
  })

  it('hides Make cards for all when every word has a card', async () => {
    const carded = { ...BOOK, words: [{ ...SAUNTERING, cardId: CARD_ID }] }
    await mountAt('/account/vocabulary', <BookVocabularyPage data={carded} />)
    await expect.element(page.getByRole('button', { name: /^Make cards for all/ })).not.toBeInTheDocument()
  })

  it.each([
    [{ notice: 'cards-made', made: 2 }, 'status', 'Made 2 flashcards. Review them on the Flashcards page.'],
    [{ notice: 'cards-made', made: 1 }, 'status', 'Made 1 flashcard. Review it on the Flashcards page.'],
    [{ notice: 'cards-made', made: 0 }, 'status', 'Every word already has a card.'],
    [{ notice: 'quota', made: 0, scope: 'book' }, 'alert', saveProblemText('quota-book')],
    [{ notice: 'quota', made: 3, scope: 'user' }, 'alert', `Made 3 flashcards first. ${saveProblemText('quota-user')}`],
  ] as const)('says what making every card came to: %o', async (props, role, text) => {
    await mountAt('/account/vocabulary', <BookVocabularyPage data={BOOK} {...props} />)
    await expect.element(page.getByRole(role)).toHaveTextContent(text)
  })
})
