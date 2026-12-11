import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookStatus } from '~/client/features/reading-status/BookStatus'
import { isObject } from '~/shared/lib/json-shape'
import type { BookStatusState, StatusView } from '~/shared/reading-status/status'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'
import { intlWords } from '../../../../support/client/text-states'

/** The reader's note of a finish this visit, which a book leaving Finished must forget so its end finishes it again. */
const finish = vi.hoisted(() => ({ forgetFinished: vi.fn<(book: string) => void>() }))
vi.mock('~/client/features/reading-stats/finish', () => finish)

const SLUG = 'emma'
const NONE: StatusView = { status: null, reads: 0, finishedAt: null, stopped: null }
const THIRD = new Date(2026, 11, 3, 12).toISOString()
const FINISHED: StatusView = { status: 'finished', reads: 1, finishedAt: THIRD, stopped: null }

const ready = (view: StatusView): BookStatusState => ({ state: 'ready', ...view })

let fetchSpy: MockInstance<typeof fetch>

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The bodies posted, in order. */
const sent = () =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body : null]
  })

beforeEach(() => {
  finish.forgetFinished.mockReset()
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const select = page.getByRole('combobox', { name: 'Status' })
const line = page.getByTestId('book-status-line')
const readAgain = page.getByTestId('book-status-read-again')
const error = page.getByTestId('book-status-error')

async function show(state: BookStatusState): Promise<AnyRouter> {
  return mountAt(`/library/novels/${SLUG}`, <BookStatus slug={SLUG} status={state} />, {
    viewer: { username: 'ada' },
  })
}

/** A book page whose loader answers again: first no status, then a finished book, twice. */
function Reloading() {
  const [state, setState] = useState<BookStatusState>(ready(NONE))
  return (
    <>
      <button type="button" onClick={() => setState(ready({ ...FINISHED }))}>
        Load again
      </button>
      <button type="button" onClick={() => setState(ready({ ...FINISHED }))}>
        Load the same again
      </button>
      <BookStatus slug={SLUG} status={state} />
    </>
  )
}

describe('BookStatus', () => {
  it('shows nothing signed out, and a note when the status can’t be loaded', async () => {
    await show({ state: 'hidden' })
    expect(page.getByTestId('book-status').query()).toBeNull()
    expect(page.getByTestId('book-status-unavailable').query()).toBeNull()
  })

  it('says when the status can’t be loaded, in place of the menu', async () => {
    await show({ state: 'unavailable' })
    await expect
      .element(page.getByTestId('book-status-unavailable'))
      .toHaveTextContent('Your reading status can’t be loaded right now.')
    expect(page.getByTestId('book-status').query()).toBeNull()
  })

  it('offers every status and none, sends each choice, and shows it at once', async () => {
    const router = await show(ready(NONE))
    const invalidate = vi.spyOn(router, 'invalidate')
    await expect.element(select).toHaveValue('')
    expect(
      select
        .getByRole('option')
        .elements()
        .map((option) => option.textContent),
    ).toEqual(['No status', 'To read', 'Reading', 'Finished', 'Did not finish'])
    for (const [label, status] of [
      ['To read', 'to_read'],
      ['Reading', 'reading'],
      ['Did not finish', 'did_not_finish'],
      ['No status', null],
    ] as const) {
      fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status }))
      await userEvent.selectOptions(select, label)
      await expect.element(select).toHaveValue(status ?? '')
    }
    expect(sent()).toEqual([
      ['/account/reading-status', { book: SLUG, status: 'to_read' }],
      ['/account/reading-status', { book: SLUG, status: 'reading' }],
      ['/account/reading-status', { book: SLUG, status: 'did_not_finish' }],
      ['/account/reading-status', { book: SLUG, status: null }],
    ])
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4))
    const [options] = invalidate.mock.calls[0] ?? []
    const filter = options?.filter
    expect(filter?.({ routeId: '/library/' } as never)).toBe(true)
    expect(filter?.({ routeId: '/library/$series/$book' } as never)).toBe(false)
    expect(finish.forgetFinished).not.toHaveBeenCalled()
  })

  it('shows the server’s answer when it differs from the choice, as for an opened book with no status', async () => {
    await show(ready({ ...NONE, status: 'reading' }))
    fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status: 'reading' }))
    await userEvent.selectOptions(select, 'No status')
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await expect.element(select).toHaveValue('reading')
  })

  it('says when the book was finished and how many times, and offers to read it again', async () => {
    await show(ready({ ...FINISHED, reads: 2 }))
    await expect.element(line).toHaveTextContent('Finished 3 Dec 2026 · read 2 times')
    await expect.element(readAgain).toHaveTextContent('Read again')
  })

  it('finishes a book, then reads it again: reading again, its read kept, and its finish forgotten', async () => {
    await show(ready(NONE))
    expect(readAgain.query()).toBeNull()
    fetchSpy.mockResolvedValueOnce(answer(200, FINISHED))
    await userEvent.selectOptions(select, 'Finished')
    await expect.element(line).toHaveTextContent('Finished 3 Dec 2026')
    fetchSpy.mockResolvedValueOnce(answer(200, { ...FINISHED, status: 'reading' }))
    await userEvent.click(readAgain)
    await expect.element(line).toHaveTextContent('Reading again')
    await expect.element(select).toHaveValue('reading')
    expect(readAgain.query()).toBeNull()
    expect(sent()[1]).toEqual(['/account/reading-status', { book: SLUG, intent: 'read_again' }])
    expect(finish.forgetFinished).toHaveBeenCalledExactlyOnceWith(SLUG)
  })

  it('forgets the finish when a finished book is given another status', async () => {
    await show(ready(FINISHED))
    fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status: 'to_read' }))
    await userEvent.selectOptions(select, 'To read')
    await vi.waitFor(() => expect(finish.forgetFinished).toHaveBeenCalledExactlyOnceWith(SLUG))
    expect(line.query()).toBeNull()
  })

  it('links the page the reader stopped at, or says only that they stopped', async () => {
    await show(ready({ ...NONE, status: 'did_not_finish', stopped: { label: 'Ch. 3 · p. 2', href: '/read/emma/c/2' } }))
    await expect.element(line).toHaveTextContent('Stopped at Ch. 3 · p. 2')
    await expect.element(line.getByRole('link', { name: 'Ch. 3 · p. 2' })).toHaveAttribute('href', '/read/emma/c/2')
    fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status: 'did_not_finish' }))
    await userEvent.selectOptions(select, 'Reading')
    await expect.element(line).toHaveTextContent('Stopped')
    expect(line.getByRole('link').query()).toBeNull()
  })

  it('puts the choice back on a refusal and says why, with a way to sign in again', async () => {
    await show(ready({ ...NONE, status: 'to_read' }))
    fetchSpy.mockResolvedValueOnce(answer(401, { error: 'signed_out' }))
    await userEvent.selectOptions(select, 'Finished')
    await expect.element(error).toHaveTextContent('Your session ended. Sign in')
    await expect.element(select).toHaveValue('to_read')
    await expect.element(page.getByTestId('book-status-sign-in')).toBeVisible()
    fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status: 'reading' }))
    await userEvent.selectOptions(select, 'Reading')
    await expect.element(select).toHaveValue('reading')
    expect(error.query()).toBeNull()
  })

  it('says so when the request never reaches the server', async () => {
    await show(ready(FINISHED))
    await userEvent.click(readAgain)
    await expect.element(error).toHaveTextContent('Couldn’t save your reading status. Try again.')
    await expect.element(select).toHaveValue('finished')
    expect(finish.forgetFinished).not.toHaveBeenCalled()
  })

  it('sends a choice made while another is on its way once that one is kept', async () => {
    await show(ready(NONE))
    const first = Promise.withResolvers<Response>()
    fetchSpy.mockReturnValueOnce(first.promise).mockResolvedValueOnce(answer(200, { ...NONE, status: 'reading' }))
    await userEvent.selectOptions(select, 'To read')
    await userEvent.selectOptions(select, 'Reading')
    await expect.element(select).toHaveValue('reading')
    expect(sent()).toHaveLength(1)
    first.resolve(answer(200, { ...NONE, status: 'to_read' }))
    await vi.waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).toEqual(['/account/reading-status', { book: SLUG, status: 'reading' }])
    await expect.element(select).toHaveValue('reading')
  })

  it('takes the page’s newer status when its data loads again, as after reaching the end of the book', async () => {
    await mountAt(`/library/novels/${SLUG}`, <Reloading />, { viewer: { username: 'ada' } })
    await expect.element(select).toHaveValue('')
    await userEvent.click(page.getByRole('button', { name: 'Load again' }))
    await expect.element(select).toHaveValue('finished')
    await expect.element(line).toHaveTextContent('Finished 3 Dec 2026')
    fetchSpy.mockResolvedValueOnce(answer(200, { ...NONE, status: 'to_read' }))
    await userEvent.selectOptions(select, 'To read')
    await expect.element(select).toHaveValue('to_read')
    await userEvent.click(page.getByRole('button', { name: 'Load the same again' }))
    await expect.element(select).toHaveValue('to_read')
  })
})

