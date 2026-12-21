import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ASK_EVERY_MS } from '~/client/features/book-details/AudiobookTranscript'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { writeEpisode } from '~/client/features/player/position-store'
import { Route } from '~/routes/account/books/$id/index'
import type { TranscriptView } from '~/shared/audiobooks/transcript'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { DetailsOffer } from '~/shared/content/details-offer'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import type { ShelvesState } from '~/shared/shelves/contract'
import { detailsOffer } from '../../../../fixtures/details-offers'
import { BOOK_ID, EBOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { clearAudioCopies, keepAudioCopy } from '../../../../support/client/audio-copies'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { mountRoute } from '../../../../support/client/router'
import { accented, settleCovers } from '../../../../support/client/text-states'

/** The page's loader and the shelf picker's list are server functions; the page's POST is server code too. */
const server = vi.hoisted(() => ({
  getPrivateBookPage: vi.fn<() => Promise<unknown>>(),
  getTranscript: vi.fn<() => Promise<unknown>>(),
  getShelves: vi.fn<() => Promise<ShelvesState>>(),
}))
vi.mock('~/server/account-functions', () => server)
vi.mock('~/server/book-details/actions', () => ({ handleBookForm: vi.fn() }))
/** Read aloud fetches a chapter's text through this one; nothing here reads aloud. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const READY: RatingState = { state: 'ready', stars: null }
const SLUG = privateBookSlug(BOOK_ID)
const STATUS: BookStatusState = { state: 'ready', status: 'did_not_finish', reads: 0, finishedAt: null, stopped: null }

/** Where the player was asked to play, as the audio element's address. */
let playing: string[]

beforeEach(async () => {
  await clearAudioCopies()
  localStorage.clear()
  server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  playing = playAtOnce()
})

/** Where the player is, which the page itself doesn't say. */
function PlayerState() {
  const { current, positionMs } = usePlayer()
  return current && <p hidden data-testid="player-state">{`${current.id} at ${positionMs}`}</p>
}

async function openAudiobook(
  book: PrivateAudiobookPage = privateAudiobook(),
  query = '',
  {
    status = STATUS,
    locale,
    offer = null,
  }: { status?: BookStatusState; locale?: 'en-XA'; offer?: DetailsOffer | null } = {},
) {
  server.getPrivateBookPage.mockResolvedValue({
    format: 'audio',
    page: book,
    rating: READY,
    status,
    journal: { state: 'ready', note: null, entries: [], total: 0 },
    offer,
  })
  return mountRoute(
    Route,
    '/account/books/$id/',
    { sourceUrl: null },
    {
      url: `/account/books/${BOOK_ID}${query}`,
      context: { viewer: { username: 'ada' }, ...(locale && { locale }) },
      wrap: (children) =>
        withPlayer(
          <>
            {children}
            <PlayerState />
          </>,
        ),
    },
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
          'Deleted audiobooks are removed at once, file and all, so download them first if you have no copy. Nightly backups keep a copy for up to eight months.',
        ),
      )
      .toBeVisible()
  })

  it('starts Listen at the place a link named, rather than where the listener left off', async () => {
    writeEpisode(localStorage, SLUG, '1', 60_000, Date.now())
    await openAudiobook(privateAudiobook(), '?listen=2&at=240')
    const listen = main.getByTestId('private-audiobook-listen')
    await expect.element(listen).toHaveTextContent('Listen from 4:00 in chapter 2')
    await userEvent.click(listen)
    await expect.element(atSea).toHaveAttribute('aria-pressed', 'true')
    await expect.element(page.getByTestId('player-state')).toHaveTextContent('2 at 240000')
  })

  it('ignores a place in a chapter the audiobook doesn’t have', async () => {
    await openAudiobook(privateAudiobook(), '?listen=9&at=240')
    await expect.element(main.getByTestId('private-audiobook-listen')).toHaveTextContent('Listen')
  })

  it('shows the recording offered for it in place of the cover prompt, and is translated', async () => {
    const recording = {
      book: { id: BOOK_ID, title: 'Ţĥé Ŵàṽéŝ', author: 'Ṽ' },
      source: 'librivox',
      url: 'https://librivox.org/the-waves/',
      title: 'Ŵàṽéŝ',
      author: 'Ṽ',
      description: 'Ŝíx ṽóíćéŝ.',
      series: { name: 'Ŝéŕíéŝ', number: 2 },
    } as const
    await openAudiobook(privateAudiobook(), '', { offer: detailsOffer(recording) })
    const card = page.getByTestId('details-offer')
    await expect.element(card.getByRole('link', { name: 'See it on LibriVox' })).toBeVisible()
    expect(page.getByTestId('cover-prompt').query()).toBeNull()
    await expectNoAxeViolations()
    document.body.replaceChildren()
    await openAudiobook(privateAudiobook(), '', { offer: detailsOffer(recording), locale: 'en-XA' })
    await expect.element(card).toBeVisible()
    expect(untranslatedWords(visibleText(card.element() as HTMLElement), ['LibriVox'])).toEqual([])
  })

  it('has no accessibility problems', async () => {
    await openAudiobook()
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('The Waves')
    await expect.element(departure).toBeVisible()
    await expectNoAxeViolations()
  })

  it('fits a phone, however long the titles of the ebooks it can be paired with', async () => {
    await page.viewport(412, 800)
    const title = 'The Adventures of Sherlock Holmes, and Other Stories of the Detective'
    const choices = [{ id: EBOOK_ID, title, author: 'Arthur Conan Doyle', suggested: false }]
    await openAudiobook(privateAudiobook({ pair: { ebook: null, choices } }))
    await expect.element(page.getByLabelText('Ebook')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBe(412)
  })

  it('names its place in its series under the author, lists the series, and fills the series fields', async () => {
    await openAudiobook(privateAudiobook({ details: { ...NO_DETAILS, series: 'The Expanse', seriesNumber: 3 } }))
    await expect.element(main.getByTestId('private-book-series')).toHaveTextContent('Book 3 of The Expanse')
    await expect.element(main.getByText('The Expanse, book 3')).toBeVisible()
    const details = page.getByRole('region', { name: 'Cover and details' })
    await expect.element(details.getByRole('textbox', { name: 'Series', exact: true })).toHaveValue('The Expanse')
    await expect.element(details.getByRole('textbox', { name: 'Number in series' })).toHaveValue('3')
  })

  it('offers no text direction in its details, as an audiobook has no pages', async () => {
    await openAudiobook()
    await expect.element(page.getByRole('region', { name: 'Cover and details' })).toBeVisible()
    expect(page.getByTestId('private-book-details-direction').query()).toBeNull()
    expect(page.getByTestId('private-book-details-language').query()).toBeNull()
  })

  it('shows the reader’s journal of the audiobook', async () => {
    await openAudiobook()
    const journal = page.getByTestId('book-journal')
    await expect
      .element(journal.getByRole('link', { name: 'Open journal (0 entries)' }))
      .toHaveAttribute('href', `/account/journal?book=${SLUG}`)
  })

  it('leads to shelves suggested for this one audiobook', async () => {
    await openAudiobook()
    await expect
      .element(main.getByTestId('book-suggest-shelves'))
      .toHaveAttribute('href', `/account/organise?book=${BOOK_ID}`)
  })

  it('shows the audiobook’s reading status', async () => {
    await openAudiobook()
    await expect.element(main.getByRole('combobox', { name: 'Status' })).toHaveValue('did_not_finish')
    await expect.element(main.getByTestId('book-status-line')).toHaveTextContent('Stopped')
  })

  it('offers the audiobook for download with its size, beside Listen', async () => {
    await openAudiobook()
    await expect.element(main.getByTestId('audio-download-offline')).toHaveTextContent('Download for offline · 30 MB')
  })

  it('plays a downloaded audiobook from the device, and stops it when the download is removed', async () => {
    const book = privateAudiobook({ files: [{ n: 1, bytes: 2048, mediaType: 'audio/mp4' }], audioBytes: 2048 })
    await keepAudioCopy(book)
    await openAudiobook(book)
    await expect.element(main.getByText('Downloaded · 2 KB')).toBeVisible()
    const audio = page.getByTestId('audio-element')
    await userEvent.click(main.getByRole('button', { name: 'Listen' }))
    await expect.poll(() => (audio.element() as HTMLAudioElement).getAttribute('src')).toMatch(/^blob:/)
    await userEvent.click(main.getByRole('button', { name: 'Remove download' }))
    await expect.poll(() => (audio.element() as HTMLAudioElement).getAttribute('src')).toBeNull()
  })

  it('offers each of its files to download as it was uploaded, with its number, format and size', async () => {
    await openAudiobook(
      privateAudiobook({
        type: 'mp3',
        fileCount: 2,
        files: [
          { n: 1, bytes: 512 * 1024 * 1024, mediaType: 'audio/mpeg' },
          { n: 2, bytes: 300 * 1024, mediaType: 'audio/mpeg' },
        ],
      }),
    )
    const files = page.getByTestId('private-audiobook-files')
    await expect.element(files.getByRole('heading', { name: 'Your files' })).toBeVisible()
    const links = files.getByTestId('private-audiobook-file')
    expect(links.all()).toHaveLength(2)
    await expect.element(links.nth(0)).toHaveTextContent('File 1 · MP3 · 512 MB')
    await expect.element(links.nth(0)).toHaveAttribute('href', `/account/books/${BOOK_ID}/audio/1?download=1`)
    /** No `download` attribute: with it, a refusal or a sign-in redirect would be saved as a file, unread. */
    await expect.element(links.nth(0)).not.toHaveAttribute('download')
    await expect.element(links.nth(1)).toHaveTextContent('File 2 · MP3 · 300 KB')
    await expect.element(links.nth(1)).toHaveAttribute('href', `/account/books/${BOOK_ID}/audio/2?download=1`)
  })

  it('names an M4B file as M4B', async () => {
    await openAudiobook()
    await expect.element(page.getByTestId('private-audiobook-file')).toHaveTextContent('File 1 · M4B · 30 MB')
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

describe('the private audiobook page’s paired ebook', () => {
  const pairRegion = page.getByRole('region', { name: 'Paired ebook' })

  it('names the paired ebook above the chapters, links it, and unpairs through a form', async () => {
    await openAudiobook(
      privateAudiobook({ pair: { ebook: { id: EBOOK_ID, title: 'The Waves', author: 'V. Woolf' }, choices: [] } }),
    )
    await expect.element(pairRegion).toBeVisible()
    expect(pairRegion.element().textContent).toContain('Paired with The Waves by V. Woolf')
    await expect
      .element(pairRegion.getByRole('link', { name: 'Read The Waves' }))
      .toHaveAttribute('href', `/account/books/${EBOOK_ID}`)
    const unpair = pairRegion.getByRole('button', { name: 'Unpair' })
    await expect.element(unpair).toBeVisible()
    const form = unpair.element().closest('form')
    expect(form?.getAttribute('method')).toBe('post')
    expect(form && Object.fromEntries(new FormData(form))).toEqual({ intent: 'unpair' })
    expect(pairRegion.getByRole('combobox').query()).toBeNull()
    const sections = [...main.element().querySelectorAll('section')].map((s) => s.getAttribute('aria-labelledby'))
    expect(sections.indexOf('pair-title')).toBeLessThan(sections.indexOf('chapters-title'))
    expect(sections.indexOf('pair-title')).toBeGreaterThan(-1)
  })

  it('offers the reader’s ebooks, best first with the suggested one chosen, and pairs through a form', async () => {
    await openAudiobook(
      privateAudiobook({
        pair: {
          ebook: null,
          choices: [
            { id: BOOK_ID, title: 'Orlando', author: 'Virginia Woolf' },
            { id: EBOOK_ID, title: 'The Waves: A Novel', author: 'Virginia Woolf' },
          ],
        },
      }),
    )
    await expect
      .element(pairRegion.getByText('Pair it with the ebook to switch between reading and listening.'))
      .toBeVisible()
    const select = pairRegion.getByRole('combobox', { name: 'Ebook' })
    await expect.element(select).toHaveValue(EBOOK_ID)
    const options = [...(select.element() as HTMLSelectElement).options].map((o) => [o.value, o.text])
    expect(options).toEqual([
      [EBOOK_ID, 'The Waves: A Novel · Virginia Woolf'],
      [BOOK_ID, 'Orlando · Virginia Woolf'],
    ])
    const pair = pairRegion.getByRole('button', { name: 'Pair' })
    const form = pair.element().closest('form')
    expect(form?.getAttribute('method')).toBe('post')
    expect(form && Object.fromEntries(new FormData(form))).toEqual({ intent: 'pair', ebook: EBOOK_ID })
    await userEvent.selectOptions(select, BOOK_ID)
    expect(form && Object.fromEntries(new FormData(form))).toEqual({ intent: 'pair', ebook: BOOK_ID })
  })

  it('chooses nothing ahead when no title matches', async () => {
    await openAudiobook(
      privateAudiobook({
        pair: {
          ebook: null,
          choices: [
            { id: BOOK_ID, title: 'Orlando', author: 'Someone' },
            { id: EBOOK_ID, title: 'Apple', author: 'Someone' },
          ],
        },
      }),
    )
    const select = pairRegion.getByRole('combobox', { name: 'Ebook' })
    await expect.element(select).toHaveValue('')
    await expect.element(select.getByRole('option', { name: 'Choose an ebook' })).toBeInTheDocument()
  })

  it('says to import the ebook when the reader has none to pair', async () => {
    await openAudiobook()
    await expect.element(pairRegion).toBeVisible()
    expect(pairRegion.element().textContent).toContain(
      'Import this book’s EPUB, PDF or Markdown to pair it with this audiobook.',
    )
    await expect
      .element(pairRegion.getByRole('link', { name: 'Import this book’s EPUB, PDF or Markdown' }))
      .toHaveAttribute('href', '/account/books')
    expect(pairRegion.getByRole('combobox').query()).toBeNull()
  })

  it('says a pair was refused because the ebook is taken', async () => {
    await openAudiobook(privateAudiobook(), '?error=taken')
    await expect
      .element(main.getByRole('alert'))
      .toHaveTextContent('That ebook is already paired with another audiobook. Unpair it there first.')
  })
})

describe('the private audiobook page’s chapter matches', () => {
  const paired = () =>
    privateAudiobook({
      pair: {
        ebook: { id: EBOOK_ID, title: 'The Waves', author: 'V. Woolf' },
        choices: [],
        chapterMap: {
          ebookId: EBOOK_ID,
          ebookSlug: privateBookSlug(EBOOK_ID),
          textChapters: [
            { slug: 'contents', title: 'Contents' },
            { slug: 'one', title: 'Chapter One' },
          ],
          map: [1, null],
        },
      },
    })
  const editor = page.getByTestId('chapter-map-edit')

  it('says under each chapter which ebook chapter it is read in, or that it isn’t in the ebook', async () => {
    await openAudiobook(paired())
    await expect.element(departure.getByTestId('chapter-map-match')).toHaveTextContent('In the ebook: Chapter One')
    await expect.element(atSea.getByTestId('chapter-map-match')).toHaveTextContent('Not in the ebook')
  })

  it('offers a link to edit the matches, and renders no editor until it is followed', async () => {
    await openAudiobook(paired())
    await expect
      .element(chapters.getByRole('link', { name: 'Edit chapter matches' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}?edit=chapters#chapter-map-edit`)
    expect(editor.query()).toBeNull()
  })

  it('edits the matches in a form with one select per chapter, the stored match chosen', async () => {
    await openAudiobook(paired(), '?edit=chapters')
    const first = editor.getByRole('combobox', { name: '1. Departure' })
    const second = editor.getByRole('combobox', { name: '2. At Sea' })
    await expect.element(first).toHaveValue('1')
    await expect.element(second).toHaveValue('')
    const options = [...(first.element() as HTMLSelectElement).options].map((o) => [o.value, o.text])
    expect(options).toEqual([
      ['', 'Not in the ebook'],
      ['0', '1. Contents'],
      ['1', '2. Chapter One'],
    ])
    const save = editor.getByRole('button', { name: 'Save' }).element().closest('form')
    expect(save?.getAttribute('method')).toBe('post')
    expect(save && Object.fromEntries(new FormData(save))).toEqual({ intent: 'chapter-map', c1: '1', c2: '' })
    await userEvent.selectOptions(second, '0')
    expect(save && Object.fromEntries(new FormData(save))).toEqual({ intent: 'chapter-map', c1: '1', c2: '0' })
    const again = editor.getByRole('button', { name: 'Match again' }).element().closest('form')
    expect(again?.getAttribute('method')).toBe('post')
    expect(again && Object.fromEntries(new FormData(again))).toEqual({ intent: 'rematch' })
    await expect
      .element(editor.getByRole('link', { name: 'Cancel' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}#chapters-title`)
    expect(chapters.getByRole('link', { name: 'Edit chapter matches' }).query()).toBeNull()
  })

  it('shows neither the matches nor the editor while unpaired, even when asked to edit them', async () => {
    await openAudiobook(privateAudiobook(), '?edit=chapters')
    await expect.element(departure).toBeVisible()
    expect(chapters.element().textContent).not.toContain('in the ebook')
    expect(editor.query()).toBeNull()
    expect(chapters.getByRole('link', { name: 'Edit chapter matches' }).query()).toBeNull()
  })

  it('says the matches were saved', async () => {
    await openAudiobook(paired(), '?status=chapters-saved')
    await expect.element(main.getByRole('status')).toHaveTextContent('Chapter matches saved.')
  })
})

describe('the private audiobook page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  /** The fixture audiobook with its title, names, description and chapters written by `data`. */
  const audiobook = (data: Data, input: Parameters<typeof privateAudiobook>[0] = {}) =>
    privateAudiobook({
      title: data('The Waves'),
      author: data('Virginia Woolf'),
      narrator: data('Juliet Stevenson'),
      details: { ...NO_DETAILS, description: data('Six voices, one life.') },
      chapters: [
        { position: 1, title: data('Departure'), fileN: 1, startMs: 0, durationMs: 600_000 },
        { position: 2, title: data('At Sea'), fileN: 1, startMs: 600_000, durationMs: 1_200_000 },
      ],
      ...input,
    })

  const paired = (data: Data) => ({
    ebook: { id: EBOOK_ID, title: data('The Waves'), author: data('V. Woolf') },
    choices: [],
    chapterMap: {
      ebookId: EBOOK_ID,
      ebookSlug: privateBookSlug(EBOOK_ID),
      textChapters: [
        { slug: 'contents', title: data('Contents') },
        { slug: 'one', title: data('Chapter One') },
      ],
      map: [1, null],
    },
  })

  const STATES: [string, { book: (data: Data) => PrivateAudiobookPage; query?: string; ready: string }][] = [
    ['with no ebook to pair', { book: (data) => audiobook(data), ready: 'audiobook-pair-import' }],
    [
      'with ebooks to choose from, imported, its cover missing',
      {
        book: (data) =>
          audiobook(data, {
            pair: {
              ebook: null,
              choices: [
                { id: BOOK_ID, title: data('Orlando'), author: data('Someone') },
                { id: EBOOK_ID, title: data('Apple'), author: data('Someone') },
              ],
            },
          }),
        query: '?status=imported&cover=type',
        ready: 'audiobook-pair-ebook',
      },
    ],
    [
      'paired, in MP3 files, with a cover',
      {
        book: (data) =>
          audiobook(data, {
            withCover: true,
            type: 'mp3',
            fileCount: 2,
            files: [
              { n: 1, bytes: 512 * 1024, mediaType: 'audio/mpeg' },
              { n: 2, bytes: 12 * 1024 * 1024, mediaType: 'audio/mpeg' },
            ],
            audioBytes: 12.5 * 1024 * 1024,
            audioMs: 4_000_000,
            details: { ...NO_DETAILS, series: data('Novels'), seriesNumber: 3 },
            pair: paired(data),
          }),
        ready: 'chapter-map-edit-link',
      },
    ],
    [
      'editing its chapter matches',
      { book: (data) => audiobook(data, { pair: paired(data) }), query: '?edit=chapters', ready: 'chapter-map-save' },
    ],
  ]

  async function openState({ book, query, ready }: (typeof STATES)[number][1], data: Data, locale?: 'en-XA') {
    const router = await openAudiobook(book(data), query, { locale })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(page.getByTestId(ready)).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})

describe('the private audiobook page’s transcript', () => {
  const region = page.getByTestId('audiobook-transcript')
  const EBOOK = { id: EBOOK_ID, title: 'The Waves', author: 'V. Woolf' }
  const PART: Extract<TranscriptView, { state: 'waiting' | 'stopped' | 'failed' | 'done' }> = {
    state: 'waiting',
    source: 'server',
    done: 34,
    pieces: 120,
    problem: null,
    marks: null,
  }
  const withTranscript = (transcript: TranscriptView | null, paired = true) =>
    privateAudiobook({ pair: { ebook: paired ? EBOOK : null, choices: [], transcript } })
  const open = (transcript: TranscriptView | null, paired = true, query = '') =>
    openAudiobook(withTranscript(transcript, paired), query)
  /** What the form of a button posts. */
  const posts = (name: string) => {
    const form = region.getByRole('button', { name }).element().closest('form')
    expect(form?.getAttribute('method')).toBe('post')
    return form && Object.fromEntries(new FormData(form))
  }

  it('offers what is set up, says where the audio goes, and starts through a form', async () => {
    await open({ state: 'none', sources: ['server', 'openai'] })
    const choice = region.getByRole('group', { name: 'Transcribe it with' })
    await expect.element(choice.getByRole('radio', { name: 'This server' })).toBeChecked()
    await expect
      .element(choice.getByRole('radio', { name: 'This server' }))
      .toHaveAccessibleDescription(/goes to the transcription service that this Folio’s operator set up/)
    const openAi = choice.getByRole('radio', { name: 'OpenAI, on your key' })
    await expect
      .element(openAi)
      .toHaveAccessibleDescription(
        'The audio goes to OpenAI. OpenAI bills you by the minute, and sentence marks are less exact.',
      )
    expect(posts('Transcribe')).toEqual({ intent: 'transcribe', source: 'server' })
    await userEvent.click(openAi)
    expect(posts('Transcribe')).toEqual({ intent: 'transcribe', source: 'openai' })
    const sections = [...main.element().querySelectorAll('section')].map((s) => s.getAttribute('aria-labelledby'))
    expect(sections.indexOf('transcript-title')).toBe(sections.indexOf('pair-title') + 1)
  })

  it('offers only what is set up, and says what is missing when nothing is', async () => {
    await open({ state: 'none', sources: ['openai'] })
    await expect.element(region.getByRole('radio')).toHaveAccessibleName('OpenAI, on your key')
    document.body.replaceChildren()
    await open({ state: 'none', sources: [] })
    await expect.element(region.getByRole('link', { name: 'API keys' })).toHaveAttribute('href', '/account/api-keys')
    expect(region.getByRole('button').query()).toBeNull()
  })

  it('shows how far it got, and stops through a form', async () => {
    await open(PART)
    await expect.element(region.getByText('Transcribed 34 of 120 parts')).toBeVisible()
    const progress = region.getByRole('progressbar', { name: 'Transcribing the audiobook' })
    expect((progress.element() as HTMLProgressElement).position).toBeCloseTo(34 / 120)
    expect(posts('Stop')).toEqual({ intent: 'transcript-stop' })
    expect(region.getByRole('button', { name: 'Delete transcript' }).query()).toBeNull()
  })

  it('says why the last try failed while it goes on trying', async () => {
    await open({ ...PART, problem: 'unreachable' })
    await expect
      .element(region.getByTestId('audiobook-transcript-problem'))
      .toHaveTextContent('The transcription service couldn’t be reached. Folio tries again by itself.')
  })

  it('says how far a stopped one got, to continue or delete', async () => {
    await open({ ...PART, state: 'stopped' })
    await expect.element(region.getByText('Stopped after 34 of 120 parts.')).toBeVisible()
    expect(posts('Continue')).toEqual({ intent: 'transcript-resume' })
    expect(posts('Delete transcript')).toEqual({ intent: 'transcript-delete' })
  })

  it.each([
    ['server', 'no_model', /doesn’t have the model, or isn’t at the address/],
    ['server', 'no_times', /doesn’t say when each word is said/],
    ['openai', 'key_rejected', /OpenAI didn’t accept your key/],
    ['openai', 'billing', /no credit left/],
    ['openai', 'bad_audio', /couldn’t be read/],
  ] as const)('says why one made with %s failed: %s', async (source, problem, reason) => {
    await open({ ...PART, state: 'failed', source, problem, done: 1, pieces: 1 })
    const text = region.getByTestId('audiobook-transcript-progress')
    await expect.element(text).toBeVisible()
    expect(text.element().textContent).toMatch(/^Failed after 1 of 1 part\./)
    expect(text.element().textContent).toMatch(reason)
    await expect.element(region.getByRole('button', { name: 'Continue' })).toBeVisible()
  })

  it('counts the sentences a finished one marks', async () => {
    await open({ ...PART, state: 'done', done: 120, marks: { matched: 4812, sentences: 5003 } })
    await expect.element(region.getByText('Marks 4,812 of 5,003 sentences as the narrator reads.')).toBeVisible()
    await expect.element(region.getByRole('button')).toHaveAccessibleName('Delete transcript')
  })

  it('says when the transcript is of another book, and when there is no ebook to mark', async () => {
    await open({ ...PART, state: 'done', marks: { matched: 0, sentences: 5003 } })
    await expect.element(region.getByText(/The transcript doesn’t match this ebook/)).toBeVisible()
    document.body.replaceChildren()
    await open({ ...PART, state: 'done' }, false)
    await expect.element(region.getByText(/Pair an ebook, and its sentences are marked/)).toBeVisible()
    expect(region.getByRole('button', { name: 'Match again' }).query()).toBeNull()
  })

  it('offers to match again when the marks weren’t made', async () => {
    await open({ ...PART, state: 'done' })
    await expect.element(region.getByText(/sentences aren’t marked yet/)).toBeVisible()
    expect(posts('Match again')).toEqual({ intent: 'transcript-match' })
  })

  it('leaves the section out of an audiobook with timings of its own', async () => {
    await open(null)
    await expect.element(page.getByRole('region', { name: 'Paired ebook' })).toBeVisible()
    expect(region.query()).toBeNull()
  })

  /** Takes over the clock that asks how far the transcript got, and no other, and answers what moves it on. */
  function askingClock() {
    const real = globalThis.setInterval
    let tick = () => {}
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== ASK_EVERY_MS) return real(run, ms)
      tick = run
      return 0
    }) as typeof setInterval)
    return () => tick()
  }

  it('asks how far it got while the tab is in view, and loads the page again once it is done', async () => {
    const tick = askingClock()
    await open(PART)
    await expect.element(region.getByText('Transcribed 34 of 120 parts')).toBeVisible()
    const loads = server.getPrivateBookPage.mock.calls.length
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    server.getTranscript.mockResolvedValue({ ...PART, done: 35 })
    tick()
    expect(server.getTranscript).not.toHaveBeenCalled()
    visibility.mockReturnValue('visible')
    tick()
    await expect.element(region.getByText('Transcribed 35 of 120 parts')).toBeVisible()
    expect(server.getPrivateBookPage).toHaveBeenCalledTimes(loads)

    const done: TranscriptView = { ...PART, state: 'done', done: 120, marks: { matched: 1, sentences: 1 } }
    server.getTranscript.mockResolvedValue(done)
    server.getPrivateBookPage.mockResolvedValue({
      format: 'audio',
      page: withTranscript(done),
      rating: READY,
      status: STATUS,
      journal: { state: 'ready', note: null, entries: [], total: 0 },
    })
    tick()
    await expect.element(region.getByText('Marks 1 of 1 sentence as the narrator reads.')).toBeVisible()
    expect(server.getPrivateBookPage).toHaveBeenCalledTimes(loads + 1)
  })

  it('keeps the page, and goes on asking, when asking fails', async () => {
    const tick = askingClock()
    await open(PART)
    await expect.element(region.getByText('Transcribed 34 of 120 parts')).toBeVisible()
    const title = page.getByRole('textbox', { name: 'Title', exact: true })
    await userEvent.fill(title, 'Half-written')
    server.getTranscript.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    tick()
    server.getTranscript.mockResolvedValue({ ...PART, done: 36 })
    await expect.poll(() => server.getTranscript.mock.results.length).toBe(1)
    tick()
    await expect.element(region.getByText('Transcribed 36 of 120 parts')).toBeVisible()
    await expect.element(title).toHaveValue('Half-written')
  })

  it('stops saying that it is transcribing once it isn’t', async () => {
    await open({ ...PART, state: 'done', marks: { matched: 1, sentences: 2 } }, true, '?status=transcribing')
    await expect.element(region).toBeVisible()
    expect(main.getByText(/It goes on when you leave this page/).query()).toBeNull()
  })

  it.each([
    ['?status=transcribing', 'status', 'Transcribing the audiobook. It goes on when you leave this page.'],
    ['?status=transcript-stopped', 'status', 'Stopped. What is transcribed is kept, so you can continue later.'],
    ['?status=transcript-deleted', 'status', 'Transcript deleted, with the sentence marks made from it.'],
    [
      '?error=transcript-changed',
      'alert',
      'The transcript had already changed, so nothing was done. This is how it stands now.',
    ],
    ['?error=transcript-limit', 'alert', 'You’ve started as many transcripts as a day allows. Try again tomorrow.'],
  ] as const)('says what came of a form: %s', async (query, role, text) => {
    await open(PART, true, query)
    await expect.element(main.getByRole(role).first()).toHaveTextContent(text)
  })

  it.each([
    ['to start', { state: 'none', sources: ['server', 'openai'] }],
    ['with nothing set up', { state: 'none', sources: [] }],
    ['under way', { ...PART, problem: 'busy' }],
    ['failed', { ...PART, state: 'failed', problem: 'billing' }],
    ['done', { ...PART, state: 'done', marks: { matched: 4812, sentences: 5003 } }],
  ] satisfies [string, TranscriptView][])(
    'has no accessibility problems %s, and is translated',
    async (_name, view) => {
      await open(view)
      await expect.element(region).toBeVisible()
      await expectNoAxeViolations()
      document.body.replaceChildren()
      await openAudiobook(withTranscript(view), '', { locale: 'en-XA' })
      await expect.element(region).toBeVisible()
      expect(untranslatedWords(visibleText(region.element() as HTMLElement))).toEqual([])
    },
  )
})
