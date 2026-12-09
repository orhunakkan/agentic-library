import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookRating } from '~/client/features/ratings/BookRating'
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
