import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookRating } from '~/client/features/ratings/BookRating'
import type { Stars } from '~/shared/ratings/ratings'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { useForcedColors } from '../../../../support/client/forced-colors'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const SLUG = 'emma'

let fetchSpy: MockInstance<typeof fetch>

const answer = (status: number, body: unknown) => Response.json(body, { status })

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

/** Mounts a book's stars on its library page, unrated unless `stars` says, and spies on the router's `invalidate`. */
async function openRating(stars: Stars | null = null) {
  const router = await mountAt(
    `/library/novels/${SLUG}`,
    <BookRating slug={SLUG} rating={{ state: 'ready', stars }} />,
    { viewer: { username: 'ada' } },
  )
  /** The pointer may still rest where the last test clicked, which would show a hovered rating. */
  await userEvent.hover(value)
  return vi.spyOn(router, 'invalidate')
}

/** Has the server keep every rating it is sent, and answers the ratings it got so far. */
function keepRatings(): () => unknown[] {
  const bodies: { stars: unknown }[] = []
  fetchSpy.mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    bodies.push(body)
    return answer(200, body)
  })
  return () => bodies.map((body) => body.stars)
}

const value = page.getByTestId('book-rating-value')
const radio = (name: string) => page.getByRole('radio', { name, exact: true })
const shapes = page.getByTestId('book-rating-shape')

/** Where the two halves of a 48 px star are pressed, well inside each. */
const LEFT_HALF = { position: { x: 8, y: 22 } }
const RIGHT_HALF = { position: { x: 40, y: 22 } }

/** How each of the five stars is drawn. */
const fills = () => shapes.elements().map((shape) => shape.getAttribute('data-fill'))

describe('BookRating', () => {
  it('has the library page read ratings again once a rating is kept, for its smart shelves', async () => {
    const invalidate = await openRating()
    fetchSpy.mockResolvedValueOnce(answer(200, { stars: 4 }))
    await userEvent.click(radio('4 stars'))
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
    const filter = invalidate.mock.calls[0]?.[0]?.filter
    expect(filter?.({ routeId: '/library/' } as never)).toBe(true)
    expect(filter?.({ routeId: '/library/$series/$book' } as never)).toBe(false)
  })

  it('leaves the library page alone when a rating is refused', async () => {
    const invalidate = await openRating()
    await userEvent.click(radio('4 stars'))
    await expect.element(page.getByTestId('book-rating-error')).toBeVisible()
    expect(invalidate).not.toHaveBeenCalled()
  })
})

