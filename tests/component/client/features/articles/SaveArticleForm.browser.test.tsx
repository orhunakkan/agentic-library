import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SaveArticleForm } from '~/client/features/articles/SaveArticleForm'
import { FOLIO_DOMAIN } from '~/shared/articles/article-url'
import type { ArticleErrorCode, ArticleView } from '~/shared/articles/contract'
import { privateBookSlug } from '~/shared/content/book-slug'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { SHARE_CACHE, SHARE_SAVED_HEADER, sharedLinkUrl } from '~/shared/share/stash'
import blogHtml from '../../../../fixtures/articles/blog.html?raw'
import type { ErrorAnswer } from '../../../../support/client/answers'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const ARTICLE_URL = 'https://blog.example.com/a-long-read'
const NEW_ID = '2c7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'
const SAVED_ID = '3d7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'

const SAVED_ARTICLE: ArticleView = {
  id: SAVED_ID,
  title: 'An older read',
  site: 'blog.example.com',
  url: ARTICLE_URL,
  words: 900,
  savedAt: '2026-03-14T12:00:00Z',
  readHref: `/read/${privateBookSlug(SAVED_ID)}/chapter-1`,
  archivedAt: null,
  read: 'unread',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A refusal from the article endpoints, typed by their contract. */
const refusal = (status: number, body: ErrorAnswer<ArticleErrorCode>) => json(status, body)

let fetchSpy: MockInstance<typeof fetch>

/** The paths posted to, in order. */
const posted = () => fetchSpy.mock.calls.map(([input]) => String(input))

/**
 * Answers the save the way the server does: the page's HTML from the fetch, a new book, each chapter and the finish.
 * The article's pictures aren't answered, so they count as ones that couldn't be fetched. `fetchAnswer` replaces the
 * fetch's answer.
 */
function serverSaves(
  fetchAnswer: () => Response | Promise<Response> = () =>
    json(200, { fetch: 'f1', finalUrl: ARTICLE_URL, html: blogHtml }),
) {
  fetchSpy.mockImplementation(async (input) => {
    const path = String(input)
    if (path === '/account/articles/fetch') return fetchAnswer()
    if (path === '/account/books/new') return json(200, { id: NEW_ID, imageBytesLeft: 10_000_000 })
    if (path.startsWith(`/account/books/${NEW_ID}/chapters/`)) return json(200, { ok: true })
    if (path === `/account/books/${NEW_ID}/finish`) return json(200, { ok: true })
    throw new TypeError('Failed to fetch')
  })
}

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

function mountForm(
  props: {
    articles?: ArticleView[]
    initialUrl?: string
    max?: number
    shareId?: string
    at?: string
    locale?: TestLocale
  } = {},
) {
  return mountAt(
    props.at ?? '/account/articles',
    <SaveArticleForm
      initialUrl={props.initialUrl}
      shareId={props.shareId}
      max={props.max ?? 500}
      testHosts={[]}
      imageBytesUsed={0}
      limits={DEFAULT_LIMITS}
      articles={props.articles ?? []}
    />,
    { viewer: { username: 'ada' }, locale: props.locale },
    /** Strict mode runs effects twice, as development builds can, so a save started on mount must still start once. */
    { strict: true },
  )
}

const field = page.getByRole('textbox', { name: 'Article address' })
const save = page.getByRole('button', { name: 'Save' })
const alert = page.getByRole('alert')
/** The progress line is announced as it changes, but is a plain paragraph with no role of its own. */
const progress = page.getByTestId('articles-progress')

async function saveUrl(url = ARTICLE_URL) {
  await userEvent.fill(field, url)
  await userEvent.click(save)
}

describe('SaveArticleForm', () => {
  it('starts with the address it was given', async () => {
    await mountForm({ initialUrl: ARTICLE_URL })
    await expect.element(field).toHaveValue(ARTICLE_URL)
    await expect.element(field).toHaveAttribute('placeholder', 'https://example.com/a-long-read')
    await expect.element(progress).toBeEmptyDOMElement()
  })

  it('saves the article, clears the field and links to it, saying which pictures it couldn’t keep', async () => {
    serverSaves()
    const router = await mountForm()
    const reload = vi.spyOn(router, 'invalidate')
    await saveUrl()
    await expect.element(progress).toHaveTextContent('Saved, without 2 pictures that couldn’t be fetched. Read it')
    await expect
      .element(progress.getByRole('link', { name: 'Read it' }))
      .toHaveAttribute('href', `/account/books/${NEW_ID}`)
    await expect.element(field).toHaveValue('')
    expect(reload).toHaveBeenCalled()
    expect(posted()).toContain('/account/books/new')
    expect(posted()).toContain(`/account/books/${NEW_ID}/finish`)
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({ url: ARTICLE_URL })
  })

  it('links a new article to its reading page once the list has it', async () => {
    serverSaves()
    await mountForm({ articles: [{ ...SAVED_ARTICLE, id: NEW_ID, readHref: '/read/new/chapter-1' }] })
    await saveUrl()
    await expect.element(progress.getByRole('link', { name: 'Read it' })).toHaveAttribute('href', '/read/new/chapter-1')
  })

  it('shows its progress and holds the Save button while the page is fetched', async () => {
    let release: (response: Response) => void = () => {}
    serverSaves(() => new Promise<Response>((resolve) => (release = resolve)))
    await mountForm()
    await saveUrl()
    await expect.element(progress).toHaveTextContent('Fetching the page…')
    await expect.element(save).toBeDisabled()
    await expect.element(save).toHaveAttribute('aria-busy', 'true')
    release(json(200, { fetch: 'f1', finalUrl: ARTICLE_URL, html: blogHtml }))
    await expect.element(progress).toHaveTextContent('Saved, without 2 pictures that couldn’t be fetched. Read it')
    await expect.element(save).toBeEnabled()
  })

  it('sends one save at a time', async () => {
    serverSaves(() => new Promise<Response>(() => {}))
    await mountForm()
    await saveUrl()
    await expect.element(progress).toHaveTextContent('Fetching the page…')
    /** The button is disabled, but the form can still be sent another way, as Enter in the field would. */
    document.querySelector('form')?.requestSubmit()
    /** A second save would load the saver before it fetches, so give it the time to. */
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(posted().filter((p) => p === '/account/articles/fetch')).toHaveLength(1)
  })
})

describe('SaveArticleForm opened from a share', () => {
  const SHARE_ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
  const sharedAt = `/account/articles?url=${encodeURIComponent(ARTICLE_URL)}&shared=${SHARE_ID}`

  /** Marks the share as the service worker does when the share sheet sends it. */
  async function markShare() {
    const cache = await caches.open(SHARE_CACHE)
    await cache.put(
      sharedLinkUrl(SHARE_ID),
      new Response(null, { headers: { [SHARE_SAVED_HEADER]: String(Date.now()) } }),
    )
  }

  beforeEach(async () => {
    await caches.delete(SHARE_CACHE)
  })

  it('saves a marked share at once, posting it once, and takes the share out of the page’s address', async () => {
    await markShare()
    serverSaves()
    const router = await mountForm({ initialUrl: ARTICLE_URL, shareId: SHARE_ID, at: sharedAt })
    await expect.element(progress).toHaveTextContent('Saved, without 2 pictures that couldn’t be fetched. Read it')
    expect(posted().filter((p) => p === '/account/articles/fetch')).toHaveLength(1)
    expect(router.state.location.href).toBe('/account/articles')
    expect(await (await caches.open(SHARE_CACHE)).match(sharedLinkUrl(SHARE_ID))).toBeUndefined()
  })

  it('takes the share out of the address as soon as the save starts, so a reload doesn’t save again', async () => {
    await markShare()
    serverSaves(() => new Promise<Response>(() => {}))
    const router = await mountForm({ initialUrl: ARTICLE_URL, shareId: SHARE_ID, at: sharedAt })
    await expect.element(progress).toHaveTextContent('Fetching the page…')
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/articles'))
  })

  it('only fills the field for a share with no mark, as a link from another site would be', async () => {
    serverSaves()
    const router = await mountForm({ initialUrl: ARTICLE_URL, shareId: SHARE_ID, at: sharedAt })
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/articles'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect.element(field).toHaveValue(ARTICLE_URL)
    await expect.element(progress).toBeEmptyDOMElement()
  })

  it('sends nothing until Save is pressed when the page wasn’t opened from a share', async () => {
    serverSaves()
    await mountForm({ initialUrl: ARTICLE_URL })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(fetchSpy).not.toHaveBeenCalled()
    await userEvent.click(save)
    await expect.element(progress).toHaveTextContent('Saved, without 2 pictures that couldn’t be fetched. Read it')
  })

  it('says why a shared address can’t be saved', async () => {
    await markShare()
    await mountForm({ initialUrl: `https://${FOLIO_DOMAIN}/library`, shareId: SHARE_ID, at: sharedAt })
    await expect.element(alert).toHaveTextContent('That’s a Folio address. Open it in Folio instead.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('shows the already-saved message, with its link, for an address saved before', async () => {
    await markShare()
    serverSaves(() => refusal(409, { error: 'exists', id: SAVED_ID }))
    await mountForm({ initialUrl: ARTICLE_URL, shareId: SHARE_ID, articles: [SAVED_ARTICLE], at: sharedAt })
    await expect.element(alert).toHaveTextContent('You’ve already saved this article. Read it')
    await expect.element(alert.getByRole('link', { name: 'Read it' })).toHaveAttribute('href', SAVED_ARTICLE.readHref)
  })
})

describe('SaveArticleForm’s refusals', () => {
  it('asks for an address before sending anything, marking the field', async () => {
    await mountForm()
    await userEvent.click(save)
    await expect.element(alert).toHaveTextContent('Paste an article’s address.')
    await expect.element(field).toHaveAttribute('aria-invalid', 'true')
    await expect.element(field).toHaveAccessibleDescription('Paste an article’s address.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses an address that isn’t http or https, and one on this site', async () => {
    await mountForm()
    await saveUrl('ftp://example.com/a-long-read')
    await expect.element(alert).toHaveTextContent('Only http and https addresses can be saved.')
    /** The test page's own host is localhost, which is refused as private first, so this uses Folio's domain. */
    await saveUrl(`https://${FOLIO_DOMAIN}/library`)
    await expect.element(alert).toHaveTextContent('That’s a Folio address. Open it in Folio instead.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('says why the site’s page couldn’t be fetched', async () => {
    serverSaves(() => refusal(422, { error: 'page_not_found' }))
    await mountForm()
    await saveUrl()
    await expect.element(alert).toHaveTextContent('That site has no page at that address.')
    expect(alert.getByRole('button', { name: 'Retry' }).query()).toBeNull()
    await expect.element(progress).toBeEmptyDOMElement()
  })

  it('offers a retry when the site couldn’t be reached, and saves on it', async () => {
    let first = true
    serverSaves(() => {
      if (!first) return json(200, { fetch: 'f1', finalUrl: ARTICLE_URL, html: blogHtml })
      first = false
      return refusal(502, { error: 'unavailable' })
    })
    await mountForm()
    await saveUrl()
    await expect.element(alert).toHaveTextContent('Couldn’t reach that site. Check the address and try again. Retry')
    await userEvent.click(alert.getByRole('button', { name: 'Retry' }))
    await expect.element(progress).toHaveTextContent('Saved, without 2 pictures that couldn’t be fetched. Read it')
    await expect.element(alert).not.toBeInTheDocument()
    await expect.element(field).not.toHaveAttribute('aria-invalid')
  })

  it('links to an article already saved from that address', async () => {
    serverSaves(() => refusal(409, { error: 'exists', id: SAVED_ID }))
    await mountForm({ articles: [SAVED_ARTICLE] })
    await saveUrl()
    await expect.element(alert).toHaveTextContent('You’ve already saved this article. Read it')
    await expect.element(alert.getByRole('link', { name: 'Read it' })).toHaveAttribute('href', SAVED_ARTICLE.readHref)
  })

  it('points a file’s address to My books', async () => {
    serverSaves(() => refusal(422, { error: 'not_html' }))
    await mountForm()
    await saveUrl()
    await expect.element(alert.getByRole('link', { name: 'My books' })).toHaveAttribute('href', '/account/books')
  })

  it('says how many articles an account keeps, from the server or the page', async () => {
    serverSaves(() => refusal(409, { error: 'quota', scope: 'articles', max: 300 }))
    await mountForm({ max: 500 })
    await saveUrl()
    await expect
      .element(alert)
      .toHaveTextContent('You have 300 saved articles, the most an account can keep. Delete one to save another.')
    serverSaves(() => refusal(409, { error: 'quota', scope: 'articles' }))
    await saveUrl()
    await expect
      .element(alert)
      .toHaveTextContent('You have 500 saved articles, the most an account can keep. Delete one to save another.')
  })

  it('says when to try again after saving too much', async () => {
    serverSaves(() => refusal(429, { error: 'limited', retryAt: null }))
    await mountForm()
    await saveUrl()
    await expect.element(alert).toHaveTextContent('You’ve saved a lot in the last hour. Try again later.')
  })

  it('says something went wrong, with a retry, when the network fails', async () => {
    await mountForm()
    await saveUrl()
    await expect.element(alert).toHaveTextContent('Something went wrong. Try again. Retry')
  })
})

/**
 * Each state the form shows after Save, for its text: how the server answers, the address typed (none for an empty
 * field), and what shows once the state is reached.
 */
const TEXT_STATES: [string, () => void, string, string][] = [
  ['fetching the page', () => serverSaves(() => new Promise<Response>(() => {})), ARTICLE_URL, 'articles-progress'],
  ['saved, without the pictures it couldn’t fetch', () => serverSaves(), ARTICLE_URL, 'articles-read-new'],
  ['with no address', () => {}, '', 'articles-error'],
  ['with an address that isn’t http or https', () => {}, 'ftp://example.com/a-long-read', 'articles-error'],
  [
    'with a page that isn’t there',
    () => serverSaves(() => refusal(422, { error: 'page_not_found' })),
    ARTICLE_URL,
    'articles-error',
  ],
  [
    'with a site it couldn’t reach',
    () => serverSaves(() => refusal(502, { error: 'unavailable' })),
    ARTICLE_URL,
    'articles-retry',
  ],
  [
    'with an article already saved',
    () => serverSaves(() => refusal(409, { error: 'exists', id: SAVED_ID })),
    ARTICLE_URL,
    'articles-open-existing',
  ],
  [
    'with a file’s address',
    () => serverSaves(() => refusal(422, { error: 'not_html' })),
    ARTICLE_URL,
    'articles-my-books',
  ],
  [
    'with no room',
    () => serverSaves(() => refusal(409, { error: 'quota', scope: 'articles', max: 300 })),
    ARTICLE_URL,
    'articles-error',
  ],
  [
    'after saving too much',
    () => serverSaves(() => refusal(429, { error: 'limited', retryAt: null })),
    ARTICLE_URL,
    'articles-error',
  ],
  ['when the network fails', () => {}, ARTICLE_URL, 'articles-retry'],
]

async function showState(prepare: () => void, url: string, shown: string, locale: TestLocale = 'en') {
  prepare()
  await mountForm({ articles: [SAVED_ARTICLE], locale })
  if (url) await userEvent.fill(page.getByTestId('articles-url'), url)
  await userEvent.click(page.getByTestId('articles-save'))
  await expect.element(page.getByTestId(shown)).toBeVisible()
  if (shown === 'articles-progress') await expect.element(progress).not.toBeEmptyDOMElement()
}

describe('SaveArticleForm’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, prepare, url, shown) => {
    await showState(prepare, url, shown)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, prepare, url, shown) => {
    await showState(prepare, url, shown, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
