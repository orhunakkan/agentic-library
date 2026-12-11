import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { BookCard } from '~/client/components/BookCard'
import type { ShelfBook } from '~/shared/content/library'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

/** A book's title, author and series are the reader's data, which stays as it is in every language. */
const BOOK: ShelfBook = {
  slug: 'history',
  title: 'Ĥìşţóŕý',
  author: 'Ŕàłƥĥ Ŵàłđó Éméŕşóñ',
  order: 0,
  href: '/library/s/history',
  coverUrl: '',
  hasAudio: false,
  cover: { background: ['#000000', '#111111'], ink: '#ffffff', motif: 'arch' },
  image: null,
}

/** A card for each way a book shows: plain, with audio, in a series with a number and in one without. */
const CARD_STATES: [string, ShelfBook][] = [
  ['a plain book', BOOK],
  ['an audiobook', { ...BOOK, hasAudio: true }],
  ['a numbered book in a series', { ...BOOK, series: { name: 'Éşşàýş', number: 2.5 } }],
  ['a book in a series with no number', { ...BOOK, series: { name: 'Éşşàýş', number: null } }],
]

async function openCard(locale: TestLocale, book: ShelfBook) {
  await mountAt('/library', <BookCard book={book} />, { locale })
  await expect.element(page.getByTestId('book-card')).toBeVisible()
}

describe('BookCard’s text', () => {
  it.each(CARD_STATES)('reads in English as it did before translation: %s', async (_state, book) => {
    await openCard('en', book)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(CARD_STATES)('leaves no English in the pseudo-locale: %s', async (_state, book) => {
    await openCard('en-XA', book)
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
