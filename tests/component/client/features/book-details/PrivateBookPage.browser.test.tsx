import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Applied, LookupMatch, UploadedCover } from '~/client/features/book-details/details-client'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { writeEpisode } from '~/client/features/player/position-store'
import { Route } from '~/routes/account/books/$id/index'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import type { BookSearchHit } from '~/shared/content/book-search'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { DetailsOffer } from '~/shared/content/details-offer'
import type { PrivateBookPage } from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'
import type { KoreaderState } from '~/shared/koreader/source'
import type { QueueState } from '~/shared/listen-queue/contract'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import type { ShelvesState } from '~/shared/shelves/contract'
import { detailsOffer } from '../../../../fixtures/details-offers'
import coverJpgUrl from '../../../../fixtures/images/cover.jpg?url'
import fieldNotesUrl from '../../../../fixtures/imports/field-notes.epub?url'
import { AUDIOBOOK_ID, BOOK_ID, PAIRED_AUDIOBOOK, privateBook } from '../../../../fixtures/private-books'
import type { ErrorAnswer } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { playAtOnce, withPlayer } from '../../../../support/client/player'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'
import { accented, settleCovers } from '../../../../support/client/text-states'

/** The page's loader and the shelf picker's list are server functions; the page's POST is server code too. */
const server = vi.hoisted(() => ({
  getPrivateBookPage: vi.fn<() => Promise<unknown>>(),
  getShelves: vi.fn<() => Promise<ShelvesState>>(),
  getListenQueue: vi.fn<() => Promise<QueueState>>(),
}))
vi.mock('~/server/account-functions', () => server)
vi.mock('~/server/book-details/actions', () => ({ handleBookForm: vi.fn() }))
/** The in-book search asks the server for text hits; read aloud fetches a chapter's text, unused here. */
const functions = vi.hoisted(() => ({
  searchInBook: vi.fn<(input: { data: { book: string; q: string } }) => Promise<BookSearchHit[]>>(),
}))
vi.mock('~/server/functions', () => ({ searchInBook: functions.searchInBook, getSpeechChapter: vi.fn() }))

const READY: RatingState = { state: 'ready', stars: null }
const STATUS: BookStatusState = { state: 'ready', status: 'to_read', reads: 0, finishedAt: null, stopped: null }
const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }
const SLUG = privateBookSlug(BOOK_ID)

const realFetch = globalThis.fetch.bind(globalThis)
let fetchSpy: MockInstance<typeof fetch>

/** A JSON answer from one of the page's endpoints. */
const answer = (status: number, body: unknown) => Response.json(body, { status })

/** Answers each request whose path starts with a key, in turn; any other request fails as the network would. */
function answerWith(routes: Record<string, () => Response | Promise<Response>>) {
  fetchSpy.mockImplementation(async (input) => {
    const url = String(input)
    const path = url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url
    const route = Object.keys(routes).find((key) => path.startsWith(key))
    if (route) return (routes[route] as () => Response | Promise<Response>)()
    throw new TypeError('Failed to fetch')
  })
}

const posted = (path: string) => fetchSpy.mock.calls.filter(([input]) => String(input).includes(path))

/** The cover fixture as a file the reader picks, read with the real fetch: the spy fails what it isn't told to answer. */
const coverFile = async () =>
  new File([await (await realFetch(coverJpgUrl)).arrayBuffer()], 'cover.jpg', { type: 'image/jpeg' })

