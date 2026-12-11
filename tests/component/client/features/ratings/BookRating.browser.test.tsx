/**
 * No app.css here: with it, each star's radio is visually hidden under its icon, which takes the clicks these tests
 * send to the radio. The stars' text is all on show without it, so the pseudo-locale checks read it the same.
 */
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookRating } from '~/client/features/ratings/BookRating'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const SLUG = 'emma'

let fetchSpy: MockInstance<typeof fetch>

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

/** Mounts an unrated book's stars on its library page, and spies on the router's `invalidate`. */
async function openRating() {
  const router = await mountAt(
    `/library/novels/${SLUG}`,
    <BookRating slug={SLUG} rating={{ state: 'ready', stars: null }} />,
    { viewer: { username: 'ada' } },
  )
  return vi.spyOn(router, 'invalidate')
}

describe('BookRating', () => {
  it('has the library page read ratings again once a rating is kept, for its smart shelves', async () => {
    const invalidate = await openRating()
    fetchSpy.mockResolvedValueOnce(answer(200, { stars: 4 }))
    await userEvent.click(page.getByRole('radio', { name: '4 stars' }))
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
    const filter = invalidate.mock.calls[0]?.[0]?.filter
    expect(filter?.({ routeId: '/library/' } as never)).toBe(true)
    expect(filter?.({ routeId: '/library/$series/$book' } as never)).toBe(false)
  })

  it('leaves the library page alone when a rating is refused', async () => {
    const invalidate = await openRating()
    await userEvent.click(page.getByRole('radio', { name: '4 stars' }))
    await expect.element(page.getByTestId('book-rating-error')).toBeVisible()
    expect(invalidate).not.toHaveBeenCalled()
  })
})

describe('BookRating in the pseudo-locale', () => {
  it('leaves no English in the stars, the rating, Clear rating and a refusal with its Sign in link', async () => {
    await mountAt(`/library/novels/${SLUG}`, <BookRating slug={SLUG} rating={{ state: 'ready', stars: 2 }} />, {
      viewer: { username: 'ada' },
      locale: 'en-XA',
    })
    fetchSpy.mockResolvedValueOnce(answer(401, { error: 'signed_out' }))
    await userEvent.click(page.getByTestId('book-rating-star').nth(3))
    await expect.element(page.getByTestId('book-rating-sign-in')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })

  it('leaves no English when the rating can’t be loaded', async () => {
    await mountAt(`/library/novels/${SLUG}`, <BookRating slug={SLUG} rating={{ state: 'unavailable' }} />, {
      locale: 'en-XA',
    })
    await expect.element(page.getByTestId('book-rating-unavailable')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
