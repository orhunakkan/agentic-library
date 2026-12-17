import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import {
  bookQuotaText as bookQuotaMessage,
  SHARED_FILE_GONE as SHARED_FILE_GONE_MESSAGE,
} from '~/client/features/import/import-problems'
import { Route } from '~/routes/account/books/index'
import { privateCover } from '~/shared/content/private-book'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { SHARE_CACHE, SHARE_NAME_HEADER, SHARE_SAVED_HEADER, sharedFileUrl } from '~/shared/share/stash'
import { detailsOffer } from '../../../../fixtures/details-offers'
import fieldNotesUrl from '../../../../fixtures/imports/field-notes.epub?url'
import gardenDiaryUrl from '../../../../fixtures/imports/garden-diary.md?url'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'
import { timesAsIso } from '../../../../support/client/text-states'

const english = testI18n('en')
const bookQuotaText = (max: number) => english._(bookQuotaMessage(max, 'en'))
const SHARED_FILE_GONE = english._(SHARED_FILE_GONE_MESSAGE)

const server = vi.hoisted(() => ({ getMyBooksPage: vi.fn() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the delete POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/book-actions', () => ({ handleBooksForm: vi.fn() }))

const SHARE_ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

beforeEach(async () => {
  await caches.delete(SHARE_CACHE)
  server.getMyBooksPage.mockResolvedValue({
    books: [],
    articleIds: [],
    imageBytesUsed: 0,
    audiobooks: false,
    audioBytesUsed: 0,
    titleLookup: false,
    googleBooks: false,
    offers: [],
    bookCount: 0,
    limits: DEFAULT_LIMITS,
    freeBooks: true,
    mailFiles: [],
    mailOffer: false,
  })
})

/** Keeps a shared file the way the service worker does. */
async function stash(id: string) {
  const bytes = await (await fetch(gardenDiaryUrl)).arrayBuffer()
  const cache = await caches.open(SHARE_CACHE)
  await cache.put(
    sharedFileUrl(id, 0),
    new Response(bytes, {
      headers: {
        'content-type': 'text/markdown',
        [SHARE_NAME_HEADER]: encodeURIComponent('garden-diary.md'),
        [SHARE_SAVED_HEADER]: String(Date.now()),
      },
    }),
  )
}

const open = (query: string, context = SIGNED_IN) =>
  mountRoute(Route, '/account/books/', { sourceUrl: null }, { url: `/account/books${query}`, context })

/** The address a fetch stub was asked for, whatever form the page passed it in. */
const pathOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

const review = page.getByRole('form', { name: 'Review before saving' })
const pickError = page.getByTestId('import-pick-error')

describe('My books', () => {
  it('has no accessibility problems with books listed and a file waiting from email', async () => {
    const book = (id: string, title: string, audioMs: number | null) => ({
      id,
      title,
      author: 'Ada',
      chapterCount: 3,
      importedAt: '2026-12-04T10:00:00.000Z',
      href: `/account/books/${id}`,
      readHref: `/account/books/${id}/read`,
      htmlBytes: 100,
      cover: privateCover(title),
      image: null,
      audioMs,
    })
    server.getMyBooksPage.mockResolvedValue({
      ...(await server.getMyBooksPage()),
      books: [book('book-1', 'Garden Diary', null), book('book-2', 'Field Notes', 3_600_000)],
      bookCount: 2,
      audiobooks: true,
      mailFiles: [
        {
          id: '7a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b',
          kind: 'file',
          subject: 'Fwd: a book',
          sender: { name: 'Grace', address: 'grace@example.org' },
          senderVerified: false,
          receivedAt: '2026-12-09T09:00:00.000Z',
          bytes: 1_500_000,
          fileName: 'field-notes.epub',
        },
      ],
    })
    await open('')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Garden Diary', exact: true })).toBeVisible()
    await expect.element(page.getByTestId('organise-link')).toHaveAttribute('href', '/account/organise')
    await expect.element(page.getByTestId('mail-file')).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('My books’ details to check', () => {
  const list = page.getByRole('region', { name: 'Details to check' })
  const second = 'c1d2e3f4-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
  const OFFERS = [
    detailsOffer(),
    detailsOffer({ book: { id: second, title: 'Field Notes', author: 'Ada' }, title: 'Field Notes', cover: null }),
  ]

  it('lists every open offer with the book it is for, and its answers come back here', async () => {
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), offers: OFFERS })
    await open('')
    await expect.element(list).toHaveAttribute('id', 'details-to-check')
    await expect.element(list.getByTestId('details-offer').nth(1)).toBeVisible()
    expect(list.getByTestId('details-offers').element().children).toHaveLength(2)
    await expect
      .element(list.getByRole('link', { name: 'Field Notes', exact: true }))
      .toHaveAttribute('href', `/account/books/${second}`)
    await expect.element(list.getByRole('region', { name: 'Field Notes · Ada Is this your book?' })).toBeVisible()
    const use = list.getByRole('button', { name: 'Add these details to Field Notes' })
    const form = (use.element() as HTMLButtonElement).form as HTMLFormElement
    expect(new URL(form.action).pathname).toBe(`/account/books/${second}`)
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'use-offer', from: 'books' })
    await expectNoAxeViolations()
  })

  it('isn’t there with none', async () => {
    await open('')
    await expect.element(page.getByTestId('my-books-empty')).toBeVisible()
    expect(list.query()).toBeNull()
  })

  it.each([
    ['?status=offer-used', 'my-books-offer-used', 'Details added.'],
    ['?status=offer-dismissed', 'my-books-offer-dismissed', 'Folio won’t offer that match again.'],
    ['?error=offer-gone', 'my-books-error', 'That match isn’t offered any more.'],
    ['?status=title-lookup-on', 'my-books-title-lookup-on', 'New books will be looked up by title and author.'],
    ['?status=title-lookup-off', 'my-books-title-lookup-off', 'New books won’t be looked up by title any more.'],
  ])('says what came of an answer: %s', async (query, testId, text) => {
    await open(query)
    await expect.element(page.getByTestId(testId)).toHaveTextContent(text)
  })
})

describe('My books’ setting to look new books up by title', () => {
  const setting = page.getByTestId('title-lookup-setting')
  const intentOf = (name: string) => {
    const button = setting.getByRole('button', { name }).element() as HTMLButtonElement
    const form = button.form as HTMLFormElement
    return [form.method, new URL(form.action).pathname, Object.fromEntries(new FormData(form))]
  }

  it('is off until turned on, and says what is sent and where, with Google Books only when it is set up', async () => {
    await open('')
    await expect.element(setting).toMatchTextContent(/title and author .* no ISBN, or whose ISBN isn’t found/)
    await expect
      .element(setting)
      .toMatchTextContent(/to Open Library, and the start of an audiobook’s title to LibriVox/)
    expect(setting.element().textContent).not.toContain('Google')
    expect(intentOf('Turn on title lookup')).toEqual(['post', '/account/books', { intent: 'title-lookup-on' }])
    await expectNoAxeViolations(setting.element())
  })

  it('names Google Books when the server has its key, and turns off', async () => {
    const data = { titleLookup: true, googleBooks: true }
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), ...data })
    await open('')
    await expect.element(setting).toMatchTextContent(/to Open Library and Google Books/)
    expect(intentOf('Turn off title lookup')).toEqual(['post', '/account/books', { intent: 'title-lookup-off' }])
  })

  it('has the importer look up a book without an ISBN only when it is on', async () => {
    const diary = async () => new File([await (await realFetch(gardenDiaryUrl)).arrayBuffer()], 'garden-diary.md')
    const realFetch = globalThis.fetch.bind(globalThis)
    for (const titleLookup of [false, true]) {
      const asked: string[] = []
      server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), titleLookup })
      const file = await diary()
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const path = pathOf(input)
        asked.push(path)
        if (path === '/account/books/new') return Response.json({ id: 'book-1', imageBytesLeft: 0 }, { status: 201 })
        if (path.endsWith('/fill-details')) return Response.json({ changed: {}, offered: true })
        if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
        return Response.json({}, { status: 404 })
      })
      await open('')
      await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [file, new File(['x'], 'n.jpg')])
      await expect.element(page.getByTestId('import-queue-summary')).toHaveTextContent('1 of 2 imported')
      await expect
        .element(page.getByTestId('import-queue-status').first())
        .toHaveTextContent(titleLookup ? 'Imported. Details to check' : 'Imported')
      expect(asked.filter((path) => path.endsWith('/fill-details'))).toHaveLength(titleLookup ? 1 : 0)
      vi.restoreAllMocks()
      document.body.replaceChildren()
    }
  })
})

