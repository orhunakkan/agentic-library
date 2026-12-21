import type { AnyRouter } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { forgetNarration } from '~/client/features/player/narration'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import appCss from '~/client/styles/app.css?inline'
import type { OverlayClip, OverlayState } from '~/shared/audiobooks/overlay'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import { EBOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords } from '../../../../support/client/i18n'
import { playAtOnce } from '../../../../support/client/player'
import { playerText } from '../../../../support/client/read-aloud'
import { mountAt, type TestRouteContext } from '../../../../support/client/router'

/** The expanded player lists the book's listening bookmarks: none, unless a test gives the server another answer. */
const bookmarks = vi.hoisted(() => ({ answer: { state: 'ready', bookmarks: [] } as unknown }))
/** The read-along clips of the paired ebook: it has none, unless a test says otherwise. */
const overlay = vi.hoisted(() => ({ getOverlayClips: vi.fn() }))
vi.mock('~/server/account-functions', () => ({
  getAudioBookmarks: vi.fn(async () => bookmarks.answer),
  getOverlayClips: overlay.getOverlayClips,
}))
/** Read aloud, which the player provider holds, fetches a chapter's text through this one; nothing here reads aloud. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const EBOOK = privateBookSlug(EBOOK_ID)

/** The fixture audiobook paired with an ebook: "Departure" is read in its chapter "one", "At Sea" isn't in it. */
const paired = (): AudiobookPlayer =>
  privateAudiobook({
    pair: {
      ebook: { id: EBOOK_ID, title: 'The Waves', author: 'V. Woolf' },
      choices: [],
      chapterMap: {
        ebookId: EBOOK_ID,
        ebookSlug: EBOOK,
        textChapters: [
          { slug: 'front', title: 'Contents' },
          { slug: 'one', title: 'Chapter One' },
        ],
        map: [1, null],
      },
    },
  }).player

function Start({ audio, episode }: { audio: AudiobookPlayer; episode: string }) {
  const player = usePlayer()
  return (
    <button type="button" onClick={() => player.play(audio.book, audio.episodes, episode)}>
      Start
    </button>
  )
}

const mountPlayer = (audio: AudiobookPlayer, episode = '1'): Promise<AnyRouter> =>
  mountAt(
    '/account/books/x',
    <ToastProvider>
      <PlayerProvider>
        <Start audio={audio} episode={episode} />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
  )

async function openSheet(audio: AudiobookPlayer, episode = '1'): Promise<AnyRouter> {
  const router = await mountPlayer(audio, episode)
  await userEvent.click(page.getByRole('button', { name: 'Start' }))
  await userEvent.click(page.getByRole('button', { name: /^Open player: / }))
  await expect.element(page.getByRole('dialog', { name: 'Now playing' })).toBeVisible()
  return router
}

const saveReadingPlace = (href: string) =>
  localStorage.setItem(
    'recent-reading',
    JSON.stringify([{ bookSlug: EBOOK, bookTitle: 'The Waves', chapterTitle: 'Chapter One', href, at: 1 }]),
  )

const readChapter = page.getByRole('button', { name: 'Read this chapter' })

beforeEach(() => {
  localStorage.clear()
  playAtOnce()
  bookmarks.answer = { state: 'ready', bookmarks: [] }
  forgetNarration()
  overlay.getOverlayClips.mockReset().mockResolvedValue({ state: 'none' })
})

