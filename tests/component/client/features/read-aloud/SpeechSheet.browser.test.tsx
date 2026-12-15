import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { UP_NEXT_DELAY_MS } from '~/client/features/player/player'
import type { QueueItem, QueueState } from '~/shared/listen-queue/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords } from '../../../../support/client/i18n'
import {
  deviceVoice,
  readAloudDock as dock,
  type FakeSpeech,
  fakeSpeech,
  mountReadAloud,
  openSheet,
  openSheetIn,
  playerText,
  readAloudSheet as sheet,
} from '../../../../support/client/read-aloud'
import type { TestRouteContext } from '../../../../support/client/router'

/**
 * Real speech can't run in a test: audio, the Folio voice's Piper WASM and the browser's `speechSynthesis`. This is
 * the module that hands the player the browser's speakers and voices, so it alone is faked, with speakers that
 * record what they're asked to say. The player, the read-aloud controller and the components are the app's own.
 */
const speech = vi.hoisted(() => ({ current: null as FakeSpeech | null }))
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({
  browserReadAloud: () => () => speech.current?.parts ?? null,
}))
/**
 * The listening bookmarks and the listening queue load from server functions, which import TanStack Start; this book
 * has no bookmarks, and nothing is queued unless a test says so.
 */
const server = vi.hoisted(() => ({
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
  getListenQueue: vi.fn<() => Promise<QueueState>>(),
}))
vi.mock('~/server/account-functions', () => server)

beforeEach(async () => {
  localStorage.clear()
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
  speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
})

const said = () => speech.current?.said ?? []
const previousChapter = sheet.getByRole('button', { name: 'Previous chapter' })
const nextChapter = sheet.getByRole('button', { name: 'Next chapter' })
const speedMenu = page.getByRole('menu', { name: 'Speed' })
const deviceNote = 'Some device voices can’t go faster than 2×.'