describe('My books opened from a share', () => {
  it('opens the shared file’s review, deletes the file it kept, and takes the share out of the address', async () => {
    await stash(SHARE_ID)
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(review).toBeVisible()
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/books'))
    expect(await (await caches.open(SHARE_CACHE)).match(sharedFileUrl(SHARE_ID, 0))).toBeUndefined()
  })

  it('says a shared file that isn’t kept any more is gone', async () => {
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(pickError).toHaveTextContent(SHARED_FILE_GONE)
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/books'))
  })

  it('says the shared file is gone when it can’t be read back', async () => {
    await stash(SHARE_ID)
    vi.spyOn(caches, 'has').mockRejectedValue(new DOMException('blocked', 'SecurityError'))
    const router = await open(`?shared=${SHARE_ID}`)
    await expect.element(pickError).toHaveTextContent(SHARED_FILE_GONE)
    expect(router.state.location.href).toBe('/account/books')
  })

  it('says the file was too large when none was kept', async () => {
    await open('?shared=too-large')
    await expect.element(pickError).toHaveTextContent('The file is larger than 100 MB.')
  })

  it('ignores a shared value that is neither an id nor too-large', async () => {
    const router = await open('?shared=..%2Fx')
    await expect.element(page.getByRole('button', { name: 'Choose book files' })).toBeVisible()
    expect(pickError.query()).toBeNull()
    expect(router.state.location.search).toEqual({})
  })

  it('keeps the share in the sign-in page’s next, so it carries on after signing in', async () => {
    const router = await open(`?shared=${SHARE_ID}`, { viewer: null })
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toEqual({ next: `/account/books?shared=${SHARE_ID}` })
  })
})

