import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import appCss from '~/client/styles/app.css?inline'
import {
  deviceVoice,
  readAloudDock as dock,
  type FakeSpeech,
  fakeSpeech,
  mountReadAloud as mountDock,
  readAloudSheet as sheet,
  startReading,
} from '../../../../support/client/read-aloud'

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
