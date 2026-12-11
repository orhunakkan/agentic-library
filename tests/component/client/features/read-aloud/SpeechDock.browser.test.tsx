import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import appCss from '~/client/styles/app.css?inline'
import { type TestLocale, untranslatedWords } from '../../../../support/client/i18n'
import {
  deviceVoice,
  readAloudDock as dock,
  type FakeSpeech,
  fakeSpeech,
  mountReadAloud as mountDock,
  playerText,
  readAloudSheet as sheet,
  startReading,
  startReadingIn,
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
/** The listening bookmarks load from a server function, which imports TanStack Start; this book has none. */
vi.mock('~/server/account-functions', () => ({
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
}))

beforeEach(() => {
  localStorage.clear()
  speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
})

const said = () => speech.current?.said ?? []

/** Lets the voice finish naming the chapter, which it says before the chapter's first sentence. */
async function pastIntro() {
  await vi.waitFor(() => expect(said().at(-1)).toBe('Chapter 1. History.'))
  speech.current?.finish()
  await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
}

describe('SpeechDock', () => {
  it('stays off the page until something is read aloud', async () => {
    await mountDock()
    await expect.element(dock).not.toBeInTheDocument()
  })

  it('shows the book, the page and the voice being read, and reads the chapter', async () => {
    await mountDock()
    await startReading()
    /** The book's title and what's playing are plain text in the summary button, with no role of their own. */
    await expect.element(dock.getByTestId('player-dock-title')).toHaveTextContent('Essays')
    await expect.element(dock.getByTestId('player-dock-subtitle')).toHaveTextContent('Ch. 1 · p. 1 · Device voice')
    await vi.waitFor(() => expect(said()).toEqual(['Chapter 1. History.']))
    speech.current?.finish()
    await vi.waitFor(() => expect(said()).toEqual(['Chapter 1. History.', 'One mind.']))
  })

  it('pauses and plays again', async () => {
    await mountDock()
    await startReading()
    await dock.getByRole('button', { name: 'Pause' }).click()
    await expect.element(dock.getByRole('button', { name: 'Play' })).toBeVisible()
    const before = said().length
    await dock.getByRole('button', { name: 'Play' }).click()
    await expect.element(dock.getByRole('button', { name: 'Pause' })).toBeVisible()
    await vi.waitFor(() => expect(said().length).toBeGreaterThan(before))
  })

  it('moves to the next and the previous sentence', async () => {
    await mountDock()
    await startReading()
    await pastIntro()
    await dock.getByRole('button', { name: 'Next sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Two minds.'))
    await dock.getByRole('button', { name: 'Previous sentence' }).click()
    await vi.waitFor(() => expect(said().at(-1)).toBe('One mind.'))
  })

  it('reads on to the next sentence when the voice has said one', async () => {
    await mountDock()
    await startReading()
    await pastIntro()
    speech.current?.finish()
    await vi.waitFor(() => expect(said().at(-1)).toBe('Two minds.'))
  })

  it('opens the sheet from the book’s summary, and comes back to the dock on Minimize', async () => {
    await mountDock()
    await startReading()
    await dock.getByRole('button', { name: /^Open player: / }).click()
    await expect.element(sheet).toBeVisible()
    await expect.element(dock).not.toBeInTheDocument()
    await sheet.getByRole('button', { name: 'Minimize' }).click()
    await expect.element(dock).toBeVisible()
    await expect.element(sheet).not.toBeInTheDocument()
  })

  it('closes the player', async () => {
    await mountDock()
    await startReading()
    await dock.getByRole('button', { name: 'Close player' }).click()
    await expect.element(dock).not.toBeInTheDocument()
  })

  it('offers to follow the voice to its page from elsewhere, and goes there', async () => {
    const router = await mountDock()
    await startReading()
    const follow = dock.getByRole('button', { name: 'Follow the voice' })
    await follow.click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/read/essays/history'))
    await expect.element(follow).not.toBeInTheDocument()
  })

  it('doesn’t offer to follow the voice on its own page while following it', async () => {
    await mountDock('/read/essays/history')
    await startReading()
    await expect.element(dock.getByRole('button', { name: 'Follow the voice' })).not.toBeInTheDocument()
  })

  it('says so, and closes, when the device has no voice in the book’s language', async () => {
    speech.current = fakeSpeech({ voices: [deviceVoice('Amélie', 'fr-FR')] })
    await mountDock()
    await page.getByRole('button', { name: 'Read aloud', exact: true }).click()
    await expect
      .element(page.getByRole('status').filter({ hasText: 'This device has no English voice.' }))
      .toBeVisible()
    await expect.element(dock).not.toBeInTheDocument()
    expect(said()).toEqual([])
  })

  it('names OpenAI as the voice reading when an OpenAI voice is', async () => {
    localStorage.setItem('read-aloud-voice', JSON.stringify({ en: 'openai:marin' }))
    speech.current = fakeSpeech({
      voices: [deviceVoice('Samantha')],
      keys: { state: 'ready', openai: ['marin'], endpoint: null },
    })
    await mountDock()
    await startReading()
    await expect.element(dock.getByTestId('player-dock-subtitle')).toHaveTextContent('Ch. 1 · p. 1 · OpenAI')
    expect(speech.current?.lastVoice()).toBe('Marin')
  })

  it('says it couldn’t reach the reader’s endpoint, and links to its section of the API keys page', async () => {
    localStorage.setItem('read-aloud-voice', JSON.stringify({ en: 'endpoint:af_heart' }))
    speech.current = fakeSpeech({
      voices: [deviceVoice('Samantha')],
      keys: { state: 'ready', openai: null, endpoint: { host: 'kokoro.example', voices: ['af_heart'] } },
    })
    await mountDock()
    await startReading()
    await expect.element(dock.getByTestId('player-dock-subtitle')).toHaveTextContent('Ch. 1 · p. 1 · Your endpoint')
    speech.current?.fail({ kind: 'cloud', code: 'unreachable', provider: 'compatible' })
    await expect
      .element(dock.getByTestId('speech-problem'))
      .toHaveTextContent(
        'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
      )
    await expect.element(dock.getByTestId('speech-api-keys')).toHaveAttribute('href', '/account/api-keys#compatible')
  })
})

describe('SpeechDock’s Highlight this sentence', () => {
  const signedIn = { viewer: { username: 'ada' } }
  const highlightButton = dock.getByRole('button', { name: 'Highlight this sentence' })
  const toast = page.getByTestId('toast')

  /** The highlight endpoint, answering each new highlight as saved. */
  function fakeHighlightPosts() {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_path, init) => {
      const body = JSON.parse(String(init?.body)) as { id: string; text: string }
      return Response.json({ highlight: { id: body.id, text: body.text } })
    })
  }
  const posted = (fetchSpy: ReturnType<typeof fakeHighlightPosts>) =>
    fetchSpy.mock.calls.map(([path, init]) => ({ path: String(path), body: JSON.parse(String(init?.body)) as unknown }))

  it('keeps the sentence being spoken as a highlight and names it, and a second press says it’s kept', async () => {
    const fetchSpy = fakeHighlightPosts()
    await mountDock('/library/emerson/essays', signedIn)
    await startReading()
    await pastIntro()
    await highlightButton.click()
    await expect.element(toast).toHaveTextContent('Highlighted: “One mind.”')
    expect(posted(fetchSpy)).toEqual([
      {
        path: '/account/highlights/new',
        body: {
          id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          book: 'essays',
          position: { chapter: 'history', page: 1 },
          start: 0,
          end: 9,
          text: 'One mind.',
          color: 'yellow',
        },
      },
    ])

    await highlightButton.click()
    await expect.element(toast).toHaveTextContent('This sentence is already highlighted.')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('is there but does nothing while the chapter’s title is said', async () => {
    const fetchSpy = fakeHighlightPosts()
    await mountDock('/library/emerson/essays', signedIn)
    await startReading()
    await vi.waitFor(() => expect(said()).toEqual(['Chapter 1. History.']))
    await expect.element(highlightButton).toHaveAttribute('aria-disabled', 'true')
    await expect.element(highlightButton).toHaveAttribute('title', 'Nothing to highlight yet')
    /** Playwright won't press a button marked disabled, so the press is forced, as a reader's tap isn't stopped. */
    await highlightButton.click({ force: true })
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect.element(toast).toBeEmptyDOMElement()
  })

  it('waits for the reader to highlight offline, as only the reader’s list can keep it for later', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await mountDock('/library/emerson/essays', signedIn)
    await startReading()
    await pastIntro()
    await expect.element(highlightButton).toHaveAttribute('aria-disabled', 'true')
    await expect.element(highlightButton).toHaveAttribute('title', 'Open the book in the reader to highlight offline')
  })

  it('fits a phone’s width beside the other buttons, leaving Bookmark to the sheet there', async () => {
    /** The other tests run without the app's CSS; this one needs it, for the dock's sizes and breakpoints. */
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    onTestFinished(() => style.remove())
    await page.viewport(360, 800)
    await mountDock('/library/emerson/essays', signedIn)
    await startReading()
    await expect.element(highlightButton).toBeVisible()
    await expect.element(dock.getByTestId('player-bookmark-moment')).not.toBeVisible()
    const region = dock.element() as HTMLElement
    expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth)
    const close = dock.getByRole('button', { name: 'Close player' }).element().getBoundingClientRect()
    expect(close.right).toBeLessThanOrEqual(360)
    const summary = dock
      .getByRole('button', { name: /^Open player: / })
      .element()
      .getBoundingClientRect()
    /** The room the summary had before the dock gained Highlight, with Follow the voice shown: 34 px at 360. */
    expect(summary.width).toBeGreaterThanOrEqual(34)
  })

  it('isn’t offered signed out', async () => {
    await mountDock('/library/emerson/essays', { viewer: null })
    await startReading()
    await pastIntro()
    await expect.element(highlightButton).not.toBeInTheDocument()
  })
})

