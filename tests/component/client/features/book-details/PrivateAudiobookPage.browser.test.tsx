import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { writeEpisode } from '~/client/features/player/position-store'
import { Route } from '~/routes/account/books/$id/index'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import type { ShelvesState } from '~/shared/shelves/contract'
import { BOOK_ID, EBOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { clearAudioCopies, keepAudioCopy } from '../../../../support/client/audio-copies'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { mountRoute } from '../../../../support/client/router'
import { accented, intlDateWords, intlWords, settleCovers } from '../../../../support/client/text-states'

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

async function openAudiobook(
  book: PrivateAudiobookPage = privateAudiobook(),
  query = '',
  { status = STATUS, locale }: { status?: BookStatusState; locale?: 'en-XA' } = {},
) {
  server.getPrivateBookPage.mockResolvedValue({
    format: 'audio',
    page: book,
    rating: READY,
    status,
    journal: { state: 'ready', note: null, entries: [], total: 0 },
  })
  return mountRoute(
    Route,
    '/account/books/$id/',
    { sourceUrl: null },
    {
      url: `/account/books/${BOOK_ID}${query}`,
      context: { viewer: { username: 'ada' }, ...(locale && { locale }) },
      wrap: withPlayer,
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

  it('has no accessibility problems', async () => {
    await openAudiobook()
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('The Waves')
    await expect.element(departure).toBeVisible()
    await expectNoAxeViolations()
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