describe('the expanded player’s read button', () => {
  it('reads "Read this chapter" for a chapter of the paired ebook, and opens its first page', async () => {
    const router = await openSheet(paired())
    await userEvent.click(readChapter)
    await expect.poll(() => router.state.location.pathname).toBe(`/read/${EBOOK}/one`)
  })

  it('opens the reader’s saved page when it is in that chapter', async () => {
    saveReadingPlace(`/read/${EBOOK}/one/4`)
    const router = await openSheet(paired())
    await userEvent.click(readChapter)
    await expect.poll(() => router.state.location.pathname).toBe(`/read/${EBOOK}/one/4`)
  })

  it('opens the chapter’s first page when the saved page is in another chapter', async () => {
    saveReadingPlace(`/read/${EBOOK}/front/2`)
    const router = await openSheet(paired())
    await userEvent.click(readChapter)
    await expect.poll(() => router.state.location.pathname).toBe(`/read/${EBOOK}/one`)
  })

  it('offers no read button for an episode that isn’t in the ebook', async () => {
    await openSheet(paired(), '2')
    await expect.element(page.getByRole('dialog', { name: 'Now playing' })).toMatchTextContent('At Sea')
    expect(readChapter.query()).toBeNull()
    expect(page.getByRole('button', { name: 'Go to page' }).query()).toBeNull()
  })

  it('keeps "Go to page" for a page of the audiobook’s own book', async () => {
    const own = paired()
    const audio = {
      ...own,
      episodes: own.episodes.map((e) => ({ ...e, pageHref: `/read/${own.book.slug}/departure` })),
    }
    const router = await openSheet(audio)
    await userEvent.click(page.getByRole('button', { name: 'Go to page' }))
    await expect.poll(() => router.state.location.pathname).toBe(`/read/${own.book.slug}/departure`)
  })
})

describe('the expanded player’s speed menu', () => {
  it('plays the audiobook at the speed chosen, from 0.75× to 4×', async () => {
    await openSheet(paired())
    const speed = page.getByRole('button', { name: 'Speed 1.0x' })
    await userEvent.click(speed)
    const menu = page.getByRole('menu')
    await expect
      .poll(() =>
        menu
          .getByRole('menuitemradio')
          .elements()
          .map((item) => item.textContent),
      )
      .toEqual(['0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×', '2.25×', '2.5×', '2.75×', '3×', '3.5×', '4×'])
    await userEvent.click(menu.getByRole('menuitemradio', { name: '4×' }))
    await expect.element(page.getByRole('button', { name: 'Speed 4.0x' })).toBeVisible()
    const audio = page.getByTestId('audio-element').element() as HTMLAudioElement
    expect(audio.playbackRate).toBe(4)
    expect(localStorage.getItem('player-speed')).toBe('4')
    await userEvent.click(page.getByRole('button', { name: 'Speed 4.0x' }))
    await expect.element(menu.getByRole('menuitemradio', { name: '4×' })).toHaveAttribute('aria-checked', 'true')
    await expect.element(menu.getByRole('menuitemradio', { name: '1×' })).toHaveAttribute('aria-checked', 'false')
  })
})

describe('the expanded player’s menus', () => {
  it.each([
    ['chapters', 'player-chapters'],
    ['sleep timer', 'player-sleep'],
    ['speed', 'player-speed'],
  ])('has no accessibility problems with the %s menu open', async (_menuName, testId) => {
    await openSheet(paired())
    await openMenu(testId)
    await expectNoAxeViolations(document.body)
  })
})

/**
 * The fixture audiobook with its title, author and chapters accented, as data stays as it is in every language. The
 * page keeps one list of bookmarks a book, loaded once, so a test that gives the server other bookmarks gives `id`, a
 * book of its own.
 */
const accented = (pageHref?: string, id?: string): AudiobookPlayer => {
  const { player } = privateAudiobook({
    ...(id && { id }),
    title: 'Ŧĥé Ŵàvéş',
    author: 'Vĩŕĝĩńĩà Ŵőőĺƒ',
    chapters: [
      { position: 1, title: 'Đéƥàŕţũŕé', fileN: 1, startMs: 0, durationMs: 600_000 },
      { position: 2, title: 'Àţ Śéà', fileN: 1, startMs: 600_000, durationMs: 4_500_000 },
    ],
  })
  return pageHref ? { ...player, episodes: player.episodes.map((e) => ({ ...e, pageHref })) } : player
}

