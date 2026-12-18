import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ReadElsewhere } from '~/client/features/sync/ReadElsewhere'
import type { ReadingPlace } from '~/shared/sync/sync'
import { chapterFixture } from '../../../../fixtures/books'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { readerViewAt } from '../../../../support/client/reader-view'
import { mountAt } from '../../../../support/client/router'

const { getReadingPlace } = vi.hoisted(() => ({ getReadingPlace: vi.fn() }))
vi.mock('~/server/account-functions', () => ({ getReadingPlace }))

const href = '/read/essays/history/2'
const view = readerViewAt(chapterFixture, href)

/** A place two hours ago on the book's last page, newer than any visit this test has made. */
const placeAgo = (device: string): ReadingPlace => ({
  book: view.book.slug,
  bookTitle: 'Essays',
  chapterTitle: 'History',
  href: '/read/essays/history/3',
  label: 'Ch. 1 · p. 3',
  position: { chapter: 'history', page: 3 },
  at: Date.now() - 2 * 3_600_000,
  device,
})

describe('ReadElsewhere', () => {
  it('offers the place in English, with both buttons named', async () => {
    getReadingPlace.mockResolvedValue({ state: 'ready', place: placeAgo('Safari on iPhone') })
    await mountAt(href, <ReadElsewhere view={view} signedIn embedded={false} />)
    await expect
      .element(page.getByTestId('read-elsewhere-status'))
      .toHaveTextContent('You were on Ch. 1 · p. 3 in Safari on iPhone, 2 hours ago.')
    await expect.element(page.getByRole('link', { name: 'Go there' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Dismiss' })).toBeVisible()
  })

  it('leaves no plain English word in the pseudo-locale but the device’s names', async () => {
    getReadingPlace.mockResolvedValue({ state: 'ready', place: placeAgo('Safari on iPhone') })
    await mountAt(href, <ReadElsewhere view={view} signedIn embedded={false} />, { locale: 'en-XA' })
    const status = page.getByTestId('read-elsewhere-status')
    await expect.element(page.getByTestId('read-elsewhere-go')).toBeVisible()
    const notice = status.element().parentElement
    if (!notice) throw new Error('the notice has no frame')
    expect(untranslatedWords(visibleText(notice), ['Safari', 'iPhone'])).toEqual([])
  })
})