beforeEach(async () => {
  localStorage.clear()
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
  server.getShelves.mockResolvedValue({ state: 'ready', shelves: [] })
  functions.searchInBook.mockResolvedValue([])
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

async function openBook(
  book: PrivateBookPage = privateBook(),
  query = '',
  rating: RatingState = READY,
  journal: JournalSummaryState = NO_JOURNAL,
  koreader: KoreaderState = NO_KOREADER,
  offer: DetailsOffer | null = null,
) {
  server.getPrivateBookPage.mockResolvedValue({
    format: 'text',
    page: book,
    rating,
    status: STATUS,
    journal,
    koreader,
    offer,
  })
  return mountRoute(
    Route,
    '/account/books/$id/',
    { sourceUrl: null },
    { url: `/account/books/${BOOK_ID}${query}`, context: SIGNED_IN, wrap: withPlayer },
  )
}

const main = page.getByRole('main')
const title = page.getByRole('heading', { level: 1 })
const toast = page.getByTestId('toast')
const detailsRegion = page.getByRole('region', { name: 'Cover and details' })
const findButton = detailsRegion.getByRole('button', { name: 'Find cover and details' })
const lookupPanel = page.getByRole('region', { name: 'Find cover and details' })

const NO_JOURNAL: JournalSummaryState = { state: 'ready', note: null, entries: [], total: 0 }
const NO_KOREADER: KoreaderState = { enabled: false, linked: false, at: null }

describe('the private book page: the listening queue', () => {
  it('offers Add to queue beside Add to shelf, and shows In queue for a queued book', async () => {
    server.getListenQueue.mockResolvedValue({
      state: 'ready',
      items: [{ book: SLUG, title: 'Notes', author: 'Ada', kind: 'book', href: `/account/books/${BOOK_ID}` }],
    })
    await openBook()
    await expect.element(page.getByTestId('book-add-to-shelf')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'In queue' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the private book page: suggested shelves', () => {
  it('leads from beside Add to shelf to the Organise page for this one book', async () => {
    await openBook()
    await expect
      .element(page.getByRole('link', { name: 'Suggest shelves' }))
      .toHaveAttribute('href', `/account/organise?book=${BOOK_ID}`)
  })
})

describe('the private book page', () => {
  it('shows the reader’s journal of the book with its note and entries', async () => {
    await openBook(privateBook(), '', READY, {
      state: 'ready',
      note: 'A first novel.',
      entries: [
        {
          id: 'e1',
          book: SLUG,
          day: '2026-12-02',
          text: 'Rachel sets sail.',
          source: 'mine',
          question: null,
          createdAt: '2026-12-02T10:00:00.000Z',
          updatedAt: '2026-12-02T10:00:00.000Z',
        },
      ],
      total: 1,
    })
    const journal = main.getByTestId('book-journal')
    await expect.element(journal.getByTestId('book-journal-note')).toHaveTextContent('A first novel.')
    await expect
      .element(journal.getByTestId('book-journal-entry'))
      .toHaveTextContent('Wednesday, 2 December 2026Rachel sets sail.')
    await expect
      .element(journal.getByRole('link', { name: 'Open journal (1 entry)' }))
      .toHaveAttribute('href', `/account/journal?book=${SLUG}`)
  })

  it('shows the book: its title, author, description, facts, contents and a way to start reading', async () => {
    await openBook()
    await expect.element(title).toHaveTextContent('The Voyage Out')
    expect(server.getPrivateBookPage).toHaveBeenCalledWith({ data: { id: BOOK_ID } })
    await expect.element(main.getByText('Virginia Woolf', { exact: true })).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'My books' })).toHaveAttribute('href', '/account/books')
    await expect.element(main.getByText('A ship sails for South America.').first()).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'Read more' })).toHaveAttribute('href', '#about')
    const facts = main.getByRole('definition')
    await expect.element(facts.nth(0)).toHaveTextContent('2')
    await expect.element(facts.nth(1)).toHaveTextContent('English')
    await expect.element(facts.nth(2)).toHaveTextContent('14 Mar 2026')
    await expect
      .element(main.getByRole('link', { name: 'Start reading' }))
      .toHaveAttribute('href', `/read/${SLUG}/chapter-1`)
    const contents = page.getByRole('region', { name: 'Contents' })
    await expect.element(contents.getByRole('link', { name: '01 The Thames' })).toBeVisible()
    await expect
      .element(contents.getByRole('link', { name: '02 The Euphrosyne' }))
      .toHaveAttribute('href', `/read/${SLUG}/chapter-2`)
    await expect
      .element(page.getByRole('region', { name: 'About this book' }).getByText('Rachel learns to think.'))
      .toBeVisible()
    await expect.element(main.getByRole('button', { name: 'Delete The Voyage Out' })).toBeVisible()
    await expect
      .element(main.getByText('Deleted books are removed at once. Nightly backups keep a copy for up to eight months.'))
      .toBeVisible()
  })

  it('says what an import filled in from the book’s ISBN', async () => {
    await openBook(privateBook({ withCover: true }), '?status=imported&filled=cover,description')
    await expect.element(page.getByTestId('private-book-imported')).toBeVisible()
    await expect
      .element(page.getByTestId('book-details-filled'))
      .toHaveTextContent('Added a cover and a description from the book’s ISBN. Change them under Cover and details.')
  })

  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await mountRoute(
      Route,
      '/account/books/$id/',
      { sourceUrl: null },
      { url: `/account/books/${BOOK_ID}`, context: { viewer: null }, wrap: withPlayer },
    )
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: `/account/books/${BOOK_ID}` })
    expect(server.getPrivateBookPage).not.toHaveBeenCalled()
  })

  it('offers to add a description when the book has none, with no About section', async () => {
    await openBook(privateBook({ details: NO_DETAILS }))
    await expect.element(main.getByText(/^No description yet\./)).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'Add one' })).toHaveAttribute('href', '#details')
    expect(page.getByRole('region', { name: 'About this book' }).query()).toBeNull()
    expect(main.getByRole('link', { name: 'Read more' }).query()).toBeNull()
  })

  it('lists the ISBN, publisher and year among the facts, and a link to Open Library', async () => {
    await openBook(
      privateBook({
        details: {
          ...NO_DETAILS,
          description: 'Short.',
          isbn: '9780141182827',
          publisher: 'Penguin',
          publishedYear: 1915,
        },
        openLibraryWork: 'OL123W',
      }),
    )
    const facts = main.getByRole('term')
    await expect.element(facts.nth(3)).toHaveTextContent('ISBN')
    await expect.element(main.getByRole('definition').nth(3)).toHaveTextContent('9780141182827')
    await expect.element(main.getByRole('definition').nth(4)).toHaveTextContent('Penguin')
    await expect.element(main.getByRole('definition').nth(5)).toHaveTextContent('1915')
    await expect
      .element(main.getByRole('link', { name: 'Details from Open Library' }))
      .toHaveAttribute('href', 'https://openlibrary.org/works/OL123W')
    expect(main.getByRole('link', { name: 'Read more' }).query()).toBeNull()
  })

  it('names the book’s place in its series under the author, and lists the series among the facts', async () => {
    await openBook(privateBook({ details: { ...NO_DETAILS, series: 'The Expanse', seriesNumber: 2 } }))
    await expect.element(main.getByTestId('private-book-series')).toHaveTextContent('Book 2 of The Expanse')
    await expect
      .element(main.getByRole('link', { name: 'Book 2 of The Expanse' }))
      .toHaveAttribute('href', '/library?q=The+Expanse&sort=series')
    await expect.element(main.getByTestId('private-book-series-link')).toBeVisible()
    await expect.element(main.getByRole('term').nth(3)).toHaveTextContent('Series')
    await expect.element(main.getByRole('definition').nth(3)).toHaveTextContent('The Expanse, book 2')
  })

  it('says only the series when the book has no number in it', async () => {
    await openBook(privateBook({ details: { ...NO_DETAILS, series: 'The Expanse' } }))
    await expect.element(main.getByTestId('private-book-series')).toHaveTextContent('Part of The Expanse')
  })

  it('says nothing of a series when the book is in none', async () => {
    await openBook()
    await expect.element(title).toHaveTextContent('The Voyage Out')
    expect(main.getByTestId('private-book-series').query()).toBeNull()
  })

  it('shows the notices the form posted back, with failures as alerts', async () => {
    await openBook(privateBook(), '?status=saved&error=invalid-isbn')
    await expect.element(main.getByRole('status').filter({ hasText: 'Details saved.' })).toBeVisible()
    await expect
      .element(main.getByRole('alert'))
      .toHaveTextContent('That ISBN isn’t valid. Check it, or leave it empty.')
  })

  it('shows the book’s reading status under the rating', async () => {
    await openBook()
    await expect.element(main.getByRole('combobox', { name: 'Status' })).toHaveValue('to_read')
  })

  it('has no archive button and no article line, as a book is never archived', async () => {
    await openBook()
    await expect.element(main.getByTestId('private-book-title')).toBeVisible()
    expect(main.getByTestId('article-page-archive').query()).toBeNull()
    expect(main.getByTestId('article-line').query()).toBeNull()
  })

  it('shows an unavailable rating as a note, in place of the stars', async () => {
    await openBook(privateBook(), '', { state: 'unavailable' })
    await expect.element(page.getByTestId('book-rating-unavailable')).toBeVisible()
    expect(main.getByRole('group', { name: 'Your rating' }).query()).toBeNull()
  })
})

