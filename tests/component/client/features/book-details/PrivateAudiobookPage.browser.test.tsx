import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'
import { writeEpisode } from '~/client/features/player/position-store'
import { Route } from '~/routes/account/books/$id/index'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import type { RatingState } from '~/shared/ratings/ratings'
import type { ShelvesState } from '~/shared/shelves/contract'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { mountRoute } from '../../../../support/client/router'

/** The page's loader and the shelf picker's list are server functions; the page's POST is server code too. */
const server = vi.hoisted(() => ({
  getPrivateBookPage: vi.fn<() => Promise<unknown>>(),
  getShelves: vi.fn<() => Promise<ShelvesState>>(),
}))
vi.mock('~/server/account-functions', () => server)
vi.mock('~/server/book-details/actions', () => ({ handleBookForm: vi.fn() }))
/** Read aloud fetches a chapter's text through this one; nothing here reads aloud. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const READY: RatingState = { state: 'ready', stars: null }
const SLUG = privateBookSlug(BOOK_ID)

/** Where the player was asked to play, as the audio element's address. */
let playing: string[]

beforeEach(() => {
  localStorage.clear()
  playing = []
  server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  /** Chromium can't play the fake chapters' files, so the audio element plays as soon as it's asked. */
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    playing.push(new URL(this.src).pathname)
    this.dispatchEvent(new Event('play'))
    this.dispatchEvent(new Event('playing'))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'))
  })
})

const providers = (children: ReactNode) => (
  <ToastProvider>
    <PlayerProvider signedIn>{children}</PlayerProvider>
  </ToastProvider>
)

async function openAudiobook(book: PrivateAudiobookPage = privateAudiobook(), query = '') {
  server.getPrivateBookPage.mockResolvedValue({ format: 'audio', page: book, rating: READY })
  await mountRoute(
    Route,
    '/account/books/$id/',
    { sourceUrl: null },
    { url: `/account/books/${BOOK_ID}${query}`, context: { viewer: { username: 'ada' } }, wrap: providers },
  )
}

const main = page.getByRole('main')
const chapters = page.getByRole('region', { name: 'Chapters' })
const departure = chapters.getByRole('button', { name: /Departure/ })
const atSea = chapters.getByRole('button', { name: /At Sea/ })

describe('the private audiobook page', () => {
  it('shows the audiobook: its title, narrator, length, file, chapters and a way to listen', async () => {
    await openAudiobook()
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('The Waves')
    await expect.element(main.getByText('My shelf · Audiobook')).toBeVisible()
    await expect.element(main.getByText('Read by Juliet Stevenson')).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'My books' })).toHaveAttribute('href', '/account/books')
    const terms = main.getByRole('term')
    const values = main.getByRole('definition')
    await expect.element(terms.nth(0)).toHaveTextContent('Audiobook')
    await expect.element(values.nth(0)).toHaveTextContent('30 min')
    await expect.element(values.nth(1)).toHaveTextContent('2')
    await expect.element(terms.nth(2)).toHaveTextContent('File')
    await expect.element(values.nth(2)).toHaveTextContent('M4B · 30 MB')
    await expect.element(main.getByRole('button', { name: 'Listen' })).toBeVisible()
    await expect.element(departure).toHaveAccessibleName('Play 1. Departure · 10 min')
    await expect.element(atSea).toHaveAccessibleName('Play 2. At Sea · 20 min')
    await expect.element(departure).toHaveAttribute('aria-pressed', 'false')
    await expect
      .element(
        main.getByText(
          'Deleted audiobooks are removed at once, file and all. Audiobook files aren’t in Folio’s backups, so keep your own copy.',
        ),
      )
      .toBeVisible()
  })

  it('leaves out the narrator line when the file names none', async () => {
    await openAudiobook(privateAudiobook({ narrator: null }))
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('The Waves')
    expect(main.getByText(/^Read by/).query()).toBeNull()
  })

  it('counts MP3 files', async () => {
    await openAudiobook(privateAudiobook({ type: 'mp3', fileCount: 12, audioBytes: 500 * 1024 }))
    await expect.element(main.getByRole('term').nth(2)).toHaveTextContent('Files')
    await expect.element(main.getByRole('definition').nth(2)).toHaveTextContent('12 MP3 files · 500 KB')
  })

  it('says an audiobook, not a book, was imported', async () => {
    await openAudiobook(privateAudiobook(), '?status=imported')
    await expect.element(main.getByRole('status')).toHaveTextContent('Audiobook imported. It’s on your shelf.')
  })

  it('asks for a cover when it has none, and not when it has one', async () => {
    await openAudiobook()
    await expect.element(page.getByRole('complementary', { name: 'No cover yet' })).toBeVisible()
    document.body.replaceChildren()
    await openAudiobook(privateAudiobook({ withCover: true }))
    await expect.element(main.getByText('From the book’s file')).toBeVisible()
    expect(page.getByRole('complementary', { name: 'No cover yet' }).query()).toBeNull()
  })

  it('plays the first chapter on Listen, marking it as playing', async () => {
    await openAudiobook()
    await userEvent.click(main.getByRole('button', { name: 'Listen' }))
    await expect.element(departure).toHaveAttribute('aria-pressed', 'true')
    await expect.element(departure).toHaveAccessibleName(/^Pause 1\. Departure/)
    await expect.element(chapters.getByText('Playing')).toBeVisible()
    expect(playing).toEqual([`/account/books/${BOOK_ID}/audio/1`])
  })

  it('plays the chapter the listener picks', async () => {
    await openAudiobook()
    await userEvent.click(atSea)
    await expect.element(atSea).toHaveAttribute('aria-pressed', 'true')
    await expect.element(departure).toHaveAttribute('aria-pressed', 'false')
  })

  it('continues from the chapter the listener was last in', async () => {
    writeEpisode(localStorage, SLUG, '2', 30_000, Date.now())
    await openAudiobook()
    const listen = main.getByRole('button', { name: 'Continue listening' })
    await expect.element(listen).toBeVisible()
    await userEvent.click(listen)
    await expect.element(atSea).toHaveAttribute('aria-pressed', 'true')
  })

  it('doesn’t start the chapter again on Listen while it’s playing', async () => {
    await openAudiobook()
    await userEvent.click(main.getByRole('button', { name: 'Listen' }))
    await expect.element(departure).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(main.getByRole('button', { name: /listening|Listen/ }))
    expect(playing).toHaveLength(1)
  })
})
