import type { AnyRouter } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import { EBOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { playAtOnce } from '../../../../support/client/player'
import { mountAt } from '../../../../support/client/router'

/** The expanded player lists the book's listening bookmarks; this one has none. */
vi.mock('~/server/account-functions', () => ({
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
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

async function openSheet(audio: AudiobookPlayer, episode = '1'): Promise<AnyRouter> {
  const router = await mountAt(
    '/account/books/x',
    <ToastProvider>
      <PlayerProvider>
        <Start audio={audio} episode={episode} />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
  )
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
  it('plays the audiobook at the speed chosen, from 0.75× to 3×', async () => {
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
      .toEqual(['0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×', '2.25×', '2.5×', '2.75×', '3×'])
    await userEvent.click(menu.getByRole('menuitemradio', { name: '2.5×' }))
    await expect.element(page.getByRole('button', { name: 'Speed 2.5x' })).toBeVisible()
    const audio = page.getByTestId('audio-element').element() as HTMLAudioElement
    expect(audio.playbackRate).toBe(2.5)
    expect(localStorage.getItem('player-speed')).toBe('2.5')
    await userEvent.click(page.getByRole('button', { name: 'Speed 2.5x' }))
    await expect.element(menu.getByRole('menuitemradio', { name: '2.5×' })).toHaveAttribute('aria-checked', 'true')
    await expect.element(menu.getByRole('menuitemradio', { name: '1×' })).toHaveAttribute('aria-checked', 'false')
  })
})