/** The device's voice, accented as data is, so that only the player's own words can be plain English. */
const ACCENTED_VOICE = deviceVoice('Śàḿàńţĥà')

/**
 * Words the dock shows that stay as they are: Folio is a name.
 */
const NOT_THE_DOCKS = ['Folio']

/** Waits past the chapter's spoken title, which comes before its first sentence. */
async function pastTitle() {
  await vi.waitFor(() => expect(said()).toHaveLength(1))
  speech.current?.finish()
  await vi.waitFor(() => expect(said()).toHaveLength(2))
}

/** Sets the sleep timer from the sheet, then goes back to the dock. */
async function sleepIn15() {
  await page.getByTestId('player-open').click()
  await page.getByTestId('player-sleep').click()
  /** The choices run Off, 15 min, 30 min…: the second is 15 minutes. */
  await page.getByTestId('player-sleep-choice').nth(1).click()
  await page.getByTestId('player-minimize').click()
  await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
  await expect.element(page.getByTestId('player-sleep-badge')).toBeVisible()
}

/**
 * Every state the dock shows, toasts included, for its text in English and in the pseudo-locale: the root context to
 * mount with, how to set up speech, and how to reach the state once reading starts.
 */
const TEXT_STATES: [string, TestRouteContext, () => void, () => Promise<void>][] = [
  ['reading, away from the book’s page', {}, () => {}, async () => {}],
  ['signed in, while the chapter’s title is said', { viewer: { username: 'ada' } }, () => {}, async () => {}],
  [
    'signed in and offline',
    { viewer: { username: 'ada' } },
    () => void vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
    pastTitle,
  ],
  ['with the sleep timer on', {}, () => {}, sleepIn15],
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
      await page.getByTestId('player-open').click()
      await page.getByTestId('speech-next-chapter').click()
      await expect.element(page.getByTestId('speech-retry')).toBeVisible()
      await page.getByTestId('player-minimize').click()
      await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('speech-retry')).toBeVisible()
    },
  ],
]