describe('My books after importing several files', () => {
  const book = {
    id: 'book-1',
    title: 'Garden Diary',
    author: 'Ada',
    chapterCount: 3,
    importedAt: '2026-12-04T10:00:00.000Z',
    href: '/account/books/book-1',
    readHref: '/account/books/book-1/read',
    htmlBytes: 100,
    cover: privateCover('Garden Diary'),
    image: null,
    audioMs: null,
  }

  it('lists the books the queue imported once it finishes, without leaving the page', async () => {
    const diary = new File([await (await fetch(gardenDiaryUrl)).arrayBuffer()], 'garden-diary.md')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = pathOf(input)
      if (path === '/account/books/new') return Response.json({ id: 'book-1', imageBytesLeft: 0 }, { status: 201 })
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      return Response.json({}, { status: 404 })
    })
    const router = await open('')
    await expect.element(page.getByTestId('my-books-empty')).toBeVisible()
    await expect.element(page.getByTestId('organise-link')).not.toBeInTheDocument()
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), books: [book], bookCount: 1 })

    await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [
      diary,
      new File(['x'], 'notes.jpg'),
    ])

    await expect.element(page.getByTestId('import-queue-summary')).toHaveTextContent('1 of 2 imported')
    await expect.element(page.getByTestId('my-books-open')).toHaveTextContent('Garden Diary')
    expect(router.state.location.pathname).toBe('/account/books')
  })
})

