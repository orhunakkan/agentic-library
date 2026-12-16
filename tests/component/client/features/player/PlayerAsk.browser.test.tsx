import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { holdThread } from '~/client/features/ask/thread-claims'
import { clearUnsavedThreads, loadThread, saveThread } from '~/client/features/ask/thread-store'
import { forgetNarration } from '~/client/features/player/narration'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import type { PlayerApi } from '~/client/features/player/player-context'
import type { AskSetup } from '~/server/ask/setup'
import type { AskEvent } from '~/shared/ask/events'
import type { ListeningAskState } from '~/shared/audiobooks/listening-place'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import '~/client/styles/app.css'
import { BOOK_ID, EBOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { useForcedColors } from '../../../../support/client/forced-colors'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { playAtOnce } from '../../../../support/client/player'
import { mountAt, type TestRouteContext } from '../../../../support/client/router'

const server = vi.hoisted(() => ({
  getListeningAsk:
    vi.fn<(input: { data: { id: string; episode: string; positionMs: number } }) => Promise<ListeningAskState>>(),
  getAskSetup: vi.fn<() => Promise<AskSetup>>(),
}))
vi.mock('~/server/account-functions', () => ({
  ...server,
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
  getOverlayClips: vi.fn(async () => ({ state: 'none' })),
  getSpeechVoices: vi.fn(),
}))
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const CLAUDE: AskSetup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: true,
  keepAskHistory: false,
}
const EBOOK = privateBookSlug(EBOOK_ID)
const READY: ListeningAskState = { state: 'ready', basis: 'sentence', conversation: EBOOK, language: 'en' }
const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

let played: string[]
/** The player as the last render had it, to drive it as a lock screen would and to see where it is. */
let player: PlayerApi
let asked: Record<string, unknown>[]
let answers: AskEvent[]

/** Wide enough for the dock to show the button, which phones have in the sheet alone. */
beforeEach(async () => {
  await page.viewport(1280, 800)
  localStorage.clear()
  clearUnsavedThreads(localStorage)
  forgetNarration()
  played = playAtOnce()
  asked = []
  answers = [
    { type: 'text', text: 'Marlow is the captain.' },
    { type: 'done', stop: 'end_turn' },
  ]
  server.getListeningAsk.mockReset().mockResolvedValue(READY)
  server.getAskSetup.mockReset().mockResolvedValue(CLAUDE)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/ask')) throw new TypeError(`Unexpected request: ${String(url)}`)
    asked.push({ url: String(url), ...(JSON.parse(String(init?.body)) as object) })
    return new Response(answers.map((event) => `${JSON.stringify(event)}\n`).join(''))
  })
})

function Start({ audio }: { audio: AudiobookPlayer }) {
  player = usePlayer()
  return (
    <button type="button" onClick={() => player.playAt(audio.book, audio.episodes, '2', 245_000)}>
      Start
    </button>
  )
}

/** Plays the audiobook from 4:05 in its second chapter, and opens the sheet when asked. */
async function listening({
  sheet = false,
  context = SIGNED_IN,
  audio = privateAudiobook().player,
}: {
  sheet?: boolean
  context?: TestRouteContext
  audio?: AudiobookPlayer
} = {}) {
  const router = await mountAt(
    '/account/books/x',
    <ToastProvider>
      <PlayerProvider signedIn={Boolean(context.viewer)}>
        <Start audio={audio} />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
    context,
  )
  await page.getByRole('button', { name: 'Start' }).click()
  await expect.element(page.getByTestId('player-dock')).toBeVisible()
  if (sheet) {
    await page.getByTestId('player-open').click()
    await expect.element(page.getByTestId('player-sheet')).toBeVisible()
    await expect.element(page.getByTestId('player-dock')).not.toBeInTheDocument()
  }
  return router
}

const askButton = page.getByTestId('player-ask')
const drawer = page.getByRole('dialog', { name: 'Ask this book' })
const box = drawer.getByRole('textbox')

async function openAsk() {
  await askButton.click()
  await expect.element(drawer).toBeVisible()
}

async function openReady() {
  await openAsk()
  await expect.element(drawer.getByTestId('ask-model')).toBeVisible()
  await expect.element(box).toHaveFocus()
}

const closed = () => expect.element(page.getByTestId('player-ask-sheet')).not.toBeInTheDocument()

