import '~/client/styles/app.css'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { AddToQueue } from '~/client/features/listen-queue/AddToQueue'
import { QueueShelf } from '~/client/features/listen-queue/QueueShelf'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { isObject } from '~/shared/lib/json-shape'
import type { QueueAnswer, QueueErrorAnswer, QueueItem, QueueState } from '~/shared/listen-queue/contract'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountAt } from '../../../../support/client/router'
import { accented } from '../../../../support/client/text-states'

/** The reader's queue, which the button's store loads through this server function. */
const server = vi.hoisted(() => ({ getListenQueue: vi.fn<() => Promise<QueueState>>() }))
vi.mock('~/server/account-functions', () => server)

const BOOK = 'moby-dick'
const MOBY: QueueItem = {
  book: BOOK,
  title: 'Moby-Dick',
  author: 'Herman Melville',
  kind: 'book',
  href: `/library/sea-stories/${BOOK}`,
}
const EMMA: QueueItem = { ...MOBY, book: 'emma', title: 'Emma', author: 'Jane Austen', href: '/library/a/emma' }

const answer = (status: number, body: QueueAnswer | QueueErrorAnswer) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchSpy: MockInstance<typeof fetch>

const sent = () =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body : null]
  })

const button = page.getByTestId('add-to-queue')

beforeEach(async () => {
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [EMMA] })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

const mountSignedIn = (element = <AddToQueue book={BOOK} />) =>
  mountAt(`/library/sea-stories/${BOOK}`, <ToastProvider>{element}</ToastProvider>, { viewer: { username: 'reader' } })

describe('AddToQueue', () => {
  it('adds the book to the queue, then shows it is in the queue', async () => {
    await mountSignedIn()
    await expect.element(button).toHaveTextContent('Add to queue')
    await expect.element(button).toHaveAttribute('aria-pressed', 'false')
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA, MOBY] }))
    await button.click()
    await expect.element(button).toHaveTextContent('In queue')
    await expect.element(button).toHaveAttribute('aria-pressed', 'true')
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'add', books: [BOOK], at: 'end' }]])
  })

  it('takes a queued book off the queue when pressed again', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [MOBY, EMMA] })
    await mountSignedIn()
    await expect.element(button).toHaveTextContent('In queue')
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [EMMA] }))
    await userEvent.keyboard('{Tab}')
    await userEvent.keyboard('{Enter}')
    await expect.element(button).toHaveTextContent('Add to queue')
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'remove', book: BOOK }]])
  })

  it('says why when the queue is full, and stays as it was', async () => {
    await mountSignedIn()
    await expect.element(button).toHaveTextContent('Add to queue')
    fetchSpy.mockResolvedValueOnce(answer(409, { error: 'full', max: 200 }))
    await button.click()
    await expect.element(page.getByText('Your queue is full (200)')).toBeVisible()
    await expect.element(button).toHaveAttribute('aria-pressed', 'false')
  })

  it('names the book to a screen reader as an icon button', async () => {
    await mountSignedIn(<AddToQueue book={BOOK} compact name="Moby-Dick" />)
    await expect.element(page.getByRole('button', { name: 'Add to queue Moby-Dick' })).toBeVisible()
  })

  it('is hidden when signed out, and when the queue can’t be read', async () => {
    await mountAt(`/library/sea-stories/${BOOK}`, <AddToQueue book={BOOK} />, { viewer: null })
    await expect.element(button).not.toBeInTheDocument()
    expect(server.getListenQueue).not.toHaveBeenCalled()
  })

  it('is hidden when the queue can’t be read', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'unavailable' })
    await mountSignedIn()
    await vi.waitFor(() => expect(server.getListenQueue).toHaveBeenCalled())
    await expect.element(button).not.toBeInTheDocument()
  })
})

describe('the queue buttons’ text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  const SHELF = '6f1c0000-0000-4000-8000-000000000001'

  interface TextState {
    queued: QueueItem[]
    element: (data: Data) => ReactElement
    /** The server's answer to the change the reader makes, if they make one. */
    answer?: () => Response
    press?: string
    ready: string
  }

  const STATES: [string, TextState][] = [
    ['not queued', { queued: [EMMA], element: () => <AddToQueue book={BOOK} />, ready: 'add-to-queue' }],
    ['queued', { queued: [MOBY], element: () => <AddToQueue book={BOOK} />, ready: 'add-to-queue' }],
    [
      'an icon button',
      {
        queued: [],
        element: (data) => <AddToQueue book={BOOK} compact name={data('Moby-Dick')} />,
        ready: 'add-to-queue',
      },
    ],
    [
      'a full queue',
      {
        queued: [EMMA],
        element: () => <AddToQueue book={BOOK} />,
        answer: () => answer(409, { error: 'full', max: 200 }),
        press: 'add-to-queue',
        ready: 'toast',
      },
    ],
    [
      'a shelf queued',
      {
        queued: [],
        element: () => <QueueShelf shelf={SHELF} className="" />,
        answer: () => answer(200, { items: [EMMA, MOBY] }),
        press: 'queue-shelf',
        ready: 'toast',
      },
    ],
    [
      'a shelf queued already',
      {
        queued: [EMMA],
        element: () => <QueueShelf shelf={SHELF} className="" />,
        answer: () => answer(200, { items: [EMMA] }),
        press: 'queue-shelf',
        ready: 'toast',
      },
    ],
    [
      'a shelf queued with one new book',
      {
        queued: [EMMA],
        element: () => <QueueShelf shelf={SHELF} className="" />,
        answer: () => answer(200, { items: [EMMA, MOBY] }),
        press: 'queue-shelf',
        ready: 'toast',
      },
    ],
  ]

  async function openState({ queued, element, answer: reply, press, ready }: TextState, data: Data, locale?: 'en-XA') {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: queued })
    const router = await mountAt(`/library/sea-stories/${BOOK}`, <ToastProvider>{element(data)}</ToastProvider>, {
      viewer: { username: 'reader' },
      ...(locale && { locale }),
    })
    if (press) {
      if (reply) fetchSpy.mockResolvedValueOnce(reply())
      await expect.element(page.getByTestId(press)).not.toHaveAttribute('aria-disabled')
      await userEvent.click(page.getByTestId(press))
    }
    await expect.element(page.getByTestId(ready)).toBeVisible()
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
