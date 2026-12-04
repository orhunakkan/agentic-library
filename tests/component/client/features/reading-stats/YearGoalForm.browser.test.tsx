import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { YearGoalForm } from '~/client/features/reading-stats/YearGoalForm'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { mountAt } from '../../../../support/client/router'

type YearGoal = Extract<ReadingStatsState, { state: 'ready' }>['yearGoal']

const noGoal: YearGoal = { year: 2026, books: null, hours: null }

/** Answers the form's POST as the server would, and keeps what it was sent. */
function answer(status: number, body: unknown) {
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const sentBody = (fetch: ReturnType<typeof answer>) => JSON.parse(String(fetch.mock.calls[0]?.[1].body))

describe('YearGoalForm', () => {
  it('asks for books and hours for this year, blank when there is no goal, within the table’s range', async () => {
    await mountAt('/account/stats', <YearGoalForm yearGoal={noGoal} />)
    const books = page.getByLabelText('Books to finish in 2026')
    const hours = page.getByLabelText('Hours to read and listen in 2026')
    await expect.element(books).toHaveValue(null)
    await expect.element(hours).toHaveValue(null)
    await expect.element(books).toHaveAttribute('min', '1')
    await expect.element(books).toHaveAttribute('max', '1000')
    await expect.element(books).toHaveAttribute('step', '1')
    await expect.element(hours).toHaveAttribute('max', '5000')
    await expect.element(books).toHaveAccessibleDescription('Leave a box blank for no goal.')
    await expect.element(hours).toHaveAccessibleDescription('Leave a box blank for no goal.')
    expect(page.getByTestId('stats-year-books-progress').elements()).toHaveLength(0)
    expect(page.getByTestId('stats-year-hours-progress').elements()).toHaveLength(0)
  })

  it('saves both goals with the device’s zone and says what was saved', async () => {
    const fetch = answer(200, { goal: { year: 2026, books: 24, hours: 200 } })
    await mountAt('/account/stats', <YearGoalForm yearGoal={noGoal} />)
    await page.getByLabelText('Books to finish in 2026').fill('24')
    await page.getByLabelText('Hours to read and listen in 2026').fill('200')
    await page.getByTestId('stats-year-goal-save').click()
    await expect
      .element(page.getByTestId('stats-year-goal-saved'))
      .toHaveTextContent('Saved. Your 2026 goals are 24 books and 200 hours.')
    expect(fetch.mock.calls[0]?.[0]).toBe('/account/stats/year-goal')
    expect(sentBody(fetch)).toEqual({ books: 24, hours: 200, zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  })

  it('clears both goals when both are left blank', async () => {
    const fetch = answer(200, { goal: { year: 2026, books: null, hours: null } })
    const set: YearGoal = {
      year: 2026,
      books: { done: 7, goal: 24, met: false, ahead: -2 },
      hours: { done: 112, goal: 200, met: false, ahead: 3 },
    }
    await mountAt('/account/stats', <YearGoalForm yearGoal={set} />)
    const books = page.getByLabelText('Books to finish in 2026')
    await expect.element(books).toHaveValue(24)
    await books.clear()
    await page.getByLabelText('Hours to read and listen in 2026').clear()
    await page.getByTestId('stats-year-goal-save').click()
    await expect
      .element(page.getByTestId('stats-year-goal-saved'))
      .toHaveTextContent('Saved. You have no yearly goal for 2026.')
    expect(sentBody(fetch)).toEqual({ books: null, hours: null, zone: expect.any(String) })
  })

  it('says why a save failed, and keeps what was typed', async () => {
    answer(500, { error: 'failed' })
    await mountAt('/account/stats', <YearGoalForm yearGoal={noGoal} />)
    await page.getByLabelText('Books to finish in 2026').fill('12')
    await page.getByTestId('stats-year-goal-save').click()
    await expect
      .element(page.getByTestId('stats-year-goal-error'))
      .toHaveTextContent('Couldn’t save your goals. Try again.')
    expect(page.getByTestId('stats-year-goal-saved').elements()).toHaveLength(0)
    await expect.element(page.getByLabelText('Books to finish in 2026')).toHaveValue(12)
  })

  it('shows each set goal’s progress and pace, with a meter', async () => {
    const set: YearGoal = {
      year: 2026,
      books: { done: 7, goal: 24, met: false, ahead: -2 },
      hours: { done: 112, goal: 200, met: false, ahead: 3 },
    }
    await mountAt('/account/stats', <YearGoalForm yearGoal={set} />)
    await expect
      .element(page.getByTestId('stats-year-books-progress'))
      .toHaveTextContent('7 of 24 books in 2026 · 2 books behind')
    await expect
      .element(page.getByTestId('stats-year-hours-progress'))
      .toHaveTextContent('112 of 200 hours in 2026 · 3 hours ahead')
    const books = page.getByRole('meter', { name: 'Books finished in 2026 against your goal' })
    await expect.element(books).toHaveAttribute('value', '7')
    await expect.element(books).toHaveAttribute('max', '24')
    await expect
      .element(page.getByRole('meter', { name: 'Hours read and listened in 2026 against your goal' }))
      .toHaveAttribute('value', '112')
  })

  it('shows a met goal as met, with a full meter, and only the goals that are set', async () => {
    const met: YearGoal = { year: 2026, books: { done: 30, goal: 24, met: true, ahead: 8 }, hours: null }
    await mountAt('/account/stats', <YearGoalForm yearGoal={met} />)
    await expect
      .element(page.getByTestId('stats-year-books-progress'))
      .toHaveTextContent('30 of 24 books in 2026 · Goal met')
    await expect.element(page.getByRole('meter')).toHaveAttribute('value', '24')
    expect(page.getByTestId('stats-year-hours-progress').elements()).toHaveLength(0)
  })

  it('says on track when the count is where the year expects it', async () => {
    const onTrack: YearGoal = { year: 2026, books: null, hours: { done: 50, goal: 100, met: false, ahead: 0 } }
    await mountAt('/account/stats', <YearGoalForm yearGoal={onTrack} />)
    await expect
      .element(page.getByTestId('stats-year-hours-progress'))
      .toHaveTextContent('50 of 100 hours in 2026 · On track')
  })
})