describe('Ask in the audiobook player', () => {
  it.each([false, true])('opens at the place being heard, with the sheet open: %s', async (sheet) => {
    await listening({ sheet })
    await openReady()
    expect(server.getListeningAsk).toHaveBeenCalledWith({ data: { id: BOOK_ID, episode: '2', positionMs: 245_000 } })
    await expect.element(drawer.getByTestId('ask-scope')).toHaveTextContent('Using the book up to 4:05 in chapter 2')
    await userEvent.keyboard('Who is Marlow?{Enter}')
    await expect.element(drawer.getByText('Marlow is the captain.')).toBeVisible()
    expect(asked).toEqual([
      {
        url: `/account/books/${BOOK_ID}/ask`,
        episode: '2',
        positionMs: 245_000,
        question: 'Who is Marlow?',
        history: [],
      },
    ])
    expect(loadThread(localStorage, EBOOK).turns).toHaveLength(2)
  })

  it('asks what was just said at the place as it is when asked, not when Ask opened', async () => {
    await listening()
    await openReady()
    player.seek(300_000)
    await expect.element(drawer.getByTestId('ask-scope')).toHaveTextContent('Using the book up to 5:00 in chapter 2')
    await drawer.getByRole('button', { name: 'What was just said?' }).click()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toMatchObject({ positionMs: 300_000, action: 'explain' })
  })

  it('calls an estimate one, and reads the place again in another chapter', async () => {
    await listening()
    server.getListeningAsk.mockResolvedValue({ ...READY, basis: 'chapter' })
    await openReady()
    const scope = drawer.getByTestId('ask-scope')
    await expect.element(scope).toHaveTextContent('Using the book up to 4:05 in chapter 2 (about)')
    server.getListeningAsk.mockResolvedValue(READY)
    player.prev()
    await expect.element(scope).toHaveTextContent('Using the book up to 0:00 in chapter 1')
    expect(server.getListeningAsk).toHaveBeenLastCalledWith({ data: { id: BOOK_ID, episode: '1', positionMs: 0 } })
  })

  it('keeps a conversation’s tutor mode, and says so', async () => {
    saveThread(localStorage, EBOOK, { v: 1, wholeBook: true, tutor: true, turns: [] })
    await listening()
    await openReady()
    await expect
      .element(drawer.getByTestId('ask-scope'))
      .toHaveTextContent('Using the book up to 4:05 in chapter 2. Tutor mode: Ask answers with questions.')
    await userEvent.keyboard('Why?{Enter}')
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toMatchObject({ tutor: true })
    expect(asked[0]).not.toHaveProperty('wholeBook')
  })
})

describe('the book while Ask is open', () => {
  it('pauses, and plays on when Ask closes', async () => {
    await listening()
    expect(player.playing).toBe(true)
    await openReady()
    expect(player.playing).toBe(false)
    const before = played.length
    await drawer.getByTestId('ask-close').click()
    await expect.poll(() => player.playing).toBe(true)
    expect(played).toHaveLength(before + 1)
    expect(player.positionMs).toBe(245_000)
    await closed()
  })

  it('stays paused when it was paused before', async () => {
    await listening()
    player.pause()
    await expect.poll(() => player.playing).toBe(false)
    await openReady()
    await drawer.getByTestId('ask-close').click()
    await closed()
    expect(player.playing).toBe(false)
  })

  it('leaves the book as the listener left it from the lock screen', async () => {
    await listening()
    await openReady()
    player.resume()
    await expect.poll(() => player.playing).toBe(true)
    player.pause()
    await expect.poll(() => player.playing).toBe(false)
    await drawer.getByTestId('ask-close').click()
    await closed()
    expect(player.playing).toBe(false)
  })

  it('closes with the player, and doesn’t open by itself for the next book', async () => {
    const audio = privateAudiobook().player
    await listening({ audio })
    await openReady()
    player.close()
    await closed()
    player.play(audio.book, audio.episodes, '1')
    await expect.element(page.getByTestId('player-dock')).toBeVisible()
    expect(page.getByTestId('player-ask-sheet').query()).toBeNull()
  })
})