/** With no voice in the book's language, the dock closes at once, and only the toast is left to say why. */
function withNoVoice() {
  speech.current = fakeSpeech({ voices: [deviceVoice('Àḿéĺĩé', 'fr-FR')], accented: true })
}

describe('SpeechDock’s text', () => {
  async function reach(locale: TestLocale, [, context, setUp, then]: (typeof TEXT_STATES)[number]) {
    speech.current = fakeSpeech({ voices: [ACCENTED_VOICE], accented: true })
    setUp()
    const fake = speech.current
    await mountDock('/library/emerson/essays', { ...context, locale })
    await startReadingIn(fake)
    await then()
  }

  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (...state) => {
    await reach('en', state)
    expect(playerText()).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (...state) => {
    await reach('en-XA', state)
    expect(untranslatedWords(playerText(), NOT_THE_DOCKS)).toEqual([])
  })

  it('reads in English as it did before translation: with no voice in the book’s language', async () => {
    withNoVoice()
    await mountDock('/library/emerson/essays', { locale: 'en' })
    await page.getByRole('button', { name: 'Read aloud', exact: true }).click()
    await expect.poll(() => page.getByTestId('toast').element().childElementCount).toBe(1)
    expect(playerText()).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale: with no voice in the book’s language', async () => {
    withNoVoice()
    await mountDock('/library/emerson/essays', { locale: 'en-XA' })
    await page.getByRole('button', { name: 'Read aloud', exact: true }).click()
    await expect.poll(() => page.getByTestId('toast').element().childElementCount).toBe(1)
    /** Intl has no data for the pseudo-locale, so it names the book's language in English. */
    expect(untranslatedWords(playerText(), ['English'])).toEqual([])
  })
})