/** Listening bookmarks as the server answers: one at a moment of the first chapter, one whose chapter is gone. */
const SOME_BOOKMARKS = {
  state: 'ready',
  bookmarks: [
    {
      kind: 'episode',
      id: 'b1',
      status: 'ok',
      positionMs: 65_000,
      episode: { id: '1', number: 1, title: 'Đéƥàŕţũŕé', durationMs: 600_000 },
      note: 'Ŵĥŷ şĥé ĺéƒţ',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    {
      kind: 'episode',
      id: 'b2',
      status: 'missing',
      positionMs: 0,
      episode: null,
      note: null,
      createdAt: '2026-12-01T11:00:00.000Z',
    },
  ],
}

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

/** Opens one of the sheet's menus by its button's test id, and waits for it. */
async function openMenu(testId: string) {
  await page.getByTestId(testId).click()
  await expect.element(page.getByRole('menu')).toBeVisible()
}

/** Opens the sheet from the dock, and waits for the dock to go. */
async function expand() {
  await page.getByTestId('player-open').click()
  await expect.element(page.getByTestId('player-sheet')).toBeVisible()
  await expect.element(page.getByTestId('player-dock')).not.toBeInTheDocument()
}

describe('a listening bookmark’s note', () => {
  /** The server's side of bookmark b1: it keeps each note it is sent, unless `refuse` says not to. */
  function serveNotes({ refuse = false } = {}) {
    const [first] = SOME_BOOKMARKS.bookmarks
    const sent: unknown[] = []
    bookmarks.answer = { state: 'ready', bookmarks: [{ ...first, note: null }] }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) !== '/account/bookmarks/audio/b1') throw new TypeError(`no answer for ${String(input)}`)
      const body: { note: string | null } = JSON.parse(String(init?.body))
      sent.push(body)
      if (refuse) return Response.json({ error: 'failed' }, { status: 500 })
      return Response.json({ bookmark: { ...first, note: body.note } })
    })
    return sent
  }

  const note = page.getByTestId('player-bookmark-note')
  const box = page.getByRole('textbox', { name: 'Note' })
  const add = page.getByRole('button', { name: 'Add note, Chapter 1 · 01:05' })
  const edit = page.getByRole('button', { name: 'Edit note, Chapter 1 · 01:05' })

  it('is added, shown, edited and cleared in the sheet', async () => {
    const sent = serveNotes()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000011'))
    expect(note.query()).toBeNull()
    await userEvent.click(add)
    await expect.element(box).toHaveFocus()
    await userEvent.keyboard('Ask Sam.')
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await expect.element(note).toMatchTextContent('Ask Sam.')
    expect(box.query()).toBeNull()
    await expect.element(edit).toHaveFocus()

    await userEvent.click(edit)
    await expect.element(box).toHaveValue('Ask Sam.')
    expect(note.query()).toBeNull()
    await userEvent.fill(box, 'Ask Ada.')
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await expect.element(note).toMatchTextContent('Ask Ada.')

    await userEvent.click(edit)
    await userEvent.clear(box)
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await expect.element(add).toBeVisible()
    expect(note.query()).toBeNull()
    expect(sent).toEqual(['Ask Sam.', 'Ask Ada.', null].map((text) => ({ intent: 'note', note: text })))
  })

  it('takes spaces as typed, rather than pausing the book, and Escape closes only the editor', async () => {
    serveNotes()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000012'))
    await userEvent.click(add)
    await expect.element(box).toHaveFocus()
    await userEvent.keyboard('a b')
    await expect.element(box).toHaveValue('a b')
    await expect.element(page.getByTestId('player-play')).toHaveAccessibleName('Pause')
    await userEvent.keyboard('{Escape}')
    await expect.element(box).not.toBeInTheDocument()
    await expect.element(page.getByTestId('player-sheet')).toBeVisible()
    await expect.element(add).toHaveFocus()
  })

  it('keeps the editor open, with what was typed, when the note is refused', async () => {
    serveNotes({ refuse: true })
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000013'))
    await userEvent.click(add)
    await userEvent.fill(box, 'Ask Sam.')
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await expect.element(page.getByRole('status')).toMatchTextContent('Couldn’t save that. Try again.')
    await expect.element(box).toHaveValue('Ask Sam.')
  })

  /** Two bookmarks of one chapter, each of whose notes the server keeps only when `answer` is called with its id. */
  function serveTwoSlowly() {
    const [first] = SOME_BOOKMARKS.bookmarks
    const marks = [
      { ...first, id: 'b1', note: null },
      { ...first, id: 'b3', positionMs: 99_000, note: null },
    ]
    bookmarks.answer = { state: 'ready', bookmarks: marks }
    const waiting = new Map<string, () => void>()
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const id = String(input).split('/').at(-1) ?? ''
      const { note: text }: { note: string | null } = JSON.parse(String(init?.body))
      const { promise, resolve } = Promise.withResolvers<Response>()
      const mark = marks.find((bookmark) => bookmark.id === id)
      waiting.set(id, () => resolve(Response.json({ bookmark: { ...mark, note: text } })))
      return promise
    })
    return (id: string) => waiting.get(id)?.()
  }

  it('leaves focus in another bookmark’s editor when an earlier note is saved late', async () => {
    const answer = serveTwoSlowly()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000016'))
    await userEvent.click(add)
    await userEvent.fill(box, 'Ask Sam.')
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await userEvent.click(page.getByRole('button', { name: 'Add note, Chapter 1 · 01:39' }))
    await expect.element(box.last()).toHaveFocus()
    answer('b1')
    await expect.element(page.getByRole('status')).toMatchTextContent('Note saved')
    await expect.element(note).toMatchTextContent('Ask Sam.')
    await expect.element(box).toHaveFocus()
  })

  it('keeps an editor opened again while the note it sent before is saved', async () => {
    const answer = serveTwoSlowly()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000017'))
    await userEvent.click(add)
    await userEvent.fill(box, 'one')
    await userEvent.click(page.getByRole('button', { name: 'Save' }))
    await userEvent.click(page.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(edit)
    await userEvent.fill(box, 'one and more')
    answer('b1')
    await expect.element(page.getByRole('status')).toMatchTextContent('Note saved')
    await expect.element(box).toHaveValue('one and more')
  })

  it('closes only the editor on Escape from its buttons too, and on a second press of the pencil', async () => {
    serveNotes()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000018'))
    for (const name of ['Save', 'Cancel']) {
      await userEvent.click(add)
      await expect.element(box).toHaveFocus()
      const button = page.getByRole('button', { name }).element() as HTMLButtonElement
      button.focus()
      await userEvent.keyboard('{Escape}')
      await expect.element(box).not.toBeInTheDocument()
      await expect.element(page.getByTestId('player-sheet')).toBeVisible()
      await expect.element(add).toHaveFocus()
    }
    await expect.element(add).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(add)
    await expect.element(add).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(add)
    await expect.element(box).not.toBeInTheDocument()
  })

  it('shows three lines of a long note, and no part of a fourth', async () => {
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    onTestFinished(() => style.remove())
    const [first] = SOME_BOOKMARKS.bookmarks
    bookmarks.answer = { state: 'ready', bookmarks: [{ ...first, note: 'Ask Sam about it. '.repeat(200) }] }
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000019'))
    await expect.element(note).toBeVisible()
    const shown = note.element()
    const line = Number.parseFloat(getComputedStyle(shown).lineHeight)
    expect(shown.scrollHeight).toBeGreaterThan(4 * line)
    expect(shown.clientHeight).toBeLessThan(3 * line + 1.5)
  })

  it('can’t be added until the bookmark is saved', async () => {
    serveNotes()
    const created = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValue(created.promise)
    bookmarks.answer = { state: 'ready', bookmarks: [] }
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000014'))
    await userEvent.click(page.getByTestId('player-sheet').getByTestId('player-bookmark-moment'))
    const pencil = page.getByTestId('player-bookmark-note-edit')
    await expect.element(pencil).toBeDisabled()
    created.resolve(Response.json({ bookmark: { ...SOME_BOOKMARKS.bookmarks[0], note: null } }, { status: 201 }))
    await expect.element(pencil).toBeEnabled()
  })

  it('has no accessibility problems with its editor open, in the app’s own colours', async () => {
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    onTestFinished(() => style.remove())
    serveNotes()
    await openSheet(accented(undefined, 'b0000000-0000-4000-8000-000000000015'))
    await userEvent.click(add)
    await expect.element(box).toHaveFocus()
    const save = page.getByRole('button', { name: 'Save' }).element()
    expect(getComputedStyle(save).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished))
    await expectNoAxeViolations(page.getByTestId('player-bookmark').element())
  })
})