describe('My books after importing one file', () => {
  it('opens the book’s page with what was filled in from its ISBN', async () => {
    const epub = new File([await (await fetch(fieldNotesUrl)).arrayBuffer()], 'field-notes.epub')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = pathOf(input)
      if (path === '/account/books/new') return Response.json({ id: 'book-1', imageBytesLeft: 0 }, { status: 201 })
      if (path === '/account/books/book-1/fill-details')
        return Response.json({ changed: { cover: true, description: false, year: true } })
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      return Response.json({}, { status: 404 })
    })
    const router = await open('')
    await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [epub])
    await expect.element(review).toBeVisible()
    await page.getByRole('button', { name: 'Use the generated cover' }).click()
    await page.getByRole('textbox', { name: 'Year' }).fill('')
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/account/books/book-1'))
    expect(router.state.location.search).toEqual({ status: 'imported', filled: 'cover,year' })
  })
})

describe('My books left while a saved book is being looked up', () => {
  it('doesn’t take the reader from the page they went to', async () => {
    const epub = new File([await (await fetch(fieldNotesUrl)).arrayBuffer()], 'field-notes.epub')
    const lookup = Promise.withResolvers<Response>()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = pathOf(input)
      if (path === '/account/books/new') return Response.json({ id: 'book-1', imageBytesLeft: 0 }, { status: 201 })
      if (path === '/account/books/book-1/fill-details') return lookup.promise
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      return Response.json({}, { status: 404 })
    })
    const router = await open('')
    await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [epub])
    await expect.element(review).toBeVisible()
    await page.getByRole('textbox', { name: 'Year' }).fill('')
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect.element(page.getByText('Looking up the cover and details…')).toBeVisible()
    await router.navigate({ to: '/library' })
    lookup.resolve(Response.json({ changed: { cover: false, description: false, year: true } }))
    /** Long enough for the importer to have finished, were it going to move the page. */
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(router.state.location.pathname).toBe('/library')
  })
})

describe('My books’ free public-domain books', () => {
  const section = page.getByRole('region', { name: 'Free public-domain books' })

  it('shows the search after the importer, and links to it from an empty list', async () => {
    await open('')
    await expect.element(section).toBeVisible()
    const order = [...document.querySelectorAll('section')].map((s) => s.id)
    expect(order.indexOf('free-books')).toBe(order.indexOf('import') + 1)
    const link = page.getByTestId('my-books-free-books')
    await expect.element(link).toHaveTextContent('find a free public-domain book')
    await expect.element(link).toHaveAttribute('href', '#free-books')
  })

  it('hides the search and the link when the feature is off', async () => {
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), freeBooks: false })
    await open('')
    await expect.element(page.getByTestId('my-books-empty')).toBeVisible()
    await expect.element(section).not.toBeInTheDocument()
    await expect.element(page.getByTestId('my-books-free-books')).not.toBeInTheDocument()
  })

  it('hands the book chosen to the importer, which opens its review', async () => {
    const epub = await (await fetch(fieldNotesUrl)).arrayBuffer()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = pathOf(input)
      if (path === '/account/books/gutenberg/search')
        return Response.json({
          books: [{ id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' }],
          next: false,
        })
      if (path === '/account/books/gutenberg/file')
        return new Response(epub, { headers: { 'content-type': 'application/epub+zip' } })
      return Response.json({}, { status: 404 })
    })
    await open('')
    await userEvent.fill(page.getByRole('searchbox', { name: 'Title or author' }), 'austen')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('button', { name: 'Import Pride and Prejudice' }).click()
    await expect.element(review).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Field Notes')
  })

  it('says the library is full instead of offering to import a free book', async () => {
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), bookCount: DEFAULT_LIMITS.books })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ books: [{ id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' }], next: false }),
    )
    await open('')
    await userEvent.fill(page.getByRole('searchbox', { name: 'Title or author' }), 'austen')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect.element(page.getByRole('button', { name: 'Import Pride and Prejudice' })).toBeDisabled()
    await expect.element(page.getByTestId('free-books-blocked')).toHaveTextContent(bookQuotaText(DEFAULT_LIMITS.books))
  })
})