describe('half stars', () => {
  it('rates a half from a star’s left half and the whole star from its right', async () => {
    const sent = keepRatings()
    await openRating()
    await userEvent.click(shapes.nth(3), LEFT_HALF)
    await expect.element(value).toHaveTextContent('3.5 out of 5')
    await expect.element(radio('3.5 stars')).toBeChecked()
    await userEvent.click(shapes.nth(3), RIGHT_HALF)
    await expect.element(value).toHaveTextContent('4 out of 5')
    await userEvent.click(shapes.nth(0), LEFT_HALF)
    await expect.element(value).toHaveTextContent('0.5 out of 5')
    await vi.waitFor(() => expect(sent()).toEqual([3.5, 4, 0.5]))
  })

  it('moves half a star with each arrow key', async () => {
    const sent = keepRatings()
    await openRating(3)
    ;(radio('3 stars').element() as HTMLInputElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(value).toHaveTextContent('3.5 out of 5')
    await expect.element(radio('3.5 stars')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    await expect.element(value).toHaveTextContent('2.5 out of 5')
    await vi.waitFor(() => expect(sent().at(-1)).toBe(2.5))
  })

  it('clears a half star, and moves focus to the first half', async () => {
    const sent = keepRatings()
    await openRating(4.5)
    await expect.element(value).toHaveTextContent('4.5 out of 5')
    await userEvent.click(page.getByRole('button', { name: 'Clear rating' }))
    await expect.element(value).toHaveTextContent('Not rated yet')
    await expect.element(radio('0.5 stars')).toHaveFocus()
    expect(page.getByRole('radio', { checked: true }).elements()).toHaveLength(0)
    await vi.waitFor(() => expect(sent()).toEqual([null]))
  })

  it('draws full, half and empty stars for the rating, and for the half under the mouse', async () => {
    await openRating(3.5)
    expect(fills()).toEqual(['full', 'full', 'full', 'half', 'empty'])
    await userEvent.hover(shapes.nth(1), LEFT_HALF)
    await expect.poll(fills).toEqual(['full', 'half', 'empty', 'empty', 'empty'])
    await userEvent.hover(shapes.nth(1), RIGHT_HALF)
    await expect.poll(fills).toEqual(['full', 'full', 'empty', 'empty', 'empty'])
    await userEvent.hover(value)
    await expect.poll(fills).toEqual(['full', 'full', 'full', 'half', 'empty'])
  })

  it('gives every half a target at least 24 px wide and 44 px tall, with no accessibility violations', async () => {
    await openRating(3.5)
    const radios = page.getByRole('radio').elements()
    expect(radios).toHaveLength(10)
    for (const { width, height } of radios.map((element) => element.getBoundingClientRect())) {
      expect(width).toBeGreaterThanOrEqual(24)
      expect(height).toBeGreaterThanOrEqual(44)
    }
    await expectNoAxeViolations()
  })

  it.each([
    ['in Folio’s own colours', async () => {}],
    ['in forced colours', useForcedColors],
  ])('shows focus on the half that has it, %s', async (_colors, setColors) => {
    await setColors()
    await openRating(3)
    ;(radio('3 stars').element() as HTMLInputElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    const outlined = () =>
      page
        .getByTestId('book-rating-star')
        .elements()
        .filter((star) => {
          const half = star.closest('label')
          return half !== null && getComputedStyle(half).outlineStyle === 'solid'
        })
        .map((star) => star.getAttribute('data-key'))
    await expect.poll(outlined).toEqual(['3.5'])
  })

  it('mirrors the halves on a right-to-left page', async () => {
    document.documentElement.dir = 'rtl'
    onTestFinished(() => document.documentElement.removeAttribute('dir'))
    keepRatings()
    await openRating()
    await userEvent.click(shapes.nth(3), RIGHT_HALF)
    await expect.element(value).toHaveTextContent('3.5 out of 5')
    const half = shapes.nth(3).element().querySelector('[data-half]')
    expect(half && getComputedStyle(half).scale).toBe('-1 1')
    await userEvent.click(shapes.nth(3), LEFT_HALF)
    await expect.element(value).toHaveTextContent('4 out of 5')
  })

  it('draws the stars in the contrast theme’s text colour, full, half and empty apart, in forced colours', async () => {
    await useForcedColors()
    await openRating(3.5)
    const text = getComputedStyle(value.element()).color
    const drawn = (star: number) =>
      [
        ...shapes
          .nth(star - 1)
          .element()
          .querySelectorAll('svg'),
      ].map((icon) => {
        const { color, fill, stroke } = getComputedStyle(icon)
        return { color, fill, stroke }
      })
    const filled = { color: text, fill: text, stroke: text }
    const outline = { color: text, fill: 'none', stroke: text }
    expect(drawn(3)).toEqual([filled])
    expect(drawn(4)).toEqual([outline, filled])
    expect(drawn(5)).toEqual([outline])
    await expectNoAxeViolations()
  })
})

describe('BookRating in the pseudo-locale', () => {
  it('leaves no English in the stars, the rating, Clear rating and a refusal with its Sign in link', async () => {
    await mountAt(`/library/novels/${SLUG}`, <BookRating slug={SLUG} rating={{ state: 'ready', stars: 2 }} />, {
      viewer: { username: 'ada' },
      locale: 'en-XA',
    })
    fetchSpy.mockResolvedValueOnce(answer(401, { error: 'signed_out' }))
    await userEvent.click(page.getByTestId('book-rating-star').nth(6))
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