/** Two sentences of the paired ebook's chapter, narrated with a second between them. */
const clip = (fromMs: number, start: number, text: string): OverlayClip => ({
  episode: '1',
  fromMs,
  toMs: fromMs + 2000,
  pageHref: `/read/${EBOOK}/one`,
  start,
  end: start + text.length,
  passage: {
    chapter: 'one',
    page: 1,
    chapterIndex: 1,
    chapterTitle: 'Chapter One',
    label: 'Ch. 2 · p. 1',
    pageIndex: 1,
    text,
  },
})
const NARRATED: OverlayState = {
  state: 'ready',
  clips: [clip(0, 0, 'The harbour was quiet.'), clip(3000, 23, 'Boats slept.')],
}

describe('Highlight this sentence, for a narrated EPUB’s audiobook', () => {
  const button = page.getByTestId('player-sheet').getByRole('button', { name: 'Highlight this sentence' })

  /** The narration reaches `ms` into the chapter. */
  const narrateTo = (ms: number) => {
    const audio = page.getByTestId('audio-element').element() as HTMLAudioElement
    audio.currentTime = ms / 1000
    audio.dispatchEvent(new Event('timeupdate'))
  }

  function keepHighlights() {
    const sent: [string, unknown][] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      sent.push([String(input), JSON.parse(String(init?.body))])
      return Response.json({ highlight: {} }, { status: 201 })
    })
    return sent
  }

  it('keeps the sentence being narrated as a highlight of the ebook, and says which', async () => {
    overlay.getOverlayClips.mockResolvedValue(NARRATED)
    const sent = keepHighlights()
    await openSheet(paired())
    narrateTo(3500)
    await userEvent.click(button)
    await expect.element(page.getByRole('status')).toMatchTextContent('Highlighted: “Boats slept.”')
    expect(sent).toEqual([
      [
        '/account/highlights/new',
        {
          id: expect.any(String),
          book: EBOOK,
          position: { chapter: 'one', page: 1 },
          start: 23,
          end: 35,
          text: 'Boats slept.',
          color: 'yellow',
        },
      ],
    ])
    expect(overlay.getOverlayClips.mock.calls).toEqual([[{ data: { book: EBOOK, episode: '1' } }]])
  })

  it('is disabled between two sentences, and keeps nothing then', async () => {
    overlay.getOverlayClips.mockResolvedValue(NARRATED)
    const sent = keepHighlights()
    await openSheet(paired())
    narrateTo(500)
    await expect.element(button).not.toHaveAttribute('aria-disabled')
    narrateTo(2500)
    await expect.element(button).toHaveAttribute('aria-disabled', 'true')
    await expect.element(button).toHaveAttribute('title', 'Nothing to highlight yet')
    await button.click({ force: true })
    expect(sent).toEqual([])
  })

  it('stays, disabled, while the next chapter’s clips load', async () => {
    const next = Promise.withResolvers<OverlayState>()
    overlay.getOverlayClips.mockImplementation(({ data }: { data: { episode: string } }) =>
      data.episode === '1' ? Promise.resolve(NARRATED) : next.promise,
    )
    await openSheet(accented(`/read/${EBOOK}/one`))
    narrateTo(500)
    await expect.element(button).not.toHaveAttribute('aria-disabled')
    await userEvent.click(page.getByRole('button', { name: 'Next' }))
    await expect.element(page.getByTestId('player-chapter-number')).toMatchTextContent('Chapter 2')
    await expect.element(button).toHaveAttribute('aria-disabled', 'true')
    next.resolve({ state: 'ready', clips: [{ ...clip(0, 0, 'Morning came.'), episode: '2' }] })
    await expect.element(button).not.toHaveAttribute('aria-disabled')
  })

  it('comes once the connection is back, when the clips couldn’t be loaded without it', async () => {
    overlay.getOverlayClips.mockRejectedValue(new TypeError('offline'))
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await openSheet(paired())
    await vi.waitFor(() => expect(overlay.getOverlayClips).toHaveBeenCalled())
    expect(button.query()).toBeNull()
    overlay.getOverlayClips.mockResolvedValue(NARRATED)
    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await expect.element(button).toBeVisible()
  })

  it('isn’t there for an audiobook paired chapter by chapter', async () => {
    await openSheet(paired())
    await vi.waitFor(() => expect(overlay.getOverlayClips).toHaveBeenCalledTimes(1))
    await expect.element(page.getByTestId('player-chapters')).toBeVisible()
    expect(button.query()).toBeNull()
  })

  it('isn’t there, and asks for nothing, for an audiobook with no ebook', async () => {
    overlay.getOverlayClips.mockResolvedValue(NARRATED)
    await openSheet(privateAudiobook().player)
    await expect.element(page.getByTestId('player-chapters')).toBeVisible()
    expect(button.query()).toBeNull()
    expect(overlay.getOverlayClips).not.toHaveBeenCalled()
  })

  it('is in the dock from 640 px up, and hidden on phones, where the dock is full', async () => {
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    const { innerWidth, innerHeight } = window
    onTestFinished(async () => {
      style.remove()
      await page.viewport(innerWidth, innerHeight)
    })
    overlay.getOverlayClips.mockResolvedValue(NARRATED)
    await page.viewport(640, 800)
    await mountPlayer(paired())
    await userEvent.click(page.getByRole('button', { name: 'Start' }))
    const inDock = page.getByTestId('player-dock').getByTestId('player-highlight-sentence')
    await expect.element(inDock).toBeVisible()
    await page.viewport(639, 800)
    await expect.element(inDock).not.toBeVisible()
  })
})