describe('My books’ files from your email', () => {
  const MAIL_ID = '7a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
  const emailed = {
    id: MAIL_ID,
    kind: 'file',
    subject: 'Fwd: a book',
    sender: { name: 'Grace', address: 'grace@example.org' },
    senderVerified: true,
    receivedAt: '2026-12-09T09:00:00.000Z',
    bytes: 1_500_000,
    fileName: 'field-notes.epub',
  }
  const withFile = async () =>
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), mailFiles: [emailed] })

  it('lists each waiting file above the importer, with its name, size, sender and date', async () => {
    await withFile()
    await open('')
    const item = page.getByTestId('mail-file')
    await expect.element(item).toBeVisible()
    const text = item.element().textContent ?? ''
    for (const part of ['field-notes.epub', '1.4 MB', 'Grace', '9 Dec 2026']) expect(text).toContain(part)
    await expect.element(page.getByTestId('mail-file-import')).toHaveAccessibleName('Import field-notes.epub')
    await expect.element(page.getByTestId('mail-file-discard')).toHaveAccessibleName('Discard field-notes.epub')
    const order = [...document.querySelectorAll('section')].map((section) => section.id)
    expect(order.indexOf('mail-files')).toBe(order.indexOf('import') - 1)
  })

  it('marks a file whose sender wasn’t verified, and only that one', async () => {
    const unverified = { ...emailed, id: '8a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', senderVerified: false }
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), mailFiles: [emailed, unverified] })
    await open('')
    await expect.element(page.getByTestId('mail-file').nth(1)).toBeVisible()
    const marks = [...document.querySelectorAll('[data-testid="mail-file"]')].map(
      (item) => item.querySelector('[data-testid="mail-unverified"]')?.textContent ?? null,
    )
    expect(marks).toEqual([null, 'Sender not verified'])
  })

  it('hands the file to the importer on Import, and discards it once it is imported', async () => {
    await withFile()
    const epub = await (await fetch(fieldNotesUrl)).arrayBuffer()
    const posted: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = pathOf(input)
      posted.push(`${path} ${typeof init?.body === 'string' ? init.body : ''}`)
      if (path === '/account/mail/file')
        return new Response(epub, { headers: { 'x-folio-name': encodeURIComponent('field-notes.epub') } })
      if (path === '/account/books/new')
        return Response.json({ id: 'book-1', imageBytesLeft: 10_000_000 }, { status: 201 })
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      if (path === '/account/mail/discard') return Response.json({})
      return Response.json({}, { status: 404 })
    })
    await open('')
    await page.getByTestId('mail-file-import').click()
    await expect.element(review).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Field Notes')
    expect(posted).not.toContain(`/account/mail/discard ${JSON.stringify({ id: MAIL_ID })}`)
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await vi.waitFor(() => expect(posted).toContain(`/account/mail/discard ${JSON.stringify({ id: MAIL_ID })}`))
  })

  it('keeps the emailed file when the reader picks and imports another file instead', async () => {
    await withFile()
    const epub = await (await fetch(fieldNotesUrl)).arrayBuffer()
    const diary = new File([await (await fetch(gardenDiaryUrl)).arrayBuffer()], 'garden-diary.md')
    const posted: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = pathOf(input)
      posted.push(path)
      if (path === '/account/mail/file')
        return new Response(epub, { headers: { 'x-folio-name': encodeURIComponent('field-notes.epub') } })
      if (path === '/account/books/new')
        return Response.json({ id: 'book-1', imageBytesLeft: 10_000_000 }, { status: 201 })
      if (path.startsWith('/account/books/book-1/')) return Response.json({ ok: true })
      return Response.json({}, { status: 404 })
    })
    await open('')
    await page.getByTestId('mail-file-import').click()
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Field Notes')
    await page.getByRole('button', { name: 'Choose another file' }).click()
    await userEvent.upload(page.getByRole('button', { name: 'Choose book files' }), [diary])
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Garden Diary')
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await vi.waitFor(() => expect(posted).toContain('/account/books/book-1/finish'))
    expect(posted).not.toContain('/account/mail/discard')
  })

  it('says when the file can’t be fetched', async () => {
    await withFile()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, { status: 404 }))
    await open('')
    await page.getByTestId('mail-file-import').click()
    await expect
      .element(page.getByTestId('mail-file-error'))
      .toHaveTextContent('That file couldn’t be fetched. It may have been imported or discarded already.')
  })

  it('discards a waiting file on Discard', async () => {
    await withFile()
    const discard = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}))
    await open('')
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), mailFiles: [] })
    await page.getByTestId('mail-file-discard').click()
    await expect.element(page.getByTestId('mail-file')).not.toBeInTheDocument()
    expect(discard).toHaveBeenCalledWith(
      '/account/mail/discard',
      expect.objectContaining({ body: JSON.stringify({ id: MAIL_ID }) }),
    )
  })

  it('mentions the Folio address under the importer when the reader has none and nothing waits', async () => {
    server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), mailOffer: true })
    await open('')
    const offer = page.getByTestId('mail-offer')
    await expect
      .element(offer)
      .toHaveTextContent('You can also email a book file to your Folio address. Get one on Articles.')
    await expect.element(offer.getByRole('link', { name: 'Articles' })).toHaveAttribute('href', '/account/articles')
  })

  it('leaves the mention out otherwise', async () => {
    await open('')
    await expect.element(page.getByRole('button', { name: 'Choose book files' })).toBeVisible()
    expect(page.getByTestId('mail-offer').query()).toBeNull()
    expect(page.getByTestId('mail-file').query()).toBeNull()
  })
})