describe('the reading status in the pseudo-locale', () => {
  it('leaves no English in the menu, the finish line, Read again, or a refusal with its Sign in link', async () => {
    fetchSpy.mockResolvedValueOnce(answer(401, { error: 'signed_out' }))
    await mountAt(`/library/novels/${SLUG}`, <BookStatus slug={SLUG} status={ready({ ...FINISHED, reads: 3 })} />, {
      viewer: { username: 'ada' },
      locale: 'en-XA',
    })
    await userEvent.click(readAgain)
    await expect.element(page.getByTestId('book-status-sign-in')).toBeVisible()
    const date = new Date(THIRD).toLocaleDateString('en-XA', { day: 'numeric', month: 'short', year: 'numeric' })
    expect(untranslatedWords(visibleText(document.body), intlWords(date))).toEqual([])
  })

  it.each([
    [
      'stopped at a place',
      { status: 'did_not_finish', reads: 0, finishedAt: null, stopped: { label: 'Ch. 2 · p. 3', href: '/read/x' } },
    ],
    ['stopped', { status: 'did_not_finish', reads: 0, finishedAt: null, stopped: null }],
    ['reading again', { status: 'reading', reads: 1, finishedAt: THIRD, stopped: null }],
  ] satisfies [string, StatusView][])('leaves no English when %s', async (_state, view) => {
    await mountAt(`/library/novels/${SLUG}`, <BookStatus slug={SLUG} status={ready(view)} />, {
      viewer: { username: 'ada' },
      locale: 'en-XA',
    })
    await expect.element(line).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })

  it('leaves no English when the status can’t be loaded', async () => {
    await mountAt(`/library/novels/${SLUG}`, <BookStatus slug={SLUG} status={{ state: 'unavailable' }} />, {
      locale: 'en-XA',
    })
    await expect.element(page.getByTestId('book-status-unavailable')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