/**
 * Every state the audiobook player shows, for its text in English and in the pseudo-locale: the audiobook, the root
 * context, the server's bookmarks, and how to reach the state once the dock shows it playing.
 */
describe('the expanded player on small screens', () => {
  /** The sheet, drawn with the app's CSS on a screen of `width` by `height`. */
  async function sheetOn(width: number, height: number): Promise<HTMLElement> {
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    const { innerWidth, innerHeight } = window
    onTestFinished(async () => {
      style.remove()
      await page.viewport(innerWidth, innerHeight)
    })
    await page.viewport(width, height)
    await openSheet(privateAudiobook().player)
    const sheet = page.getByTestId('player-sheet').element() as HTMLElement
    /** It slides up from the bottom, so it is measured once it is in place. */
    await expect.poll(() => sheet.getBoundingClientRect().top).toBe(0)
    return sheet
  }

  it.each([768, 800, 1024])('shows every control whole at %d px, a tablet’s width', async (width) => {
    const sheet = await sheetOn(width, 1200)
    const next = page.getByTestId('player-next').element().getBoundingClientRect()
    expect(next.right).toBeLessThanOrEqual(width - 40)
    expect(sheet.scrollWidth).toBe(sheet.clientWidth)
  })

  it('keeps its glow behind the whole screen when it is scrolled', async () => {
    const sheet = await sheetOn(412, 600)
    sheet.scrollTo({ top: 250 })
    const glow = page.getByTestId('player-glow').element().getBoundingClientRect()
    expect(glow.top).toBe(0)
    expect(glow.bottom).toBe(600)
  })
})