/** A book or audiobook on the list, its title and author accented, as data stays as it is in every language. */
const listed = (id: string, title: string, audioMs: number | null, chapterCount = 3) => ({
  id,
  title,
  author: 'Àðà Ŀóvéłàćé',
  chapterCount,
  importedAt: '2026-12-04T10:00:00.000Z',
  href: `/account/books/${id}`,
  readHref: `/account/books/${id}/read`,
  htmlBytes: 100,
  cover: privateCover(title),
  image: null,
  audioMs,
})

/** A file emailed to the reader, from a sender named or not, verified or not. */
const mailed = (
  id: string,
  sender: { name: string; address: string },
  senderVerified: boolean,
  fileName: string | null,
) => ({
  id,
  kind: 'file',
  subject: 'Ƒŵð: à ƀóóķ',
  sender,
  senderVerified,
  receivedAt: '2026-12-09T09:00:00.000Z',
  bytes: 1_500_000,
  fileName,
})

const MAIL_FILES = [
  mailed('7a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', { name: 'Ğŕàćé', address: 'ğŕàćé@éxàḿṕłé.óŕğ' }, true, 'fíéłð.epub'),
  mailed('8a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', { name: '', address: 'ĥóṕṕéŕ@éxàḿṕłé.óŕğ' }, false, null),
  mailed('9a8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', { name: '', address: '' }, false, 'ńóţéŝ.epub'),
]

/** What the page's loader answers with, on top of the empty page every test starts with. */
type PageData = Record<string, unknown>

