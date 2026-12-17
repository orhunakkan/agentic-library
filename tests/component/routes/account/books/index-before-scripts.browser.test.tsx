import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/books/index'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

/**
 * My books before the importer can run: as the server renders it, which a reader without JavaScript keeps, and while
 * the importer's own chunk is still loading. The importer's chunk never loads here.
 */
const server = vi.hoisted(() => ({ getMyBooksPage: vi.fn() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the delete POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/book-actions', () => ({ handleBooksForm: vi.fn() }))
vi.mock('~/client/features/import/BookImporter', () => new Promise(() => {}))

/** Whether the page renders as the server does, before any script runs. */
const scripts = vi.hoisted(() => ({ off: false }))
vi.mock('~/client/lib/use-mounted', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/client/lib/use-mounted')>()
  return {
    useMounted: () => {
      const mounted = actual.useMounted()
      return mounted && !scripts.off
    },
  }
})

beforeEach(() => {
  scripts.off = false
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

/** Each state, with whether scripts run, and the test id of what shows it. */
const STATES: [string, boolean, string][] = [
  ['without JavaScript', false, 'import-needs-javascript'],
  ['while the importer loads', true, 'import-loading'],
]

async function open(running: boolean, shown: string, locale: TestLocale) {
  scripts.off = !running
  const router = await mountRoute(
    Route,
    '/account/books/',
    { sourceUrl: null },
    { url: '/account/books', context: { viewer: { username: 'àðà' }, locale } },
  )
  await expect.element(page.getByTestId(shown)).toBeVisible()
  if (!running) await expect.element(page.getByTestId('free-books-needs-javascript')).toBeVisible()
  return router
}

describe('My books’ text before the importer runs', () => {
  it.each(STATES)(
    'reads in English: %s (recorded after translation, checked against the earlier code)',
    async (_state, running, shown) => {
      const router = await open(running, shown, 'en')
      expect(pageText(router)).toMatchSnapshot()
    },
  )

  /** Folio's name stays as it is. */
  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, running, shown) => {
    const router = await open(running, shown, 'en-XA')
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
