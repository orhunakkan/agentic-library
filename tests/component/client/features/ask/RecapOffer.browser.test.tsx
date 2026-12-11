import { useEffect, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { RecapOffer } from '~/client/features/ask/RecapOffer'
import { rememberReading, resetVisits } from '~/client/features/reader/continue-reading'
import type { ReaderView } from '~/shared/content/reader-view'
import { chapterFixture } from '../../../../fixtures/books'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { readerViewAt } from '../../../../support/client/reader-view'

/** The offer asks the account for the book's place and for the reader's Ask setup, both server functions. */
const account = vi.hoisted(() => ({ getReadingPlace: vi.fn(), getAskSetup: vi.fn() }))
vi.mock('~/server/account-functions', () => account)

const DAY = 24 * 60 * 60 * 1000
const SECOND_CHAPTER = readerViewAt(chapterFixture, '/read/essays/self-reliance')

/** The offer's status, which stays on the page empty while there is no offer. */
const offer = page.getByTestId('recap-offer')
const recapButton = page.getByTestId('recap-offer-go')
const notNow = page.getByTestId('recap-offer-dismiss')

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
}

/** This device's list of recent books as the page load finds it, with the essays last read at `at`. */
const readHereAt = (at: number | null) =>
  memoryStorage(
    at === null
      ? {}
      : {
          'recent-reading': JSON.stringify([
            {
              bookSlug: 'essays',
              bookTitle: 'Essays',
              chapterTitle: 'History',
              href: '/read/essays/history/2',
              at,
            },
          ]),
        },
  )

const readOnThisDevice = (daysAgo: number | null) => readHereAt(daysAgo === null ? null : Date.now() - daysAgo * DAY)

const setup = (overrides: Record<string, unknown> = {}) => ({
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-sonnet-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: false,
  keepAskHistory: false,
  ...overrides,
})

interface Options {
  view?: ReaderView
  signedIn?: boolean
  online?: boolean
  offline?: boolean
  embedded?: boolean
  storage?: Storage
  onRecap?: () => void
  locale?: TestLocale
}

/** The offer as the reader renders it, with the page remembered in an effect that runs after the offer's own. */
function Harness({ view, storage, ...props }: Required<Omit<Options, 'locale'>>) {
  useEffect(() => {
    rememberReading(view, storage)
  }, [view, storage])
  return <RecapOffer view={view} {...props} />
}

function show({
  view = SECOND_CHAPTER,
  signedIn = true,
  online = true,
  offline = false,
  embedded = false,
  storage = readOnThisDevice(8),
  onRecap = () => {},
  locale = 'en',
}: Options = {}) {
  return mount(
    <Harness
      view={view}
      signedIn={signedIn}
      online={online}
      offline={offline}
      embedded={embedded}
      storage={storage}
      onRecap={onRecap}
    />,
    { locale },
  )
}

/** The reader paging between `pages` with Next and Back, remembering each page as the reader does. */
function Pager({ pages, storage }: { pages: ReaderView[]; storage: Storage }) {
  const [at, setAt] = useState(0)
  const view = pages[at] ?? SECOND_CHAPTER
  useEffect(() => {
    rememberReading(view, storage)
  }, [view, storage])
  return (
    <>
      <button type="button" onClick={() => setAt((i) => i + 1)}>
        Next
      </button>
      <button type="button" onClick={() => setAt((i) => i - 1)}>
        Back
      </button>
      <RecapOffer view={view} signedIn online offline={false} embedded={false} onRecap={() => {}} />
    </>
  )
}

const LATER_PAGE = readerViewAt(chapterFixture, '/read/essays/history/3')