/** Each state of the page: its address, what the loader answers, and what to do once it shows. */
const TEXT_STATES: [string, string, PageData, (() => Promise<string>)?][] = [
  ['empty, with free books', '', {}],
  ['empty, without free books', '', { freeBooks: false }],
  [
    'with books and an audiobook',
    '',
    {
      books: [
        listed('book-1', 'Ğàŕðéń Ðíàŕý', null),
        listed('book-2', 'Óńé Ćĥàṕţéŕ', null, 1),
        listed('book-3', 'Ƒíéłð Ńóţéŝ', 3_660_000),
      ],
      bookCount: 3,
      audiobooks: true,
    },
  ],
  ['after importing a book', '?status=imported', {}],
  ['after deleting a book', '?status=deleted', {}],
  ['after a book that wasn’t found', '?error=missing', {}],
  ['after a request that wasn’t understood', '?error=invalid', {}],
  ['after something went wrong', '?error=unavailable', {}],
  ['offering the Folio address', '', { mailOffer: true }],
  ['after using an offered match', '?status=offer-used', {}],
  ['looking up titles, with Google Books', '', { titleLookup: true, googleBooks: true }],
  ['after turning title lookup on', '?status=title-lookup-on', { titleLookup: true }],
  [
    'with a match to check',
    '',
    {
      offers: [
        detailsOffer({
          book: { id: 'book-1', title: 'Ğàŕðéń', author: 'Àðà' },
          title: 'Ğàŕðéń Ðíàŕý',
          author: 'Àðà',
          description: 'Ƒĺóŵéŕŝ.',
          series: { name: 'Ğàŕðéńŝ', number: 2 },
        }),
      ],
    },
  ],
  ['with files from email', '', { mailFiles: MAIL_FILES }],
  [
    'with an emailed file that can’t be fetched',
    '',
    { mailFiles: MAIL_FILES.slice(0, 1) },
    async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, { status: 404 }))
      await page.getByTestId('mail-file-import').click()
      return 'mail-file-error'
    },
  ],
  [
    'with an emailed file that can’t be discarded',
    '',
    { mailFiles: MAIL_FILES.slice(0, 1) },
    async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, { status: 500 }))
      await page.getByTestId('mail-file-discard').click()
      return 'mail-file-error'
    },
  ],
  [
    'with a full library and free books found',
    '',
    { bookCount: DEFAULT_LIMITS.books },
    async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ books: [{ id: 1342, title: 'Ṕŕíðé', author: 'Àúŝţéń' }], next: false }),
      )
      await userEvent.fill(page.getByTestId('free-books-query'), 'àúŝţéń')
      await page.getByTestId('free-books-submit').click()
      return 'free-books-blocked'
    },
  ],
  ['with a shared file that is gone', `?shared=${SHARE_ID}`, {}, async () => 'import-pick-error'],
  ['with a shared file too large to keep', '?shared=too-large', {}, async () => 'import-pick-error'],
]

async function openState(query: string, data: PageData, act: (() => Promise<string>) | undefined, locale: TestLocale) {
  server.getMyBooksPage.mockResolvedValue({ ...(await server.getMyBooksPage()), ...data })
  const router = await open(query, { ...SIGNED_IN, viewer: { username: 'àðà' }, locale })
  await expect.element(page.getByTestId('import-file').or(page.getByTestId('import-pick-error'))).toBeVisible()
  if (act) await expect.element(page.getByTestId(await act()).first()).toBeVisible()
  return router
}

describe('My books’ text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, query, data, act) => {
    const router = await openState(query, data, act, 'en')
    expect(pageText(router)).toMatchSnapshot()
  })

  /** Brand names stay as they are, and so do the emailed files' extensions, which are data. */
  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, query, data, act) => {
    const router = await openState(query, data, act, 'en-XA')
    timesAsIso()
    expect(
      untranslatedWords(
        [pageTitle(router), ...visibleText(document.body)],
        ['Folio', 'Project', 'Gutenberg', 'epub', 'Open', 'Library', 'Google', 'Books', 'LibriVox'],
      ),
    ).toEqual([])
  })
})
