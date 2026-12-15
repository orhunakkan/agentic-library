import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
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

describe('a selectable BookCard', () => {
  it('is a checkbox named by the book, in the form given, and not a link', async () => {
    const onChange = vi.fn<(checked: boolean) => void>()
    await mountAt('/library', <BookCard book={BOOK} selectable={{ form: 'bulk', checked: false, onChange }} />)
    const box = page.getByRole('checkbox', { name: /Ĥìşţóŕý.*Éméŕşóñ/ })
    await expect.element(box).not.toBeChecked()
    await expect.element(box).toHaveAttribute('name', 'book')
    await expect.element(box).toHaveAttribute('value', 'history')
    await expect.element(box).toHaveAttribute('form', 'bulk')
    expect(page.getByRole('link').elements()).toHaveLength(0)
    await userEvent.click(page.getByRole('paragraph').filter({ hasText: 'Ĥìşţóŕý' }))
    expect(onChange.mock.calls).toEqual([[true]])
  })

  it('shows as ticked when it is', async () => {
    await mountAt('/library', <BookCard book={BOOK} selectable={{ form: 'bulk', checked: true, onChange: () => {} }} />)
    await expect.element(page.getByRole('checkbox')).toBeChecked()
  })
})