/** Lets the offer's requests settle, so a test that expects no offer isn't passing before it could show. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

beforeEach(() => {
  resetVisits()
  localStorage.removeItem('recap-offers')
  localStorage.removeItem('recap-dismissed:essays')
  account.getReadingPlace.mockReset().mockResolvedValue({ state: 'ready', place: null })
  account.getAskSetup.mockReset().mockResolvedValue(setup())
})

describe('RecapOffer', () => {
  it('offers a recap to a reader back after eight days, and Recap asks for it', async () => {
    const onRecap = vi.fn()
    show({ onRecap })
    await expect.element(offer).toHaveTextContent('You last read this a week ago. Want a recap of the story so far?')
    /** A screen reader hears whose key it uses and what it sends, not only the question. */
    const status = page.getByRole('status')
    await expect.element(status.getByTestId('recap-offer')).toBeVisible()
    await expect.element(status.getByText('Uses your Anthropic key, with the pages up to here.')).toBeVisible()
    expect(account.getReadingPlace).toHaveBeenCalledWith({ data: { book: 'essays' } })
    await expectNoAxeViolations()
    await recapButton.click()
    expect(onRecap).toHaveBeenCalledOnce()
    await expect.element(offer).toBeEmptyDOMElement()
  })

  it('names the reader’s endpoint when that is what Ask uses', async () => {
    account.getAskSetup.mockResolvedValue(setup({ provider: 'compatible', model: 'compatible' }))
    show({ storage: readOnThisDevice(20) })
    await expect.element(offer).toHaveTextContent('You last read this 20 days ago. Want a recap of the story so far?')
    await expect.element(page.getByText('Uses your endpoint, with the pages up to here.')).toBeVisible()
  })

  it('offers nothing after three days, and doesn’t ask the account', async () => {
    show({ storage: readOnThisDevice(3) })
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
    expect(account.getAskSetup).not.toHaveBeenCalled()
  })

  it('offers nothing to a reader without a key', async () => {
    account.getAskSetup.mockResolvedValue(setup({ hasKey: false }))
    show()
    await expect.poll(() => account.getAskSetup.mock.calls.length).toBe(1)
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
  })

  it.each([
    ['signed out', { signedIn: false }],
    ['offline', { online: false }],
    ['reading an offline copy', { offline: true }],
    ['embedded', { embedded: true }],
  ])('offers nothing to a reader %s, and asks the server nothing', async (_, options) => {
    show(options)
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
    expect(account.getAskSetup).not.toHaveBeenCalled()
  })

  it('hides on Not now, and stays hidden on a reload for the same break', async () => {
    const onRecap = vi.fn()
    const lastRead = Date.now() - 8 * DAY
    const first = show({ onRecap, storage: readHereAt(lastRead) })
    await expect.element(recapButton).toBeVisible()
    await notNow.click()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(onRecap).not.toHaveBeenCalled()
    first.unmount()

    /** A fresh page load in a browser that still has the same last read, as a second tab opened before this one. */
    resetVisits()
    show({ storage: readHereAt(lastRead) })
    /** The gap is still a week, so the account is asked again, and the dismissal stops it before the Ask setup. */
    await expect.poll(() => account.getReadingPlace.mock.calls.length).toBe(2)
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getAskSetup).toHaveBeenCalledOnce()
    expect(localStorage.getItem('recap-dismissed:essays')).toBe(String(lastRead))
  })

  it('goes when the reader turns the page, and doesn’t come back when they turn back', async () => {
    mount(<Pager pages={[SECOND_CHAPTER, LATER_PAGE]} storage={readOnThisDevice(8)} />)
    await expect.element(recapButton).toBeVisible()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect.element(offer).toBeEmptyDOMElement()
    await page.getByRole('button', { name: 'Back' }).click()
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
  })

  it('makes no offer when the reader has turned the page before the answers come', async () => {
    const { promise, resolve: answerSetup } = Promise.withResolvers()
    account.getAskSetup.mockReturnValue(promise)
    mount(<Pager pages={[SECOND_CHAPTER, LATER_PAGE]} storage={readOnThisDevice(8)} />)
    await expect.poll(() => account.getAskSetup.mock.calls.length).toBe(1)
    await page.getByRole('button', { name: 'Next' }).click()
    answerSetup(setup())
    await settle()
    await page.getByRole('button', { name: 'Back' }).click()
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
  })

  it('offers nothing when the account can’t say where the book was last read', async () => {
    account.getReadingPlace.mockRejectedValue(new TypeError('Failed to fetch'))
    show()
    await expect.poll(() => account.getReadingPlace.mock.calls.length).toBe(1)
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getAskSetup).not.toHaveBeenCalled()
  })

  it('asks nothing when it is taken off the page at once', async () => {
    show().unmount()
    await settle()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
  })

  it('offers again after the next break', async () => {
    localStorage.setItem('recap-dismissed:essays', String(Date.now() - 40 * DAY))
    show()
    await expect.element(recapButton).toBeVisible()
  })

  it('offers nothing when the account says another device read the book two days ago', async () => {
    account.getReadingPlace.mockResolvedValue({
      state: 'ready',
      place: {
        book: 'essays',
        bookTitle: 'Essays',
        chapterTitle: 'Self-Reliance',
        href: '/read/essays/self-reliance',
        label: 'Ch. 2',
        position: { chapter: 'self-reliance', page: 1 },
        at: Date.now() - 2 * DAY,
        device: 'Firefox on Linux',
      },
    })
    show()
    await expect.poll(() => account.getReadingPlace.mock.calls.length).toBe(1)
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getAskSetup).not.toHaveBeenCalled()
  })

  it('offers a recap from the account’s place when this device has never read the book', async () => {
    account.getReadingPlace.mockResolvedValue({
      state: 'ready',
      place: {
        book: 'essays',
        bookTitle: 'Essays',
        chapterTitle: 'History',
        href: '/read/essays/history',
        label: 'Ch. 1',
        position: { chapter: 'history', page: 1 },
        at: Date.now() - 15 * DAY,
        device: 'Firefox on Linux',
      },
    })
    show({ storage: readOnThisDevice(null) })
    await expect.element(offer).toHaveTextContent('You last read this 15 days ago. Want a recap of the story so far?')
  })

  it('offers nothing when offers are turned off, or the reader is still in the first pages', async () => {
    localStorage.setItem('recap-offers', 'off')
    const off = show()
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
    off.unmount()

    localStorage.removeItem('recap-offers')
    resetVisits()
    show({ view: readerViewAt(chapterFixture, '/read/essays/history/2') })
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
  })

  it('offers nothing on a later page of the same visit', async () => {
    const storage = readOnThisDevice(8)
    rememberReading(LATER_PAGE, storage)
    show({ storage })
    await settle()
    await expect.element(offer).toBeEmptyDOMElement()
    expect(account.getReadingPlace).not.toHaveBeenCalled()
  })
})

describe('the recap offer’s text', () => {
  /** Each length of break the offer names, on each provider's key. */
  const STATES: [string, { days: number; provider: string }][] = [
    ['a week away, on Anthropic', { days: 8, provider: 'anthropic' }],
    ['20 days away, on OpenAI', { days: 20, provider: 'openai' }],
    ['over a month away, on the reader’s endpoint', { days: 40, provider: 'compatible' }],
  ]

  const offered = async (locale: TestLocale, { days, provider }: { days: number; provider: string }) => {
    account.getAskSetup.mockResolvedValue(setup({ provider }))
    show({ storage: readOnThisDevice(days), locale })
    await expect.element(recapButton).toBeVisible()
  }

  it.each(STATES)('reads in English as it did before translation: %s', async (_state, at) => {
    await offered('en', at)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, at) => {
    await offered('en-XA', at)
    expect(untranslatedWords(visibleText(document.body), ['Anthropic', 'OpenAI'])).toEqual([])
  })
})
