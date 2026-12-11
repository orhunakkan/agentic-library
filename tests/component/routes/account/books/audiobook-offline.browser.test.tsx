import '~/client/styles/app.css'
import { notFound } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/books/$id/index'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { audioFolderOf, clearAudioCopies, keepAudioCopy } from '../../../../support/client/audio-copies'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { mountRoute } from '../../../../support/client/router'
import { accented, intlDateWords, intlWords, settleCovers } from '../../../../support/client/text-states'

/**
 * Offline, the page's server function fails as a fetch does with no network, and the page opens from the copy kept
 * for real in Chromium's OPFS and Cache Storage. Its chapters play from the files on the device.
 */
const server = vi.hoisted(() => ({
  getPrivateBookPage: vi.fn(async (): Promise<unknown> => Promise.reject(new TypeError('Failed to fetch'))),
  getShelves: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/book-details/actions', () => ({ handleBookForm: vi.fn() }))
/** Read aloud fetches a chapter's text through this one; nothing here reads aloud. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

/** The fixture audiobook, its two chapters in one small M4B. */
const BOOK: PrivateAudiobookPage = privateAudiobook({
  files: [{ n: 1, bytes: 4096, mediaType: 'audio/mp4' }],
  audioBytes: 4096,
})

beforeEach(async () => {
  server.getPrivateBookPage.mockImplementation(async () => Promise.reject(new TypeError('Failed to fetch')))
  await clearAudioCopies()
  localStorage.clear()
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  playAtOnce()
})

const open = (context: { offline: boolean; shell?: boolean; locale?: 'en-XA' }) =>
  mountRoute(
    Route,
    '/account/books/$id/',
    { sourceUrl: null },
    { url: `/account/books/${BOOK_ID}`, context: { viewer: null, ...context }, wrap: (c) => withPlayer(c, false) },
  )

const main = page.getByRole('main')
const audioSrc = () => (page.getByTestId('audio-element').element() as HTMLAudioElement).getAttribute('src')

describe('a downloaded audiobook’s page offline', () => {
  it('opens from the copy, with the Offline chip and none of the controls that need the server', async () => {
    await keepAudioCopy(BOOK)
    await open({ offline: true })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('The Waves')
    await expect.element(page.getByTestId('private-audiobook-offline')).toHaveTextContent('Offline')
    await expect.element(main.getByTestId('audio-download-done')).toHaveTextContent('Downloaded · 4 KB')
    expect(main.getByTestId('audio-download-remove').query()).toBeNull()
    expect(main.getByTestId('book-add-to-shelf').query()).toBeNull()
    expect(main.getByTestId('book-rating').query()).toBeNull()
    expect(main.getByTestId('book-rating-unavailable').query()).toBeNull()
    expect(main.getByTestId('book-status').query()).toBeNull()
    expect(main.getByTestId('book-status-unavailable').query()).toBeNull()
    expect(main.getByRole('heading', { name: 'Cover and details' }).query()).toBeNull()
    expect(main.getByTestId('cover-prompt').query()).toBeNull()
    expect(main.getByTestId('private-book-delete').query()).toBeNull()
    expect(main.getByTestId('audiobook-pair').query()).toBeNull()
    expect(main.getByTestId('private-audiobook-files').query()).toBeNull()
  })

  it('offers no way to add a description, which needs the server', async () => {
    await keepAudioCopy(privateAudiobook({ details: NO_DETAILS, files: BOOK.files, audioBytes: BOOK.audioBytes }))
    await open({ offline: true })
    await expect.element(page.getByTestId('private-audiobook-offline')).toBeVisible()
    expect(main.getByTestId('private-book-add-description').query()).toBeNull()
  })

  it('plays each chapter from the files on this device', async () => {
    await keepAudioCopy(BOOK)
    await open({ offline: true })
    await userEvent.click(main.getByRole('button', { name: 'Listen' }))
    await expect.poll(audioSrc).toMatch(/^blob:/)
    const chapters = page.getByRole('region', { name: 'Chapters' })
    await userEvent.click(chapters.getByRole('button', { name: /At Sea/ }))
    await expect.element(chapters.getByRole('button', { name: /At Sea/ })).toHaveAttribute('aria-pressed', 'true')
    expect(audioSrc()).toMatch(/^blob:/)
  })

  it('opens from the copy when the page starts from the offline app shell, without sending it to sign in', async () => {
    await keepAudioCopy(BOOK)
    const router = await open({ offline: false, shell: true })
    await expect.element(page.getByTestId('private-audiobook-offline')).toBeVisible()
    expect(router.state.location.pathname).toBe(`/account/books/${BOOK_ID}`)
  })

  it('says the page needs a connection unless it’s a downloaded audiobook, true of a text book’s page too', async () => {
    await open({ offline: true })
    await expect.element(page.getByTestId('audiobook-offline-title')).toHaveTextContent('You’re offline')
    await expect
      .element(page.getByText('This page needs a connection, unless it’s an audiobook downloaded on this device.'))
      .toBeVisible()
    await expect.element(page.getByTestId('audiobook-offline-downloads')).toHaveAttribute('href', '/offline.html')
  })

  it('still sends a signed-out reader to sign in when online', async () => {
    const router = await open({ offline: false })
    await expect.poll(() => router.state.location.pathname).toBe('/login')
  })
})

describe('an audiobook the server says is gone', () => {
  it('deletes its copy from this device', async () => {
    await keepAudioCopy(BOOK)
    server.getPrivateBookPage.mockImplementation(async () => Promise.reject(notFound()))
    await mountRoute(
      Route,
      '/account/books/$id/',
      { sourceUrl: null },
      { url: `/account/books/${BOOK_ID}`, context: { viewer: { username: 'ada' } }, wrap: (c) => withPlayer(c) },
    )
    await expect.poll(() => audioFolderOf(BOOK_ID)).toBeNull()
  })
})

describe('an audiobook’s page offline: its text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  const STATES: [string, { downloaded: boolean; ready: string }][] = [
    ['downloaded', { downloaded: true, ready: 'private-audiobook-offline' }],
    ['not downloaded', { downloaded: false, ready: 'audiobook-offline-title' }],
  ]

  async function openState({ downloaded, ready }: (typeof STATES)[number][1], data: Data, locale?: 'en-XA') {
    if (downloaded)
      await keepAudioCopy({
        ...BOOK,
        title: data(BOOK.title),
        author: data(BOOK.author),
        narrator: BOOK.narrator && data(BOOK.narrator),
        aboutParagraphs: BOOK.aboutParagraphs.map(data),
        player: {
          ...BOOK.player,
          episodes: BOOK.player.episodes.map((episode) => ({ ...episode, title: data(episode.title) })),
        },
      })
    const router = await open({ offline: true, ...(locale && { locale }) })
    await expect.element(page.getByTestId(ready)).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect({ title: pageTitle(router), text: visibleText(document.body) }).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    /**
     * The site's name; what `Intl` writes, a language's and a date's names; and the units of the offline buttons'
     * sizes, which that feature's own conversion writes.
     */
    const allowed = [
      'Folio',
      'KB',
      'MB',
      ...intlDateWords('en-XA'),
      ...intlWords(new Intl.DisplayNames(['en-XA'], { type: 'language' }).of('en') ?? ''),
    ]
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], allowed)).toEqual([])
  })
})