describe('Ask when there is nothing to answer from', () => {
  it('says how to get the audiobook’s words, sending nothing', async () => {
    const router = await listening({ sheet: true })
    server.getListeningAsk.mockResolvedValue({ state: 'no_text', paired: false })
    await openAsk()
    await expect
      .element(drawer.getByTestId('player-ask-no-text'))
      .toMatchTextContent('Folio needs this audiobook’s words')
    await expect
      .element(drawer.getByRole('link', { name: 'Pair an ebook' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}#pair-title`)
    await expectNoAxeViolations(document.body)
    await drawer.getByRole('link', { name: 'Transcribe it' }).click()
    await closed()
    await expect.poll(() => router.state.location.href).toBe(`/account/books/${BOOK_ID}#transcript`)
    await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it('leads to matching the chapters of an ebook that has none matched', async () => {
    await listening()
    server.getListeningAsk.mockResolvedValue({ state: 'no_text', paired: true })
    await openAsk()
    await expect.element(drawer.getByTestId('player-ask-no-text')).toMatchTextContent('none of its chapters is matched')
    await expect
      .element(drawer.getByRole('link', { name: 'Match chapters' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}?edit=chapters#chapter-map-edit`)
  })

  it('says how far a transcript has got, and to listen further when it’s too early', async () => {
    await listening()
    server.getListeningAsk.mockResolvedValue({ state: 'transcribing', done: 3, pieces: 12 })
    await openAsk()
    await expect.element(drawer.getByTestId('player-ask-transcribing')).toMatchTextContent('done 3 of 12 parts')
    server.getListeningAsk.mockResolvedValue({ state: 'too_early' })
    player.prev()
    await expect.element(drawer.getByTestId('player-ask-too-early')).toMatchTextContent('Listen a little further')
  })

  it('offers to try again when the place can’t be found', async () => {
    await listening()
    server.getListeningAsk.mockRejectedValueOnce(new Error('network'))
    await openAsk()
    await drawer.getByRole('button', { name: 'Try again' }).click()
    await expect.element(box).toHaveFocus()
  })

  it('leads to sign in again when the session has ended', async () => {
    await listening()
    server.getListeningAsk.mockResolvedValue({ state: 'signed_out' })
    await openAsk()
    await expect
      .element(drawer.getByRole('link', { name: 'Sign in' }))
      .toHaveAttribute('href', '/login?next=%2Faccount%2Fbooks%2Fx')
  })
})

describe('following a citation from the player', () => {
  const answerCiting = (pageHref: string, label: string) => {
    answers = [
      { type: 'text', text: 'It was said.' },
      { type: 'citation', pageHref, label, citedText: 'x' },
      { type: 'done', stop: 'end_turn' },
    ]
  }

  it('plays a time in the transcript, and closes only Ask', async () => {
    answerCiting(`/account/books/${BOOK_ID}?listen=1&at=120`, 'Ch. 1 · 2:00')
    const router = await listening({ sheet: true })
    await openReady()
    await userEvent.keyboard('Who?{Enter}')
    await drawer.getByRole('link', { name: 'Source: Ch. 1 · 2:00' }).click()
    await closed()
    expect(player).toMatchObject({ playing: true, positionMs: 120_000, current: { id: '1' } })
    expect(router.state.location.pathname).toBe('/account/books/x')
    await expect.element(page.getByTestId('player-sheet')).toBeVisible()
  })

  it('opens a page of the ebook, closing Ask and the sheet', async () => {
    answerCiting(`/read/${EBOOK}/one`, 'Ch. 1 · p. 1')
    const router = await listening({ sheet: true })
    await openReady()
    await userEvent.keyboard('Who?{Enter}')
    await drawer.getByRole('link', { name: 'Source: Ch. 1 · p. 1' }).click()
    await expect.poll(() => router.state.location.pathname).toBe(`/read/${EBOOK}/one`)
    await closed()
    await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
  })
})

describe('leaving for another page', () => {
  it('closes Ask and the sheet when a link of the panel leads away', async () => {
    const router = await listening({ sheet: true })
    await openReady()
    await drawer.getByTestId('ask-model').click()
    await expect.poll(() => router.state.location.pathname).toBe('/account/api-keys')
    await closed()
    await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
  })

  it('stays as it is when a citation is opened in a new tab', async () => {
    answers = [
      { type: 'text', text: 'It was said.' },
      { type: 'citation', pageHref: `/read/${EBOOK}/one`, label: 'Ch. 1 · p. 1', citedText: 'x' },
      { type: 'done', stop: 'end_turn' },
    ]
    await listening()
    await openReady()
    await userEvent.keyboard('Who?{Enter}')
    const cited = drawer.getByRole('link', { name: 'Source: Ch. 1 · p. 1' })
    await expect.element(cited).toBeVisible()
    /** The browser's own new tab is stopped, as a test has nothing to open one for. */
    cited.element().addEventListener('click', (event) => event.preventDefault(), { capture: true, once: true })
    cited.element().dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))
    await expect.element(drawer).toBeVisible()
    expect(player.playing).toBe(false)
  })
})

describe('Ask by keyboard', () => {
  it('gives Escape and Space to Ask, not to the sheet behind, and focus back to its button', async () => {
    await listening({ sheet: true })
    await openReady()
    const before = played.length
    await userEvent.keyboard('a b')
    await expect.element(box).toHaveValue('a b')
    expect(played).toHaveLength(before)
    await userEvent.keyboard('{Escape}')
    await closed()
    await expect.element(page.getByTestId('player-sheet')).toBeVisible()
    await expect.element(askButton).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
  })

  it('doesn’t play the book when Space is pressed on the text of the drawer', async () => {
    await listening({ sheet: true })
    await openReady()
    const sheet = page.getByTestId('player-ask-sheet').element() as HTMLElement
    sheet.tabIndex = -1
    sheet.focus()
    const before = played.length
    await userEvent.keyboard(' ')
    expect(played).toHaveLength(before)
  })
})

describe('who the button is for', () => {
  it('is left out signed out, and for the library’s own audiobooks', async () => {
    await listening({ context: { viewer: null } })
    expect(askButton.query()).toBeNull()
  })

  it('is left out for a book of the library', async () => {
    const own = privateAudiobook().player
    await listening({ audio: { ...own, book: { ...own.book, slug: 'pride-and-prejudice' } } })
    expect(askButton.query()).toBeNull()
  })

  it('says why it is off without a connection, and opens nothing', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await listening()
    await expect.element(askButton).toHaveAttribute('aria-disabled', 'true')
    await expect.element(askButton).toHaveAttribute('title', 'Ask needs a connection')
    ;(askButton.element() as HTMLButtonElement).click()
    expect(page.getByTestId('player-ask-sheet').query()).toBeNull()
    expect(player.playing).toBe(true)
  })

  it('is hidden in the dock on a phone, and in the sheet there', async () => {
    await page.viewport(390, 800)
    await listening()
    await expect.element(askButton).not.toBeVisible()
    await page.getByTestId('player-open').click()
    await expect.element(page.getByTestId('player-sheet').getByTestId('player-ask')).toBeVisible()
  })
})

describe('a reader of the ebook open behind the player', () => {
  it('lets go of the conversation before Ask opens it, and has it back once Ask has closed', async () => {
    const order: string[] = []
    const leave = holdThread(EBOOK, {
      letGo: async () => {
        order.push('let go')
        saveThread(localStorage, EBOOK, {
          v: 1,
          wholeBook: false,
          turns: [{ role: 'user', text: 'Asked while reading', citations: [], at: 1 }],
        })
        return null
      },
      giveUp: () => {},
      takeBack: () => order.push(`back with ${loadThread(localStorage, EBOOK).turns.length}`),
    })
    onTestFinished(() => leave(Promise.resolve(), null))
    await listening()
    await openReady()
    await expect.element(drawer.getByText('You asked: Asked while reading')).toBeVisible()
    await userEvent.keyboard('And now?{Enter}')
    await expect.element(drawer.getByText('Marlow is the captain.')).toBeVisible()
    expect(order).toEqual(['let go'])
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => order).toEqual(['let go', 'back with 3'])
  })
})

describe('how Ask looks in the player', () => {
  it('has no accessibility problems with an answer', async () => {
    await listening({ sheet: true })
    await openReady()
    await userEvent.keyboard('Who?{Enter}')
    await expect.element(drawer.getByText('Marlow is the captain.')).toBeVisible()
    await vi.waitFor(() =>
      expect(document.getAnimations().filter((animation) => animation.playState === 'running')).toEqual([]),
    )
    await expectNoAxeViolations(document.body)
  })

  it('keeps its edge in forced colours, and has the reader’s colours otherwise', async () => {
    await listening()
    await openReady()
    const sheet = page.getByTestId('player-ask-sheet').element()
    expect(getComputedStyle(sheet).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    expect(sheet.getBoundingClientRect().width).toBeLessThanOrEqual(640)
    await useForcedColors()
    expect(getComputedStyle(sheet).borderTopStyle).toBe('solid')
    expect(getComputedStyle(sheet).borderTopWidth).toBe('1px')
  })

  const STATES: [string, ListeningAskState][] = [
    ['no text', { state: 'no_text', paired: false }],
    ['an ebook with no chapter matched', { state: 'no_text', paired: true }],
    ['a transcript under way', { state: 'transcribing', done: 1, pieces: 12 }],
    ['too early', { state: 'too_early' }],
    ['signed out', { state: 'signed_out' }],
    ['unavailable', { state: 'unavailable' }],
    ['ready', READY],
    ['an estimate', { ...READY, basis: 'chapter' }],
  ]
  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_, state) => {
    server.getListeningAsk.mockResolvedValue(state)
    const locale: TestLocale = 'en-XA'
    await listening({ context: { ...SIGNED_IN, locale } })
    await askButton.click()
    await expect.element(page.getByTestId('player-ask-sheet')).toBeVisible()
    await expect.element(page.getByTestId('player-ask-loading')).not.toBeInTheDocument()
    if (state.state === 'ready') await expect.element(page.getByTestId('ask-model')).toBeVisible()
    const words = untranslatedWords(visibleText(page.getByTestId('player-ask-sheet').element() as HTMLElement))
    /** The model's name and its maker's stay as they are. */
    expect(words.filter((word) => !['Claude', 'Opus', 'Anthropic'].includes(word))).toEqual([])
  })
})
