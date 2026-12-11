import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { type Locator, page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { UpNext } from '~/client/features/listen-queue/UpNext'
import { AUTOPLAY_KEY } from '~/client/features/listen-queue/up-next'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'
import { isObject } from '~/shared/lib/json-shape'
import type { QueueAnswer, QueueErrorAnswer, QueueItem, QueueState } from '~/shared/listen-queue/contract'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { deviceVoice, type FakeSpeech, fakeSpeech, readAloudDock } from '../../../../support/client/read-aloud'
import { mountAt, type TestRouteContext } from '../../../../support/client/router'
import { accented } from '../../../../support/client/text-states'

/** Real speech can't run in a test, so the module handing the player the browser's speakers is faked. */
const speech = vi.hoisted(() => ({ current: null as FakeSpeech | null }))
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({
  browserReadAloud: () => () => speech.current?.parts ?? null,
}))
const server = vi.hoisted(() => ({
  getListenQueue: vi.fn<() => Promise<QueueState>>(),
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
}))
vi.mock('~/server/account-functions', () => server)

const item = (book: string, title: string, author: string): QueueItem => ({
  book,
  title,
  author,
  kind: 'book',
  href: `/library/s/${book}`,
})
const EMMA = item('emma', 'Emma', 'Jane Austen')
const WALDEN = item('walden', 'Walden', 'Henry David Thoreau')
const ESSAYS = item('essays', 'Essays', 'Ralph Waldo Emerson')

const answer = (status: number, body: QueueAnswer | QueueErrorAnswer) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchSpy: MockInstance<typeof fetch>

const sent = () =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body : null]
  })

beforeEach(async () => {
  localStorage.clear()
  await listenQueue.start(false)
  speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [EMMA, WALDEN, ESSAYS] })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const mountUpNext = (context: TestRouteContext = { viewer: { username: 'reader' } }) =>
  mountAt(
    '/library',
    <ToastProvider>
      <PlayerProvider>
        <UpNext />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
    context,
  )

const section = page.getByRole('region', { name: 'Up next' })
const rows = () =>
  page
    .getByTestId('up-next-item')
    .elements()
    .map((row) => row.getAttribute('data-key'))
const row = (book: QueueItem) => section.getByRole('listitem').filter({ hasText: book.title })
const autoplay = page.getByRole('switch', { name: 'Play the next one when a book ends' })