const TEXT_STATES: [string, () => AudiobookPlayer, TestRouteContext, unknown, () => Promise<void>][] = [
  ['the dock', () => accented(), SIGNED_IN, undefined, async () => {}],
  [
    'the dock, with the sleep timer on',
    () => accented(),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await openMenu('player-sleep')
      /** The choices run Off, 15 min, 30 min…: the last is the end of the episode. */
      await page.getByTestId('player-sleep-choice').last().click()
      await page.getByTestId('player-minimize').click()
      await expect.element(page.getByTestId('player-sleep-badge')).toBeVisible()
      await expect.element(page.getByTestId('player-sheet')).not.toBeInTheDocument()
    },
  ],
  [
    'the sheet, with no bookmarks',
    () => accented(),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-bookmarks-empty')).toBeVisible()
    },
  ],
  [
    'the sheet, with a page in the paired ebook',
    () => accented(`/read/${EBOOK}/one`),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-go-to-page')).toBeVisible()
    },
  ],
  [
    'the sheet, with a sentence of the paired ebook to highlight',
    () => accented(`/read/${EBOOK}/one`),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-highlight-sentence')).toBeVisible()
    },
  ],
  [
    'the sheet, with bookmarks, one no longer found',
    () => accented(undefined, 'b0000000-0000-4000-8000-000000000001'),
    SIGNED_IN,
    SOME_BOOKMARKS,
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-bookmark-missing')).toBeVisible()
    },
  ],
  [
    'the sheet, when the bookmarks can’t load',
    () => accented(undefined, 'b0000000-0000-4000-8000-000000000002'),
    SIGNED_IN,
    { state: 'unavailable' },
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-bookmarks-retry')).toBeVisible()
    },
  ],
  [
    'the sheet, signed out',
    () => accented(),
    { viewer: null },
    undefined,
    async () => {
      await expand()
      await expect.element(page.getByTestId('player-bookmarks-sign-in')).toBeVisible()
    },
  ],
  [
    'the sheet, with the chapters menu open',
    () => accented(),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await openMenu('player-chapters')
    },
  ],
  [
    'the sheet, with the sleep timer’s menu open',
    () => accented(),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await openMenu('player-sleep')
    },
  ],
  [
    'the sheet, with the speed menu open',
    () => accented(),
    SIGNED_IN,
    undefined,
    async () => {
      await expand()
      await openMenu('player-speed')
    },
  ],
]

describe('the audiobook player’s text', () => {
  async function reach(locale: TestLocale, [name, audio, context, answer, then]: (typeof TEXT_STATES)[number]) {
    if (answer) bookmarks.answer = answer
    if (name.includes('to highlight')) overlay.getOverlayClips.mockResolvedValue(NARRATED)
    const audiobook = audio()
    await mountAt(
      '/account/books/x',
      <ToastProvider>
        <PlayerProvider>
          <Start audio={audiobook} episode="1" />
          <PlayerDock />
        </PlayerProvider>
      </ToastProvider>,
      { ...context, locale },
    )
    await userEvent.click(page.getByRole('button', { name: 'Start' }))
    await expect.element(page.getByTestId('player-dock')).toBeVisible()
    await then()
  }

  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (...state) => {
    await reach('en', state)
    expect(playerText()).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (...state) => {
    await reach('en-XA', state)
    /** "min" and "hr" are in a chapter's length, which the app's shared duration format writes. */
    expect(untranslatedWords(playerText())).toEqual([])
  })
})