describe('SpeechSheet', () => {
  it('shows the chapter being read, the time left in it and where in it the voice is', async () => {
    await mountReadAloud()
    await openSheet()
    /** The chapter number, time left and page are plain text in the sheet, with no role of their own. */
    await expect.element(sheet.getByText('Chapter 1', { exact: true })).toBeVisible()
    await expect.element(sheet.getByRole('button', { name: 'History' })).toBeVisible()
    await expect.element(sheet.getByTestId('speech-time-left')).toHaveTextContent('About 1 min left in this chapter')
    await expect.element(sheet.getByTestId('speech-page-label')).toHaveTextContent('Ch. 1 · p. 1')
    await expect
      .element(sheet.getByRole('slider', { name: 'Progress' }))
      .toHaveAttribute('aria-valuetext', '0% of the chapter')
  })

  it('pauses and plays again', async () => {
    await mountReadAloud()
    await openSheet()
    await sheet.getByRole('button', { name: 'Pause' }).click()
    await expect.element(sheet.getByRole('button', { name: 'Play' })).toBeVisible()
    await sheet.getByRole('button', { name: 'Play' }).click()
    await expect.element(sheet.getByRole('button', { name: 'Pause' })).toBeVisible()
  })

  it('moves between chapters, with no chapter before the first or after the last', async () => {
    await mountReadAloud()
    await openSheet()
    await expect.element(previousChapter).toBeDisabled()
    await nextChapter.click()
    await expect.element(sheet.getByRole('button', { name: 'Self-Reliance' })).toBeVisible()
    await expect.element(sheet.getByText('Chapter 2', { exact: true })).toBeVisible()
    await expect.element(nextChapter).toBeDisabled()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 2. Self-Reliance.'))
    await previousChapter.click()
    await expect.element(sheet.getByRole('button', { name: 'History' })).toBeVisible()
  })

  it('moves to the next and the previous sentence', async () => {
    await mountReadAloud()
    await openSheet()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 1. History.'))
    await sheet.getByRole('button', { name: 'Next sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
    await sheet.getByRole('button', { name: 'Next sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Two minds.'))
    await sheet.getByRole('button', { name: 'Previous sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
  })

  it('moves through the chapter with the progress slider', async () => {
    await mountReadAloud()
    await openSheet()
    const slider = sheet.getByRole('slider', { name: 'Progress' })
    ;(slider.element() as HTMLElement).focus()
    await userEvent.keyboard('{End}')
    /** The end of the chapter is its last sentence, which the slider then shows as how far in it starts. */
    await vi.waitFor(() => expect(said().at(-1)).toBe('Three.'))
    await expect.element(sheet.getByTestId('speech-page-label')).toHaveTextContent('Ch. 1 · p. 2')
    await expect.element(slider).not.toHaveAttribute('aria-valuetext', '0% of the chapter')
  })

  it('goes to the page being read from the chapter’s title, and minimizes', async () => {
    const router = await mountReadAloud()
    await openSheet()
    await sheet.getByRole('button', { name: 'History' }).click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/history'))
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(dock).toBeVisible()
  })

  it('minimizes to the dock on Escape', async () => {
    await mountReadAloud()
    await openSheet()
    await userEvent.keyboard('{Escape}')
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(dock).toBeVisible()
  })

  it('closes the player', async () => {
    await mountReadAloud()
    await openSheet()
    await sheet.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(dock).not.toBeInTheDocument()
  })

  it('reads at the speed chosen from the menu, up to 3×', async () => {
    await mountReadAloud()
    await openSheet()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 1. History.'))
    await sheet.getByRole('button', { name: 'Speed 1.0x' }).click()
    await speedMenu.getByRole('menuitemradio', { name: '3×' }).click()
    await expect.element(sheet.getByRole('button', { name: 'Speed 3.0x' })).toBeVisible()
    await vi.waitFor(() => expect(speech.current?.lastRate()).toBe(3))
    await sheet.getByRole('button', { name: 'Next sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
    expect(speech.current?.lastRate()).toBe(3)
    expect(localStorage.getItem('read-aloud-speed')).toBe('3')
  })

  it('starts at the speed chosen before the page was loaded again', async () => {
    localStorage.setItem('read-aloud-speed', '3')
    await mountReadAloud()
    await openSheet()
    await expect.element(sheet.getByRole('button', { name: 'Speed 3.0x' })).toBeVisible()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 1. History.'))
    expect(speech.current?.lastRate()).toBe(3)
    await sheet.getByRole('button', { name: 'Speed 3.0x' }).click()
    await expect.element(speedMenu.getByRole('menuitemradio', { name: '3×' })).toHaveAttribute('aria-checked', 'true')
  })

  it('warns that some device voices stop at 2×, offers 12 speeds for Folio and 10 for device, and shows 3× on device when 4× is stored', async () => {
    /** With a Folio voice on the device, read aloud starts in it. */
    speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')], folio: true, downloaded: ['en_GB-cori-medium'] })
    await mountReadAloud()
    await openSheet()
    await expect.element(sheet.getByTestId('voice-current')).toHaveTextContent('Cori')
    await sheet.getByRole('button', { name: /^Speed / }).click()
    await expect.poll(() => speedMenu.getByRole('menuitemradio').elements().length).toBe(12)
    expect(speedMenu.getByText(deviceNote).query()).toBeNull()
    await speedMenu.getByRole('menuitemradio', { name: '4×' }).click()
    await expect.element(sheet.getByRole('button', { name: 'Speed 4.0x' })).toBeVisible()
    await vi.waitFor(() => expect(speech.current?.lastRate()).toBe(4))
    await sheet.getByRole('button', { name: /^Voice/ }).click()
    await page
      .getByRole('menu', { name: 'Voice' })
      .getByRole('menuitemradio', { name: /^Samantha/ })
      .click()
    await expect.element(sheet.getByTestId('voice-current')).toHaveTextContent('Samantha')
    await expect.element(sheet.getByRole('button', { name: 'Speed 3.0x' })).toBeVisible()
    await vi.waitFor(() => expect(speech.current?.lastRate()).toBe(3))
    await sheet.getByRole('button', { name: /^Speed / }).click()
    await expect.poll(() => speedMenu.getByRole('menuitemradio').elements().length).toBe(10)
    await expect.element(speedMenu.getByRole('menuitemradio', { name: '3×' })).toHaveAttribute('aria-checked', 'true')
    await expect.element(speedMenu.getByText(deviceNote)).toBeVisible()
    await expect.element(speedMenu).toHaveAccessibleDescription(deviceNote)
    await userEvent.keyboard('{Escape}')
    await expect.element(speedMenu).not.toBeInTheDocument()
    await sheet.getByRole('button', { name: /^Voice/ }).click()
    await page.getByRole('menu', { name: 'Voice' }).getByRole('menuitemradio', { name: /^Cori/ }).click()
    await expect.element(sheet.getByRole('button', { name: 'Speed 4.0x' })).toBeVisible()
    await vi.waitFor(() => expect(speech.current?.lastRate()).toBe(4))
  })

  it('says the next part couldn’t be loaded, and tries again on Retry', async () => {
    const fake = fakeSpeech({ voices: [deviceVoice('Samantha')] })
    const fetchChapter = fake.parts.controller.fetchChapter
    let failing = true
    fake.parts.controller.fetchChapter = async (book, index) =>
      index === 1 && failing ? { ok: false, reason: 'failed' } : fetchChapter(book, index)
    speech.current = fake
    await mountReadAloud()
    await openSheet()
    await nextChapter.click()
    const problem = sheet.getByRole('status').filter({ hasText: 'Couldn’t load the next part of the book.' })
    await expect.element(problem).toBeVisible()
    failing = false
    await problem.getByRole('button', { name: 'Retry' }).click()
    await expect.element(sheet.getByRole('button', { name: 'Self-Reliance' })).toBeVisible()
    await expect.element(problem).not.toBeInTheDocument()
  })
})

describe('SpeechSheet’s Highlight pill', () => {
  const signedIn = { viewer: { username: 'ada' } }
  const highlightPill = sheet.getByRole('button', { name: 'Highlight this sentence' })
  const toast = page.getByTestId('toast')

  it('keeps the sentence the voice is paused on, and says so; a second press says it’s kept', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_path, init) => {
      const body = JSON.parse(String(init?.body)) as { id: string; text: string }
      return Response.json({ highlight: { id: body.id, text: body.text } })
    })
    await mountReadAloud('/library/emerson/essays', signedIn)
    await openSheet()
    await vi.waitFor(() => expect(said()).toEqual(['Chapter 1. History.']))
    await expect.element(highlightPill).toHaveAttribute('aria-disabled', 'true')
    speech.current?.finish()
    await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
    await sheet.getByRole('button', { name: 'Pause' }).click()
    await sheet.getByRole('button', { name: 'Next sentence' }).click()
    await expect.element(highlightPill).toHaveTextContent('Highlight')
    await highlightPill.click()
    await expect.element(toast).toHaveTextContent('Highlighted: “Two minds.”')
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toMatchObject({
      book: 'essays',
      start: 10,
      end: 20,
      text: 'Two minds.',
      color: 'yellow',
    })

    await highlightPill.click()
    await expect.element(toast).toHaveTextContent('This sentence is already highlighted.')
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it('isn’t offered signed out', async () => {
    await mountReadAloud('/library/emerson/essays', { viewer: null })
    await openSheet()
    await expect.element(sheet.getByRole('button', { name: 'Bookmark this moment' })).toBeVisible()
    await expect.element(highlightPill).not.toBeInTheDocument()
  })
})

describe('SpeechSheet: up next', () => {
  const WALDEN: QueueItem = {
    book: 'walden',
    title: 'Walden',
    author: 'Henry David Thoreau',
    kind: 'book',
    href: '/library/thoreau/walden',
  }
  const ESSAYS: QueueItem = { ...WALDEN, book: 'essays', title: 'Essays', author: 'Ralph Waldo Emerson' }
  const upNext = sheet.getByRole('region', { name: 'Up next' })
  const toast = page.getByTestId('toast')
  const posted = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.map(([input, init]) => [String(input), JSON.parse(String((init as RequestInit).body))])

  it('lists the queue in the sheet, and at the end of the book plays the queued one with a toast', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [WALDEN] })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ items: [] }))
    await mountReadAloud()
    await openSheet()
    await expect.element(upNext.getByText('Walden', { exact: true })).toBeVisible()
    await nextChapter.click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 2. Self-Reliance.'))
    speech.current?.finish()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Trust thyself.'))
    speech.current?.finish()
    await expect.element(toast, { timeout: UP_NEXT_DELAY_MS + 3000 }).toHaveTextContent('Up next: Walden')
    await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 1. History.'))
    expect(posted(fetchSpy)).toEqual([['/account/listen-queue', { intent: 'remove', book: 'walden' }]])
    /** Starting another book closes the sheet to the dock, as it always has; the queue is now empty. */
    await vi.waitFor(() => expect(listenQueue.getSnapshot().items).toEqual([]))
  })

  it('has no accessibility problems with the queue shown', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [WALDEN, ESSAYS] })
    await mountReadAloud()
    await openSheet()
    await expect.element(upNext.getByText('Walden', { exact: true })).toBeVisible()
    await expect.element(upNext.getByText('Essays', { exact: true })).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  it('cancels Clear’s question on Escape, leaving the sheet open', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [WALDEN] })
    await mountReadAloud()
    await openSheet()
    await upNext.getByTestId('up-next-clear').click()
    await expect.element(upNext.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(upNext.getByTestId('up-next-clear')).toHaveFocus()
    /** Past the sheet's closing slide, which would still show it for a moment had Escape closed it. */
    await new Promise((resolve) => setTimeout(resolve, 800))
    await expect.element(sheet).toBeVisible()
    await expect.element(dock.getByRole('button', { name: /^Open player: / })).not.toBeInTheDocument()
  })

  it('takes a queued book off the queue when the reader starts it by hand', async () => {
    server.getListenQueue.mockResolvedValue({ state: 'ready', items: [ESSAYS, WALDEN] })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ items: [WALDEN] }))
    await mountReadAloud()
    await vi.waitFor(() => expect(listenQueue.has('essays')).toBe(true))
    await openSheet()
    await vi.waitFor(() =>
      expect(posted(fetchSpy)).toEqual([['/account/listen-queue', { intent: 'remove', book: 'essays' }]]),
    )
    await expect.element(upNext.getByText('Essays', { exact: true })).not.toBeInTheDocument()
  })
})