describe('the private book page’s copy to download', () => {
  const copy = page.getByRole('region', { name: 'Your copy' })

  it('offers the book as an EPUB, as a plain link to save, saying what is and isn’t in it', async () => {
    await openBook()
    const link = copy.getByRole('link', { name: 'Download as EPUB' })
    await expect.element(link).toHaveAttribute('href', `/account/books/${BOOK_ID}/epub`)
    /** No `download` attribute: with it, the 31st download's refusal or a sign-in redirect would be saved as a file. */
    await expect.element(link).not.toHaveAttribute('download')
    await expect.element(link).toHaveAttribute('data-testid', 'private-book-epub')
    await expect
      .element(copy)
      .toMatchTextContent(
        'An EPUB built from the pages Folio keeps, with the cover, pictures, footnotes and maths. It isn’t your original file, which Folio never had. Highlights and notes aren’t in it: export them from Highlights.',
      )
    await expect.element(copy.getByRole('link', { name: 'Highlights' })).toHaveAttribute('href', '/account/highlights')
  })

  it('sits after the cover and details, and before deleting the book', async () => {
    await openBook()
    const details = page.getByRole('region', { name: 'Cover and details' }).element()
    const yours = copy.element()
    const remove = page.getByRole('region', { name: 'Delete this book' }).element()
    expect(details.compareDocumentPosition(yours) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(yours.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('the private book page’s steps to send the book to a Kindle or Kobo', () => {
  const copy = page.getByRole('region', { name: 'Your copy' })
  const steps = page.getByTestId('private-book-send')
  const article = () =>
    privateBook({ title: 'On Reading', author: 'Ada', articleUrl: 'https://example.com/on-reading', articleWords: 900 })

  /** The steps' links, each by its test id: where it goes, and whether it opens a new tab. */
  const outside = (testId: string) => {
    const element = steps.getByTestId(testId).element()
    return [element.getAttribute('href'), element.getAttribute('target'), element.getAttribute('rel')]
  }

  it('offers the steps closed at first, with links to download the EPUB and to where each reader takes it', async () => {
    await openBook()
    await expect.element(copy.getByText('Send to Kindle or Kobo')).toBeVisible()
    await expect.element(steps).not.toHaveAttribute('open')
    expect(steps.element().id).toBe('send')
    /** Chromium's share refuses EPUBs, so it gets the steps but no Share EPUB button. */
    expect(copy.getByTestId('private-book-share').query()).toBeNull()
    await userEvent.click(copy.getByText('Send to Kindle or Kobo'))
    await expect.element(steps).toHaveAttribute('open')
    const downloads = steps.getByRole('link', { name: 'Download the EPUB' }).elements()
    expect(downloads.map((link) => link.getAttribute('href'))).toEqual([
      `/account/books/${BOOK_ID}/epub`,
      `/account/books/${BOOK_ID}/epub`,
    ])
    expect(outside('private-book-send-kindle')).toEqual(['https://www.amazon.com/sendtokindle', '_blank', 'noreferrer'])
    expect(outside('private-book-send-kobo-dropbox')).toEqual([
      'https://help.kobo.com/hc/en-us/articles/360033830114-Add-books-to-your-eReader-using-Dropbox',
      '_blank',
      'noreferrer',
    ])
    expect(outside('private-book-send-kobo-drive')).toEqual([
      'https://help.kobo.com/hc/en-us/articles/15335985512983-Add-books-to-your-eReader-using-Google-Drive',
      '_blank',
      'noreferrer',
    ])
    expect(outside('private-book-send-kobo-usb')[0]).toBe(
      'https://help.kobo.com/hc/en-us/articles/360024775093-Add-non-protected-PDF-and-ePub-files-to-your-Kobo-eReader-using-your-computer',
    )
    await expect.element(steps.getByRole('heading', { name: 'Kindle', level: 3 })).toBeVisible()
    await expect.element(steps.getByRole('heading', { name: 'Kobo', level: 3 })).toBeVisible()
    await expect
      .element(
        steps.getByText('For several books, select them in the Library, choose Download EPUBs and unzip the file.'),
      )
      .toBeVisible()
    await expect.element(steps.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/library')
  })

  it('opens the steps for an address that ends in #send, keeping clear of the sticky bar', async () => {
    await openBook(privateBook(), '#send')
    await expect.element(steps).toHaveAttribute('open')
    expect(getComputedStyle(steps.element()).scrollMarginTop).not.toBe('0px')
    expect(getComputedStyle(copy.element()).scrollMarginTop).not.toBe('0px')
  })

  it('offers an article the same steps, without the line on several books', async () => {
    await openBook(article(), '#send')
    await expect.element(steps).toHaveAttribute('open')
    await expect.element(steps.getByTestId('private-book-send-kindle')).toBeVisible()
    expect(steps.getByText(/For several books/).query()).toBeNull()
  })

  it('has no accessibility violations with the steps open', async () => {
    await openBook(privateBook(), '#send')
    await expect.element(steps).toHaveAttribute('open')
    await expectNoAxeViolations(copy.element())
  })
})

describe('the private book page’s KOReader link', () => {
  const block = page.getByTestId('private-book-koreader')
  const chooseFile = page.getByTestId('private-book-koreader-file')
  const unlink = page.getByTestId('private-book-koreader-unlink')
  const UNLINKED: KoreaderState = { enabled: true, linked: false, at: null }
  const fieldNotes = async () =>
    new File([await (await realFetch(fieldNotesUrl)).arrayBuffer()], 'field-notes.epub', {
      type: 'application/epub+zip',
    })

  it('is hidden without an e-reader key that can sync', async () => {
    await openBook()
    await expect.element(page.getByRole('region', { name: 'Your copy' })).toBeVisible()
    await expect.element(block).not.toBeInTheDocument()
  })

  it('is hidden on an article, which KOReader can’t sync', async () => {
    await openBook(
      privateBook({ title: 'On Reading', author: 'Ada', articleUrl: 'https://example.com/a', articleWords: 900 }),
      '',
      READY,
      NO_JOURNAL,
      UNLINKED,
    )
    await expect.element(page.getByRole('region', { name: 'Your copy' })).toBeVisible()
    await expect.element(block).not.toBeInTheDocument()
  })

  it('links the book to a file the reader chooses, read in the browser, and says when', async () => {
    answerWith({
      [`/account/books/${BOOK_ID}/koreader`]: () => answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' }),
    })
    await openBook(privateBook(), '', READY, NO_JOURNAL, UNLINKED)
    await expect.element(block.getByRole('heading', { name: 'KOReader' })).toBeVisible()
    await expect
      .element(block)
      .toMatchTextContent(/Not linked yet: choose the EPUB or PDF you imported, so KOReader can find this book\./)
    await expect.element(unlink).not.toBeInTheDocument()
    const file = await fieldNotes()
    const bytes = new Uint8Array(await file.arrayBuffer())

    await userEvent.upload(chooseFile, file)

    await expect.element(block).toMatchTextContent(/Linked to a file on 8 Dec 2026/)
    await expect.element(page.getByRole('status').filter({ hasText: 'Linked.' })).toBeVisible()
    const [[, init]] = posted('/koreader') as [[string, RequestInit]]
    expect(JSON.parse(String(init.body))).toMatchObject({
      partialMd5: partialMd5(bytes),
      nameMd5: nameMd5('field-notes.epub'),
      format: 'epub',
    })
    await expect.element(unlink).toBeVisible()
  })

  it('says why a file wasn’t linked', async () => {
    answerWith({ [`/account/books/${BOOK_ID}/koreader`]: () => answer(500, { error: 'failed' }) })
    await openBook(privateBook(), '', READY, NO_JOURNAL, UNLINKED)
    await userEvent.upload(chooseFile, new File(['# Notes'], 'notes.md', { type: 'text/markdown' }))
    await expect.element(block.getByRole('alert')).toHaveTextContent('Choose the EPUB or PDF file you imported.')
    expect(posted('/koreader')).toEqual([])
    await userEvent.upload(chooseFile, await fieldNotes())
    await expect.element(block.getByRole('alert')).toHaveTextContent('Couldn’t link the file. Try again.')
    await expect.element(block).toMatchTextContent(/Not linked yet/)
  })

  it('has no accessibility problems, linked or not', async () => {
    await openBook(privateBook(), '', READY, NO_JOURNAL, { enabled: true, linked: true, at: '2026-11-02T09:00:00Z' })
    await expect.element(unlink).toBeVisible()
    await expectNoAxeViolations(block.element())
  })

  it('unlinks a linked book', async () => {
    answerWith({ [`/account/books/${BOOK_ID}/koreader`]: () => answer(200, { linked: false }) })
    await openBook(privateBook(), '', READY, NO_JOURNAL, { enabled: true, linked: true, at: '2026-11-02T09:00:00Z' })
    await expect.element(block).toMatchTextContent(/Linked to a file on 2 Nov 2026/)

    await unlink.click()

    await expect.element(block).toMatchTextContent(/Not linked yet/)
    const [[, init]] = posted('/koreader') as [[string, RequestInit]]
    expect(JSON.parse(String(init.body))).toEqual({ unlink: true })
    await expect.element(unlink).not.toBeInTheDocument()
  })
})

describe('a match offered for the book', () => {
  const card = page.getByRole('region', { name: 'Is this your book?' })
  const openOffer = (offer: DetailsOffer | null) => openBook(privateBook(), '', READY, NO_JOURNAL, NO_KOREADER, offer)

  it('shows the match under the header in place of the cover prompt: what it is, what it would add and where it is from', async () => {
    await openOffer(detailsOffer())
    await expect.element(card).toBeVisible()
    await expect.element(card).toHaveAttribute('data-testid', 'details-offer')
    await expect.element(card.getByText('The Voyage Out: A Novel')).toBeVisible()
    await expect.element(card.getByText('Virginia Woolf · 1915')).toBeVisible()
    await expect.element(card.getByText('Early Novels, book 1.5')).toBeVisible()
    await expect.element(card.getByText('Rachel sails for South America.')).toBeVisible()
    await expect.element(card.getByText('It would add a cover, a description, the year and the series.')).toBeVisible()
    await expect
      .element(card.getByRole('link', { name: 'See it on Open Library' }))
      .toHaveAttribute('href', 'https://openlibrary.org/works/OL39360W')
    expect(page.getByTestId('cover-prompt').query()).toBeNull()
    await expectNoAxeViolations()
  })

  it('loads nothing from another site', async () => {
    await openOffer(detailsOffer())
    await expect.element(card).toBeVisible()
    const sources = [...card.element().querySelectorAll('img, source, iframe')].map((el) => el.getAttribute('src'))
    expect(sources).toEqual([`/account/books/${BOOK_ID}/offer-cover?v=0a1b2c3d`])
  })

  it('answers with two plain forms, each naming the book for a screen reader', async () => {
    await openOffer(detailsOffer())
    for (const [testId, name, intent] of [
      ['details-offer-use', 'Add these details to The Voyage Out', 'use-offer'],
      ['details-offer-dismiss', 'Not my book (for The Voyage Out)', 'dismiss-offer'],
    ] as const) {
      const button = card.getByTestId(testId)
      await expect.element(button).toHaveAccessibleName(name)
      const form = (button.element() as HTMLButtonElement).form as HTMLFormElement
      expect([form.method, new URL(form.action).pathname]).toEqual(['post', `/account/books/${BOOK_ID}`])
      expect(Object.fromEntries(new FormData(form))).toEqual({ intent })
    }
  })

  it('shows only what a bare match has, and the start of a long description', async () => {
    const description = 'word '.repeat(200).trim()
    const bare = { source: 'google-books', author: null, year: null, series: null, cover: null } as const
    await openOffer(detailsOffer({ ...bare, description, adds: ['description'] }))
    await expect.element(card.getByText('It would add a description.')).toBeVisible()
    await expect.element(card.getByRole('link', { name: 'See it on Google Books' })).toBeVisible()
    expect(card.element().querySelector('img')).toBeNull()
    const shown = card.getByText(/^word word/).element().textContent ?? ''
    expect(shown.endsWith('…')).toBe(true)
    expect(shown.length).toBeLessThan(320)
  })

  it('says what came of the answer', async () => {
    await openBook(privateBook(), '?status=offer-used')
    await expect.element(page.getByTestId('private-book-offer-used')).toHaveTextContent('Details added.')
    expect(card.query()).toBeNull()
  })
})

describe('the private book page’s accessibility', () => {
  it('has no accessibility problems on the page, with its details form', async () => {
    await openBook()
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Title' })).toHaveValue('The Voyage Out')
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with Find cover and details open', async () => {
    await openBook()
    await userEvent.click(findButton)
    await expect.element(lookupPanel.getByRole('textbox', { name: 'Title' })).toHaveFocus()
    await expectNoAxeViolations()
  })
})

describe('the private book page’s cover', () => {
  it('asks for a cover when the book has none, until the reader says not now', async () => {
    await openBook()
    const prompt = page.getByRole('complementary', { name: 'No cover yet' })
    await expect.element(prompt.getByText('This book has no cover yet.')).toBeVisible()
    await expect.element(main.getByText('Generated from the title')).toBeVisible()
    expect(main.getByRole('button', { name: 'Use the generated cover' }).query()).toBeNull()
    await userEvent.click(prompt.getByRole('button', { name: 'Not now' }))
    await expect.element(prompt).not.toBeInTheDocument()
  })

  it('opens Find cover and details from the prompt', async () => {
    await openBook()
    const prompt = page.getByRole('complementary', { name: 'No cover yet' })
    await userEvent.click(prompt.getByRole('button', { name: 'Find cover and details' }))
    await expect.element(lookupPanel).toBeVisible()
  })

  it('shows a cover it has, with no prompt and a way back to the generated one', async () => {
    await openBook(privateBook({ withCover: true }))
    await expect.element(main.getByText('Your image')).toBeVisible()
    await expect.element(main.getByRole('button', { name: 'Use the generated cover' })).toBeVisible()
    expect(page.getByRole('complementary', { name: 'No cover yet' }).query()).toBeNull()
  })

  it('links a cover from Open Library to the book there', async () => {
    const book = privateBook({ withCover: true, openLibraryWork: 'OL9W' })
    await openBook({ ...book, coverSource: 'open-library' })
    await expect
      .element(main.getByRole('link', { name: 'Cover from Open Library' }))
      .toHaveAttribute('href', 'https://openlibrary.org/works/OL9W')
  })

  it('links a cover from Google Books to the book there by its ISBN', async () => {
    const book = privateBook({ withCover: true, details: { ...NO_DETAILS, isbn: '9780141182827' } })
    await openBook({ ...book, coverSource: 'google-books' })
    await expect
      .element(main.getByRole('link', { name: 'Cover from Google Books' }))
      .toHaveAttribute('href', 'https://books.google.com/books?vid=ISBN9780141182827')
  })

  it('names Google Books without a link when the book has no ISBN', async () => {
    const book = privateBook({ withCover: true, details: NO_DETAILS })
    await openBook({ ...book, coverSource: 'google-books' })
    await expect.element(main.getByText('Cover from Google Books')).toBeVisible()
    expect(main.getByRole('link', { name: 'Cover from Google Books' }).query()).toBeNull()
  })

  it('opens and closes Find cover and details, giving focus back to its button', async () => {
    await openBook()
    await expect.element(findButton).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(findButton)
    await expect.element(findButton).toHaveAttribute('aria-expanded', 'true')
    await expect.element(lookupPanel.getByRole('textbox', { name: 'Title' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(lookupPanel).not.toBeInTheDocument()
    await expect.element(findButton).toHaveFocus()
    await userEvent.click(findButton)
    await expect.element(lookupPanel).toBeVisible()
    await userEvent.click(findButton)
    await expect.element(lookupPanel).not.toBeInTheDocument()
  })

  it('applies a match from Open Library, reloads the page and says what it added', async () => {
    const match: LookupMatch = {
      source: 'open-library',
      work: 'OL1W',
      title: 'The Voyage Out',
      author: 'Virginia Woolf',
      year: 1915,
      coverId: 7,
      thumb: null,
    }
    const applied: Applied = {
      changed: { cover: true, description: false, isbn: false, year: true, publisher: false, series: false },
      cover: null,
    }
    answerWith({
      '/account/books/lookup': () => answer(200, { matches: [match] }),
      [`/account/books/${BOOK_ID}/open-library`]: () => answer(200, applied),
    })
    await openBook()
    await userEvent.click(findButton)
    await userEvent.click(lookupPanel.getByRole('button', { name: 'Search' }))
    await userEvent.click(
      lookupPanel.getByRole('button', { name: 'Use this match for The Voyage Out, from Open Library' }),
    )
    await expect.element(toast).toHaveTextContent('Cover added.')
    await expect.element(lookupPanel).not.toBeInTheDocument()
    expect(server.getPrivateBookPage).toHaveBeenCalledTimes(2)
    await expect.element(page.getByRole('heading', { name: 'Cover and details' })).toHaveFocus()
  })

  it('keeps the panel open when a match’s cover couldn’t be used, saying why', async () => {
    const applied: Applied = {
      changed: { cover: false, description: true, isbn: false, year: false, publisher: false, series: false },
      cover: null,
      coverProblem: 'cover-failed',
    }
    answerWith({
      '/account/books/lookup': () =>
        answer(200, {
          matches: [
            {
              source: 'open-library',
              work: 'OL1W',
              title: 'Voyage',
              author: null,
              year: null,
              coverId: 7,
              thumb: null,
            },
          ],
        }),
      [`/account/books/${BOOK_ID}/open-library`]: () => answer(200, applied),
    })
    await openBook()
    await userEvent.click(findButton)
    await userEvent.click(lookupPanel.getByRole('button', { name: 'Search' }))
    await userEvent.click(lookupPanel.getByRole('button', { name: 'Use this match for Voyage, from Open Library' }))
    await expect
      .element(lookupPanel.getByRole('status'))
      .toHaveTextContent('That cover couldn’t be fetched. (The description is still applied.)')
    await expect.poll(() => server.getPrivateBookPage.mock.calls.length).toBe(2)
    await expect.element(lookupPanel).toBeVisible()
    await expect.element(toast).toBeEmptyDOMElement()
  })

  it('saves an image the reader chooses as the cover', async () => {
    const saved: UploadedCover = { src: '/c.jpg', width: 400, height: 600, source: 'upload' }
    answerWith({ [`/account/books/${BOOK_ID}/cover`]: () => answer(200, { cover: saved }) })
    await openBook()
    await userEvent.upload(main.getByTestId('cover-choose-image').first(), await coverFile())
    await expect.element(toast).toHaveTextContent('Cover saved.')
    const [[url, init]] = posted('/cover') as [[string, RequestInit]]
    expect(url).toBe(`/account/books/${BOOK_ID}/cover?source=upload`)
    expect(init.method).toBe('POST')
    expect(server.getPrivateBookPage).toHaveBeenCalledTimes(2)
  })

  it('says an image it can’t read can’t be used, without sending it', async () => {
    await openBook()
    await userEvent.upload(
      main.getByTestId('cover-choose-image').first(),
      new File(['plain words'], 'notes.jpg', { type: 'image/jpeg' }),
    )
    await expect
      .element(main.getByText('That image couldn’t be read. Choose a JPEG, PNG or WebP image.').first())
      .toBeVisible()
    expect(posted('/cover')).toEqual([])
  })

  it('says the book is gone when the server no longer has it', async () => {
    answerWith({
      [`/account/books/${BOOK_ID}/cover`]: () => answer(404, { error: 'not_found' } satisfies ErrorAnswer<'not_found'>),
    })
    await openBook()
    await userEvent.upload(main.getByTestId('cover-choose-image').first(), await coverFile())
    await expect.element(main.getByText('This book isn’t on your shelf any more.').first()).toBeVisible()
    await expect.element(toast).toBeEmptyDOMElement()
  })

  it('says an image too small to use is too small', async () => {
    answerWith({
      [`/account/books/${BOOK_ID}/cover`]: () =>
        answer(422, { error: 'image', problem: 'small' } satisfies ErrorAnswer<'image'>),
    })
    await openBook()
    await userEvent.upload(main.getByTestId('cover-choose-image').first(), await coverFile())
    await expect
      .element(main.getByText('That image is too small. Choose one at least 64 pixels wide.').first())
      .toBeVisible()
  })
})

describe('the private book page’s details form', () => {
  it('fills the fields with the book’s details', async () => {
    await openBook(
      privateBook({
        details: {
          ...NO_DETAILS,
          description: 'Short.',
          isbn: '9780141182827',
          publisher: 'Penguin',
          publishedYear: 1915,
        },
      }),
    )
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Title' })).toHaveValue('The Voyage Out')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Author' })).toHaveValue('Virginia Woolf')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Description' })).toHaveValue('Short.')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'ISBN' })).toHaveValue('9780141182827')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Publisher' })).toHaveValue('Penguin')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Year' })).toHaveValue('1915')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Series', exact: true })).toHaveValue('')
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Number in series' })).toHaveValue('')
  })

  it('fills the series and its number, as the reader writes it, for the form to post', async () => {
    await openBook(privateBook({ details: { ...NO_DETAILS, series: 'The Expanse', seriesNumber: 1.5 } }))
    const series = detailsRegion.getByRole('textbox', { name: 'Series', exact: true })
    const number = detailsRegion.getByRole('textbox', { name: 'Number in series' })
    await expect.element(series).toHaveValue('The Expanse')
    await expect.element(series).toHaveAttribute('name', 'series')
    await expect.element(number).toHaveValue('1.5')
    await expect.element(number).toHaveAttribute('name', 'series_number')
    await expect.element(number).toHaveAttribute('inputmode', 'decimal')
  })

  it('shows the book’s language and its direction, automatic when none is chosen', async () => {
    await openBook(privateBook({ language: 'ar' }))
    const language = detailsRegion.getByRole('textbox', { name: /^Language/ })
    const direction = detailsRegion.getByRole('combobox', { name: 'Text direction' })
    await expect.element(language).toHaveValue('ar')
    await expect.element(language).toHaveAccessibleDescription(/Read aloud and Look up use this language too\./)
    await expect.element(direction).toHaveValue('auto')
    expect([...direction.element().querySelectorAll('option')].map((o) => [o.value, o.textContent])).toEqual([
      ['auto', 'Automatic, from the book and its language'],
      ['ltr', 'Left to right'],
      ['rtl', 'Right to left'],
      ['vertical', 'Vertical, right to left'],
    ])
  })

  it('shows a book set vertically as that, and posts another choice', async () => {
    await openBook(privateBook({ language: 'ja', vertical: true }))
    const direction = detailsRegion.getByRole('combobox', { name: 'Text direction' })
    await expect.element(direction).toHaveValue('vertical')
    const sent = () => new FormData((direction.element() as HTMLSelectElement).form as HTMLFormElement).get('direction')
    expect(sent()).toBe('vertical')
    await userEvent.selectOptions(direction, 'ltr')
    expect(sent()).toBe('ltr')
  })

  it('shows a chosen direction, and posts the language and direction as the reader leaves them', async () => {
    await openBook(privateBook({ language: 'en', textDirection: 'rtl' }))
    const language = detailsRegion.getByRole('textbox', { name: /^Language/ })
    const direction = detailsRegion.getByRole('combobox', { name: 'Text direction' })
    await expect.element(direction).toHaveValue('rtl')
    await userEvent.fill(language, 'he')
    await userEvent.selectOptions(direction, 'auto')
    const form = direction.element().closest('form')
    if (!form) throw new Error('no form')
    const sent = new FormData(form)
    expect([sent.get('language'), sent.get('direction')]).toEqual(['he', 'auto'])
    await expect.element(page.getByTestId('private-book-details-language')).toBeInTheDocument()
    await expect.element(page.getByTestId('private-book-details-direction')).toBeInTheDocument()
  })

  it('counts the description’s characters as the reader types', async () => {
    await openBook(privateBook({ details: NO_DETAILS }))
    const description = detailsRegion.getByRole('textbox', { name: 'Description' })
    await expect.element(description).toHaveAccessibleDescription('0 of 4,000')
    await userEvent.fill(description, 'Twelve chars')
    await expect.element(description).toHaveAccessibleDescription('12 of 4,000')
  })

  it('marks an ISBN that isn’t valid, and won’t send the form until it’s fixed', async () => {
    await openBook()
    const isbn = detailsRegion.getByRole('textbox', { name: 'ISBN' })
    await userEvent.fill(isbn, '12345')
    await expect.element(isbn).toHaveAttribute('aria-invalid', 'true')
    await expect.element(isbn).toHaveAccessibleDescription('Not a valid ISBN.')
    const submitted = vi.fn()
    /** Notes whether the page stopped the submit, then stops it anyway, so a broken guard can't leave the test page. */
    document.addEventListener(
      'submit',
      (e) => {
        submitted(e.defaultPrevented)
        e.preventDefault()
      },
      { once: true },
    )
    await userEvent.click(detailsRegion.getByRole('button', { name: 'Save details' }))
    expect(submitted).toHaveBeenCalledWith(true)
    await userEvent.fill(isbn, '')
    await expect.element(isbn).not.toHaveAttribute('aria-invalid')
  })
})

describe('a saved article’s page', () => {
  const article = () =>
    privateBook({ title: 'On Reading', author: 'Ada', articleUrl: 'https://example.com/on-reading', articleWords: 900 })

  it('says where it came from, links the original and goes back to Articles', async () => {
    await openBook(article())
    await expect.element(main.getByText('Article', { exact: true })).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'Articles' })).toHaveAttribute('href', '/account/articles')
    await expect.element(main.getByText(/^From example\.com · saved 14 Mar 2026 · 4 min read/)).toBeVisible()
    await expect
      .element(main.getByRole('link', { name: 'Original article' }))
      .toHaveAttribute('href', 'https://example.com/on-reading')
    await expect.element(main.getByRole('definition').nth(2)).toHaveTextContent('14 Mar 2026')
    await expect.element(main.getByRole('term').nth(2)).toHaveTextContent('Saved')
  })

  it('says an emailed newsletter came by email, with no original to link', async () => {
    await openBook(
      privateBook({ title: 'Issue 42', author: 'Ada', articleUrl: 'mid:issue-42@weekly.example', articleWords: 900 }),
    )
    await expect.element(main.getByTestId('article-line')).toBeVisible()
    expect(main.getByTestId('article-line').element().textContent).toBe('From Email · saved 14 Mar 2026 · 4 min read')
    expect(main.getByTestId('article-original').query()).toBeNull()
  })

  it('archives from the page while in the inbox, without saying it is archived', async () => {
    await openBook(article())
    await expect.element(main.getByTestId('article-line')).not.toHaveTextContent('archived')
    const archive = main.getByTestId('article-page-archive')
    await expect.element(archive).toHaveTextContent('Archive')
    const form = archive.element().closest('form')
    expect(form?.getAttribute('method')).toBe('post')
    expect(form?.getAttribute('action')).toBe('/account/articles')
    expect(form && Object.fromEntries(new FormData(form))).toEqual({ intent: 'archive', id: BOOK_ID })
  })

  it('says it is archived after the read time, and moves it back to the inbox', async () => {
    await openBook(
      privateBook({
        title: 'On Reading',
        articleUrl: 'https://example.com/on-reading',
        articleWords: 900,
        archivedAt: new Date('2026-03-20T10:00:00Z'),
      }),
    )
    await expect
      .element(main.getByText(/^From example\.com · saved 14 Mar 2026 · 4 min read · archived · Original article$/))
      .toBeVisible()
    const unarchive = main.getByTestId('article-page-archive')
    await expect.element(unarchive).toHaveTextContent('Move to inbox')
    const form = unarchive.element().closest('form')
    expect(form && Object.fromEntries(new FormData(form))).toEqual({ intent: 'unarchive', id: BOOK_ID })
  })

  it('has a rating but no reading status', async () => {
    await openBook(article())
    await expect.element(main.getByTestId('book-rating')).toBeVisible()
    expect(main.getByTestId('book-status').query()).toBeNull()
  })

  it('offers no series fields and shows no series', async () => {
    await openBook(article())
    await expect.element(detailsRegion.getByRole('textbox', { name: 'Publisher' })).toBeVisible()
    expect(main.getByTestId('private-book-details-series').query()).toBeNull()
    expect(main.getByTestId('private-book-details-series-number').query()).toBeNull()
    expect(main.getByTestId('private-book-series').query()).toBeNull()
  })

  it('offers the article as an EPUB, naming it an article', async () => {
    await openBook(article())
    const copy = page.getByRole('region', { name: 'Your copy' })
    await expect
      .element(copy.getByRole('link', { name: 'Download as EPUB' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}/epub`)
    await expect
      .element(copy)
      .toMatchTextContent(
        'An EPUB built from the article as Folio keeps it, with its pictures, footnotes and maths, and the address it was saved from. Highlights and notes aren’t in it: export them from Highlights.',
      )
  })

  it('asks for no cover and offers no Open Library search, and deletes as an article', async () => {
    await openBook(article())
    await expect.element(page.getByRole('heading', { name: 'Delete this article' })).toBeVisible()
    expect(page.getByRole('complementary', { name: 'No cover yet' }).query()).toBeNull()
    expect(findButton.query()).toBeNull()
  })
})

describe('the private book page’s search', () => {
  const contents = page.getByRole('region', { name: 'Contents' })
  const searchBox = contents.getByRole('searchbox', { name: 'Search in book' })
  /** The matches heading and list are announced as they change, but have no role of their own. */
  const hits = page.getByTestId('book-text-hits')
  const THAMES_HIT: BookSearchHit = {
    href: `/read/${SLUG}/chapter-1/2`,
    chapterTitle: 'The Thames',
    page: 2,
    snippet: [
      { text: 'As the streets that lead from the Strand to the ', hit: false },
      { text: 'Embankment', hit: true },
      { text: ' are very narrow…', hit: false },
    ],
  }

  it('narrows the contents to the chapters whose titles match, and says when none do', async () => {
    await openBook()
    await userEvent.fill(searchBox, 'thames')
    await expect.element(contents.getByRole('link', { name: '01 The Thames' })).toBeVisible()
    expect(contents.getByRole('link', { name: '02 The Euphrosyne' }).query()).toBeNull()
    await userEvent.fill(searchBox, 'embankment')
    await expect.element(contents.getByText('No chapters match “embankment”.')).toBeVisible()
    await userEvent.click(contents.getByRole('button', { name: 'Clear' }))
    await expect.element(searchBox).toHaveValue('')
    await expect.element(contents.getByRole('link', { name: '02 The Euphrosyne' })).toBeVisible()
  })

  it('searches the book’s text, and each match opens the reader at its page', async () => {
    functions.searchInBook.mockResolvedValue([THAMES_HIT])
    await openBook()
    await userEvent.fill(searchBox, 'embankment')
    await expect.element(hits.getByRole('heading', { level: 3 })).toHaveTextContent('In the text · 1 match')
    expect(functions.searchInBook).toHaveBeenCalledWith({ data: { book: SLUG, q: 'embankment' } })
    const hit = hits.getByRole('link')
    await expect.element(hit).toHaveAttribute('href', `/read/${SLUG}/chapter-1/2`)
    await expect.element(hit.getByText('The Thames · page 2')).toBeVisible()
    await expect.element(hit.getByText('Embankment', { exact: true })).toHaveProperty('tagName', 'MARK')
  })

  it('asks nothing for one character', async () => {
    await openBook()
    await userEvent.fill(searchBox, 't')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(functions.searchInBook).not.toHaveBeenCalled()
    expect(hits.query()).toBeNull()
  })

  it('shows no matches when the search fails', async () => {
    functions.searchInBook.mockRejectedValue(new TypeError('Failed to fetch'))
    await openBook()
    await userEvent.fill(searchBox, 'embankment')
    await expect.element(hits.getByRole('heading', { level: 3 })).toHaveTextContent('In the text · 0 matches')
    expect(hits.getByRole('link').query()).toBeNull()
  })

  it('searches a saved article the same way', async () => {
    functions.searchInBook.mockResolvedValue([THAMES_HIT])
    await openBook(
      privateBook({ title: 'On Reading', articleUrl: 'https://example.com/on-reading', articleWords: 900 }),
    )
    await userEvent.fill(searchBox, 'embankment')
    await expect.element(hits.getByRole('link')).toHaveAttribute('href', `/read/${SLUG}/chapter-1/2`)
  })
})

describe('the private book page’s paired audiobook', () => {
  const listen = main.getByRole('button', { name: 'Listen' })

  it('plays the paired audiobook from its first chapter on Listen, and links its page under the facts', async () => {
    const played = playAtOnce()
    await openBook(privateBook({ audiobook: PAIRED_AUDIOBOOK }))
    const link = main.getByRole('link', { name: 'The Voyage Out (Unabridged)' })
    await expect.element(link).toHaveAttribute('href', `/account/books/${AUDIOBOOK_ID}`)
    await expect.element(page.getByTestId('private-book-audiobook').getByRole('term')).toHaveTextContent('Audiobook')
    await userEvent.click(listen)
    await vi.waitFor(() => expect(played).toEqual([`/account/books/${AUDIOBOOK_ID}/audio/1`]))
  })

  it('plays on from the chapter the listener was last in', async () => {
    const played = playAtOnce()
    writeEpisode(localStorage, privateBookSlug(AUDIOBOOK_ID), '2', 30_000, Date.now())
    await openBook(privateBook({ audiobook: PAIRED_AUDIOBOOK }))
    await userEvent.click(listen)
    await vi.waitFor(() => expect(played).toEqual([`/account/books/${AUDIOBOOK_ID}/audio/2`]))
  })

  it('has no Listen without a paired audiobook, and never on an article', async () => {
    await openBook()
    await expect.element(title).toHaveTextContent('The Voyage Out')
    expect(listen.query()).toBeNull()
    expect(page.getByTestId('private-book-audiobook').query()).toBeNull()
    document.body.replaceChildren()
    await openBook(
      privateBook({ articleUrl: 'https://news.example/a', articleWords: 900, audiobook: PAIRED_AUDIOBOOK }),
    )
    await expect.element(title).toHaveTextContent('The Voyage Out')
    expect(listen.query()).toBeNull()
  })
})

describe('the private book page’s text', () => {
  /** How a state writes its data: as it is in English, accented in the pseudo-locale, so data is never plain A to Z. */
  type Data = (text: string) => string

  /** The fixture book with its title, author, description and chapters written by `data`. */
  const book = (data: Data, input: Parameters<typeof privateBook>[0] = {}) =>
    privateBook({
      title: data('The Voyage Out'),
      author: data('Virginia Woolf'),
      details: { ...NO_DETAILS, description: data('A ship sails for South America.\n\nRachel learns to think.') },
      chapters: [
        { slug: 'chapter-1', title: data('The Thames'), pageCount: 3 },
        { slug: 'chapter-2', title: data('The Euphrosyne'), pageCount: 2 },
      ],
      ...input,
    })

  const audiobook = (data: Data) => ({
    ...PAIRED_AUDIOBOOK,
    title: data(PAIRED_AUDIOBOOK.title),
    author: data(PAIRED_AUDIOBOOK.author),
    chapters: PAIRED_AUDIOBOOK.chapters.map((c) => ({ ...c, title: data(c.title) })),
  })

  const journal = (data: Data): JournalSummaryState => ({
    state: 'ready',
    note: data('Read it slowly.'),
    entries: [
      {
        id: 'e1',
        book: SLUG,
        day: '2026-12-01',
        text: data('The sea, at last.'),
        source: 'mine',
        question: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    total: 3,
  })

  const MATCH: LookupMatch = {
    source: 'open-library',
    work: 'OL1W',
    title: 'The Voyage Out',
    author: 'Virginia Woolf',
    year: 1915,
    coverId: 7,
    thumb: null,
  }

  interface TextState {
    page: (data: Data) => PrivateBookPage
    query?: string
    rating?: RatingState
    status?: BookStatusState
    journal?: (data: Data) => JournalSummaryState
    koreader?: KoreaderState
    act?: (data: Data) => Promise<void>
    ready: string
  }

  const STATES: [string, TextState][] = [
    [
      'a book with its details, a paired audiobook, a journal and a KOReader link',
      {
        page: (data) =>
          book(data, {
            imageCount: 4,
            audiobook: audiobook(data),
            details: {
              ...NO_DETAILS,
              description: data('A ship sails for South America.\n\nRachel learns to think.'),
              isbn: '9780141182322',
              publisher: data('Penguin'),
              publishedYear: 1915,
              series: data('Novels'),
              seriesNumber: 2,
            },
          }),
        rating: { state: 'ready', stars: 3 },
        status: { state: 'ready', status: 'finished', reads: 1, finishedAt: '2026-12-03T12:00:00.000Z', stopped: null },
        journal,
        koreader: { enabled: true, linked: true, at: '2026-12-08T10:00:00.000Z' },
        ready: 'private-book-koreader-unlink',
      },
    ],
    [
      'a book with a cover, notices and no description, stopped at a page',
      {
        page: (data) =>
          book(data, {
            withCover: true,
            details: { ...NO_DETAILS, series: data('Novels'), seriesNumber: null },
          }),
        query: '?status=imported&error=invalid&cover=small&filled=description,year',
        status: {
          state: 'ready',
          status: 'did_not_finish',
          reads: 0,
          finishedAt: null,
          stopped: { label: 'p. 12', href: `/account/books/${BOOK_ID}/chapters/chapter-1/2` },
        },
        journal: () => ({ state: 'unavailable' }),
        koreader: { enabled: true, linked: false, at: null },
        act: () => userEvent.fill(page.getByTestId('private-book-details-isbn'), '123'),
        ready: 'private-book-details-isbn-error',
      },
    ],
    [
      'a saved article in the inbox',
      {
        page: (data) =>
          book(data, { title: data('On Reading'), articleUrl: 'https://example.com/on-reading', articleWords: 900 }),
        rating: { state: 'unavailable' },
        ready: 'article-original',
      },
    ],
    [
      'an archived article that came by email',
      {
        page: (data) =>
          book(data, {
            title: data('Issue 42'),
            articleUrl: 'mid:issue-42@weekly.example',
            articleWords: 300,
            archivedAt: new Date('2026-03-20T12:00:00Z'),
            withCover: true,
          }),
        ready: 'article-page-archive',
      },
    ],
    [
      'finding a cover and details',
      {
        page: book,
        act: async (data) => {
          answerWith({
            '/account/books/lookup': () =>
              answer(200, {
                matches: [
                  { ...MATCH, title: data(MATCH.title), author: data(MATCH.author ?? '') },
                  { ...MATCH, work: 'OL2W', title: data('The Voyage'), author: null, year: null },
                ],
              }),
          })
          await userEvent.click(page.getByTestId('book-lookup-open'))
          await userEvent.click(page.getByTestId('book-lookup-search'))
        },
        ready: 'book-lookup-match',
      },
    ],
    [
      'finding no matches',
      {
        page: book,
        act: async () => {
          answerWith({ '/account/books/lookup': () => answer(200, { matches: [] }) })
          await userEvent.click(page.getByTestId('cover-prompt-find'))
          await userEvent.click(page.getByTestId('book-lookup-search'))
        },
        ready: 'book-lookup-status',
      },
    ],
    [
      'searching the book',
      {
        page: book,
        act: async (data) => {
          functions.searchInBook.mockResolvedValue([
            {
              href: `/account/books/${BOOK_ID}/chapters/chapter-1/2`,
              chapterTitle: data('The Thames'),
              page: 2,
              snippet: [
                { text: data('a ship '), hit: false },
                { text: data('sails'), hit: true },
              ],
            },
          ])
          await userEvent.fill(page.getByTestId('book-search'), 'zz')
        },
        ready: 'book-hit',
      },
    ],
  ]

  async function openState(
    {
      page: built,
      query = '',
      rating = READY,
      status = STATUS,
      journal: notes,
      koreader = NO_KOREADER,
      act,
      ready,
    }: TextState,
    data: Data,
    locale?: 'en-XA',
  ) {
    server.getPrivateBookPage.mockResolvedValue({
      format: 'text',
      page: built(data),
      rating,
      status,
      journal: notes?.(data) ?? NO_JOURNAL,
      koreader,
    })
    const router = await mountRoute(
      Route,
      '/account/books/$id/',
      { sourceUrl: null },
      {
        url: `/account/books/${BOOK_ID}${query}`,
        context: { ...SIGNED_IN, ...(locale && { locale }) },
        wrap: withPlayer,
      },
    )
    await expect.element(title).toBeVisible()
    await act?.(data)
    await expect.element(page.getByTestId(ready).first()).toBeVisible()
    await settleCovers()
    return router
  }

  it.each(STATES)('records the English: %s', async (_state, state) => {
    const router = await openState(state, (text) => text)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openState(state, accented, 'en-XA')
    /** The site's and KOReader's names; an article's site and a search, which the test typed. */
    const allowed = ['Folio', 'KOReader', 'KOREADER', 'example', 'com', 'zz']
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], allowed)).toEqual([])
  })
})