describe('UpNext', () => {
  it('lists the queue in order, each with its title and author', async () => {
    await mountUpNext()
    await expect.element(section.getByRole('heading', { name: 'Up next' })).toBeVisible()
    await expect.element(row(EMMA).getByText('Emma', { exact: true })).toBeVisible()
    await expect.element(row(EMMA).getByText('Jane Austen', { exact: true })).toBeVisible()
    expect(rows()).toEqual(['emma', 'walden', 'essays'])
  })

  it('moves a book up and down, keeping focus on it, with no Move up for the first or Move down for the last', async () => {
    await mountUpNext()
    await expect.element(row(WALDEN)).toBeVisible()
    await expect.element(row(EMMA).getByRole('button', { name: 'Move up Emma' })).toBeDisabled()
    await expect.element(row(ESSAYS).getByRole('button', { name: 'Move down Essays' })).toBeDisabled()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [WALDEN, EMMA, ESSAYS] }))
    await row(WALDEN).getByTestId('up-next-up').click()
    await vi.waitFor(() => expect(rows()).toEqual(['walden', 'emma', 'essays']))
    expect(sent().at(-1)).toEqual(['/account/listen-queue', { intent: 'order', books: ['walden', 'emma', 'essays'] }])
    /** At the top, Move up is off, so focus goes to Move down. */
    await expect.element(row(WALDEN).getByRole('button', { name: 'Move down Walden' })).toHaveFocus()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA, WALDEN, ESSAYS] }))
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(rows()).toEqual(['emma', 'walden', 'essays']))
    await expect.element(row(WALDEN).getByRole('button', { name: 'Move down Walden' })).toHaveFocus()
    await expect.element(section.getByRole('status')).toHaveTextContent('Walden moved to 2 of 3')
  })

  it('removes one book', async () => {
    await mountUpNext()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA, ESSAYS] }))
    await row(WALDEN).getByRole('button', { name: 'Remove Walden' }).click()
    await vi.waitFor(() => expect(rows()).toEqual(['emma', 'essays']))
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'remove', book: 'walden' }]])
  })

  it('keeps focus in the list when a book is removed, on the next one, or the one before at the end, and says so', async () => {
    await mountUpNext()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA, ESSAYS] }))
    await row(WALDEN).getByRole('button', { name: 'Remove Walden' }).click()
    await expect.element(row(ESSAYS).getByRole('button', { name: 'Remove Essays' })).toHaveFocus()
    await expect.element(section.getByRole('status')).toHaveTextContent('Walden removed')
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA] }))
    await userEvent.keyboard('{Enter}')
    await expect.element(row(EMMA).getByRole('button', { name: 'Remove Emma' })).toHaveFocus()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [] }))
    await userEvent.keyboard('{Enter}')
    await expect.element(section.getByRole('heading', { name: 'Up next' })).toHaveFocus()
  })

  it('asks in a group named by its question, which Escape cancels, and keeps focus once cleared', async () => {
    await mountUpNext()
    await section.getByTestId('up-next-clear').click()
    const ask = section.getByRole('group', { name: 'Clear all 3 from your queue?' })
    await expect.element(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(ask).not.toBeInTheDocument()
    await expect.element(section.getByTestId('up-next-clear')).toHaveFocus()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [] }))
    await section.getByTestId('up-next-clear').click()
    await ask.getByRole('button', { name: 'Clear queue' }).click()
    await expect.element(section.getByRole('heading', { name: 'Up next' })).toHaveFocus()
  })

  it('asks before clearing, and Cancel keeps the queue', async () => {
    await mountUpNext()
    await section.getByTestId('up-next-clear').click()
    await expect.element(section.getByText('Clear all 3 from your queue?')).toBeVisible()
    await section.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(section.getByTestId('up-next-clear')).toHaveFocus()
    expect(sent()).toEqual([])
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [] }))
    await section.getByTestId('up-next-clear').click()
    await section.getByRole('button', { name: 'Clear queue' }).click()
    await expect.element(section.getByText('Nothing queued. Add books and articles with Add to queue.')).toBeVisible()
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'clear' }]])
  })

  it('plays a book now, taking it off the queue', async () => {
    await mountUpNext()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA, WALDEN] }))
    await row(ESSAYS).getByRole('button', { name: 'Play Essays now' }).click()
    await expect.element(readAloudDock).toBeVisible()
    await vi.waitFor(() => expect(speech.current?.said.at(-1)).toBe('Chapter 1. History.'))
    await vi.waitFor(() => expect(rows()).toEqual(['emma', 'walden']))
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'remove', book: 'essays' }]])
  })

  it('has autoplay on by default, and keeps it off on this device once turned off', async () => {
    await mountUpNext()
    await expect.element(autoplay).toHaveAttribute('aria-checked', 'true')
    await autoplay.click()
    await expect.element(autoplay).toHaveAttribute('aria-checked', 'false')
    expect(localStorage.getItem(AUTOPLAY_KEY)).toBe('off')
  })

  it('says when nothing is queued', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
    await mountUpNext()
    await expect.element(section.getByText('Nothing queued. Add books and articles with Add to queue.')).toBeVisible()
    expect(section.getByTestId('up-next-clear').query()).toBeNull()
  })

  it('says when the queue can’t be read', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'unavailable' })
    await mountUpNext()
    await expect.element(section.getByText('Your queue couldn’t be loaded.')).toBeVisible()
  })

  it('isn’t shown when signed out', async () => {
    await mountUpNext({ viewer: null })
    await expect.element(page.getByTestId('up-next')).not.toBeInTheDocument()
  })
})

describe('Up next’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  const queue = (data: Data) =>
    [EMMA, WALDEN, ESSAYS].map((queued) => ({ ...queued, title: data(queued.title), author: data(queued.author) }))

  /** What shows once the state is on the page: an element by its test id, or a locator. */
  type Ready = string | Locator

  const STATES: [
    string,
    { load: (data: Data) => Promise<QueueState>; act?: (data: Data) => Promise<void>; ready: Ready },
  ][] = [
    ['a queue', { load: async (data) => ({ state: 'ready', items: queue(data) }), ready: 'up-next-item' }],
    [
      'a book moved',
      {
        load: async (data) => ({ state: 'ready', items: queue(data) }),
        act: async (data) => {
          const [emma, walden, essays] = queue(data)
          fetchSpy.mockImplementation(async () =>
            answer(200, { items: [walden, emma, essays].filter((i) => i !== undefined) }),
          )
          await userEvent.click(page.getByTestId('up-next-down').first())
        },
        ready: 'up-next-item',
      },
    ],
    [
      'asking to clear it',
      {
        load: async (data) => ({ state: 'ready', items: queue(data) }),
        act: () => userEvent.click(page.getByTestId('up-next-clear')),
        ready: 'up-next-clear-confirm',
      },
    ],
    ['an empty queue', { load: async () => ({ state: 'ready', items: [] }), ready: 'up-next-empty' }],
    [
      'a queue that can’t be read',
      { load: async () => ({ state: 'unavailable' }), ready: page.getByTestId('up-next').getByRole('button') },
    ],
  ]

  async function openState({ load, act, ready }: (typeof STATES)[number][1], data: Data, locale?: 'en-XA') {
    const state = await load(data)
    server.getListenQueue.mockResolvedValue(state)
    const router = await mountAt(
      '/library',
      <ToastProvider>
        <PlayerProvider>
          <UpNext />
        </PlayerProvider>
      </ToastProvider>,
      { viewer: { username: 'reader' }, ...(locale && { locale }) },
    )
    await act?.(data)
    await expect.element((typeof ready === 'string' ? page.getByTestId(ready) : ready).first()).toBeVisible()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    await openState(state, accented, 'en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