/** The device's voice, accented as data is, so that only the player's own words can be plain English. */
const ACCENTED_VOICE = deviceVoice('Śàḿàńţĥà')

/**
 * "Ch" in the page's label is the reader's, translated where it's written; Folio is a name; and af_heart is the
 * endpoint's voice, as the endpoint names it.
 */
const NOT_THE_SHEETS = ['Ch', 'Folio', 'af', 'heart']

/** Opens one of the sheet's menus by its button's test id, and waits for it. */
async function openMenu(testId: string) {
  await page.getByTestId(testId).click()
  await expect.element(page.getByRole('menu')).toBeVisible()
}

/**
 * Every state the sheet shows, its menus included, for its text in English and in the pseudo-locale: the root context
 * to mount with, how to set up speech, and how to reach the state once the sheet is open.
 */
const TEXT_STATES: [string, TestRouteContext, () => void, () => Promise<void>][] = [
  ['reading, signed out', {}, () => {}, async () => {}],
  [
    'reading, signed in',
    { viewer: { username: 'ada' } },
    () => {},
    async () => {
      await expect.element(page.getByTestId('player-bookmarks-empty')).toBeVisible()
    },
  ],
  ['with the speed menu open', {}, () => {}, () => openMenu('player-speed')],
  ['with the sleep timer’s menu open', {}, () => {}, () => openMenu('player-sleep')],
  ['with the chapters menu open', {}, () => {}, () => openMenu('player-chapters')],
  [
    'with the sleep timer on',
    {},
    () => {},
    async () => {
      await openMenu('player-sleep')
      /** The choices run Off, 15 min, 30 min…: the last is the end of the chapter. */
      await page.getByTestId('player-sleep-choice').last().click()
      await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
    },
  ],
  [
    'when the next part can’t be loaded',
    {},
    () => {
      const fake = fakeSpeech({ voices: [ACCENTED_VOICE], accented: true })
      const fetchChapter = fake.parts.controller.fetchChapter
      fake.parts.controller.fetchChapter = async (book, index) =>
        index === 1 ? { ok: false, reason: 'failed' } : fetchChapter(book, index)
      speech.current = fake
    },
    async () => {
      await page.getByTestId('speech-next-chapter').click()
      await expect.element(page.getByTestId('speech-retry')).toBeVisible()
    },
  ],
  [
    'when the reader’s endpoint can’t be reached',
    {},
    () => {
      localStorage.setItem('read-aloud-voice', JSON.stringify({ en: 'endpoint:af_heart' }))
      speech.current = fakeSpeech({
        voices: [ACCENTED_VOICE],
        keys: { state: 'ready', openai: null, endpoint: { host: 'ķőķőŕő.éxàḿƥĺé', voices: ['af_heart'] } },
        accented: true,
      })
    },
    async () => {
      speech.current?.fail({ kind: 'cloud', code: 'unreachable', provider: 'compatible' })
      await expect.element(page.getByTestId('speech-api-keys')).toBeVisible()
    },
  ],
]

describe('SpeechSheet’s text', () => {
  async function reach(locale: TestLocale, [, context, setUp, then]: (typeof TEXT_STATES)[number]) {
    speech.current = fakeSpeech({ voices: [ACCENTED_VOICE], accented: true })
    setUp()
    const fake = speech.current
    await mountReadAloud('/library/emerson/essays', { ...context, locale })
    await openSheetIn(fake)
    await then()
  }

  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (...state) => {
    await reach('en', state)
    expect(playerText()).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (...state) => {
    await reach('en-XA', state)
    expect(untranslatedWords(playerText(), NOT_THE_SHEETS)).toEqual([])
  })
})
