import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { privateBookSlug, refFor } from '~/shared/content/book-slug'
import { privateBookHref } from '~/shared/content/private-book'
import { it, raw } from '../../../support/server/db-test'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { readAccount } from '~/server/account-data/store'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import {
  articlesState,
  fetchOptions,
  handleArticleFetch,
  handleArticlePicture,
  handleArticlesForm,
  myArticlesState,
} from '~/server/articles/actions'
import type { ResolvedAddress } from '~/server/articles/address-guard'
import { enter, IN_FLIGHT_MAX, resetPacing } from '~/server/articles/pacing'
import { find, hold, PENDING_TTL_MS } from '~/server/articles/pending'
import { summariesSettled } from '~/server/articles/summary'
import type { WebFetchOptions } from '~/server/articles/web-fetch'
import { handleChapter, handleFinish, handleNewBook } from '~/server/book-actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { publicResolve, systemResolve } from '~/server/outbound-address'
import { ARTICLE_FETCH_LIMIT, ARTICLE_PICTURE_LIMIT, ARTICLE_SAVE_LIMIT, IMPORT_LIMIT } from '~/server/rate-limit'
import { finishBook, getStatus, setStatus } from '~/server/reading-status/store'
import { createShelf, listShelves } from '~/server/shelves/store'
import {
  countedArticles,
  countedBooks,
  finishImport,
  listArticles,
  listBooks,
  listSearchEntries,
  loadBookPage,
  setArchived,
  startImport,
  storeChapter,
} from '~/server/user-books'
import { setAiModel } from '~/server/users'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER } from '~/shared/shelves/shelves'
import { type CompatibleStub, STUB_ENDPOINT_BEHAVIOURS, startCompatibleStub } from '../../../stubs/compatible-stub'
import { fillPace } from '../../../support/server/pace'
import { signedInReader } from '../../../support/server/users'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
const routes = new Map<string, Handler>()
let server: Server
let port = 0

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000020000000200802000000fc18eda30000001d49444154789cedc1010d000000c2a0f74f6d0e37a00000000000000000be0d210000014e5b0e5f0000000049454e44ae426082',
  'hex',
)
const ARTICLE_HTML = `<!doctype html><html lang="en"><head><title>A long read</title></head><body>
  <nav>menu</nav><article><h1>A long read</h1><p>${'Words of the article. '.repeat(40)}</p>
  <img src="/p.png" srcset="/p-800.png 800w"><img data-src="lazy.png"></article></body></html>`

const db = () => getDb()

beforeAll(async () => {
  server = createServer((req, res) => {
    const handler =
      routes.get(new URL(req.url ?? '/', 'http://x').pathname) ??
      ((_q: IncomingMessage, r: ServerResponse) => r.writeHead(404).end())
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await closeDb()
})
beforeEach(async () => {
  resetPacing()
  routes.clear()
  routes.set('/article', (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(ARTICLE_HTML))
  routes.set('/p.png', (_req, res) => res.writeHead(200, { 'content-type': 'image/png' }).end(PNG))
})

const WEB: WebFetchOptions = {
  resolve: async (): Promise<ResolvedAddress[]> => [{ address: '93.184.216.34', family: 4 }],
  connect: () => ({ address: '127.0.0.1', family: 4, port }),
}

const origin = getConfig().appOrigin

/** A plain member: no grant and no subscription, so the limits here are every account's. */
const signedIn = () => signedInReader(db())

const post = (path: string, cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const get = (cookie: string | null) => new Request(`${origin}/account/articles`, { headers: cookie ? { cookie } : {} })

const fetchArticle = (cookie: string | null, url: unknown, headers: Record<string, string> = {}) =>
  handleArticleFetch(post('/account/articles/fetch', cookie, { url }, headers), WEB)
const fetchPicture = (cookie: string | null, fetch: string, url: string) =>
  handleArticlePicture(post('/account/articles/picture', cookie, { fetch, url }), WEB)

const answer = async (response: Response) => [
  response.status,
  response.status === 403 ? null : (((await response.json()) as { error?: string }).error ?? null),
]

async function fetched(cookie: string, url = 'http://news.test/article') {
  const response = await fetchArticle(cookie, url)
  expect(response.status).toBe(200)
  return (await response.json()) as { fetch: string; finalUrl: string; html: string }
}

const META = { title: 'A long read', author: 'news.test', language: 'en', chapterCount: 1 }
const CHAPTER = { title: 'A long read', blocks: [{ type: 'paragraph', runs: [{ text: 'One two three four.' }] }] }
const start = (cookie: string, body: object) => handleNewBook(post('/account/books/new', cookie, body))

async function saved(cookie: string, url = 'http://news.test/article') {
  const { fetch } = await fetched(cookie, url)
  const started = await start(cookie, { ...META, article: fetch })
  expect(started.status).toBe(201)
  const { id } = (await started.json()) as { id: string }
  const chapter = await handleChapter(post(`/account/books/${id}/chapters/0`, cookie, CHAPTER), id, '0')
  expect(chapter.status).toBe(200)
  expect((await handleFinish(post(`/account/books/${id}/finish`, cookie, {}), id)).status).toBe(200)
  return id
}

/** The database serves the next request's session lookup, and is down for what comes after it. */
function databaseDownAfterSignIn() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const actual = getDb()
  vi.mocked(getDb)
    .mockImplementationOnce(() => actual)
    .mockImplementationOnce(() => {
      throw new Error('down')
    })
}

async function fillArticles(userId: number, count: number) {
  await raw`
    insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url)
    select ${userId}, 'Filler', 'a', 'en', 1, 'ready', now(), 'https://filler.test/' || n
    from generate_series(1, ${count}) n`
}

describe('the table', () => {
  it('checks the address’s length, the words’ range, and that an article is never an audiobook', async () => {
    const { user } = await signedIn()
    const insert = (url: string, words: number | null, format: string | null) => raw`
      insert into user_books (user_id, title, author, language, chapter_count, article_url, article_words, format)
      values (${user.id}, 't', 'a', 'en', 1, ${url}, ${words}, ${format})`
    await expect(insert('', null, null)).rejects.toThrow(/check/)
    await expect(insert('x'.repeat(2001), null, null)).rejects.toThrow(/check/)
    await expect(insert('https://a.test/', -1, null)).rejects.toThrow(/check/)
    await expect(insert('https://a.test/', 10_000_001, null)).rejects.toThrow(/check/)
    await expect(insert('https://a.test/', null, 'audio')).rejects.toThrow(/user_books_article_not_audio/)
    await insert('https://a.test/', 5, null)
  })
})

describe('POST /account/articles/fetch', () => {
  it('fetches the page, holds it, and answers its HTML and final address', async () => {
    const { user, cookie } = await signedIn()
    routes.set('/go', (_req, res) => res.writeHead(301, { location: '/article?utm_source=x#top' }).end())
    const body = await fetched(cookie, 'http://news.test/go')
    expect(body.finalUrl).toBe('http://news.test/article?utm_source=x#top')
    expect(body.html).toContain('Words of the article.')
    const pending = await find(getDb(), user.id, body.fetch)
    expect(pending?.url).toBe('http://news.test/article')
    expect([...(pending?.pictures ?? [])]).toEqual([
      'http://news.test/p.png',
      'http://news.test/p-800.png',
      'http://news.test/lazy.png',
    ])
  })

  it('answers each refused address with its reason, before any request', async () => {
    const { cookie } = await signedIn()
    const cases: [string, string][] = [
      ['', 'empty'],
      [`https://a.test/${'x'.repeat(2000)}`, 'too_long'],
      ['not a url', 'not_url'],
      ['ftp://a.test/', 'scheme'],
      ['https://a.test:8080/', 'port'],
      ['https://u:p@a.test/', 'credentials'],
      ['http://localhost/x', 'private_host'],
      ['http://169.254.169.254/', 'private_host'],
      ['https://dev.agenticlibrary.app/library', 'own_site'],
    ]
    for (const [url, reason] of cases) {
      const response = await fetchArticle(cookie, url)
      expect([response.status, await response.json()], url).toEqual([400, { error: 'invalid', reason }])
    }
  })

  it('refuses a redirect inside, and says what the site answered', async () => {
    const { cookie } = await signedIn()
    routes.set('/inside', (_req, res) => res.writeHead(302, { location: 'http://127.0.0.1:5432/' }).end())
    routes.set('/forbidden', (_req, res) => res.writeHead(403).end())
    routes.set('/broken', (_req, res) => res.writeHead(500).end())
    routes.set('/pdf', (_req, res) => res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF'))
    routes.set('/huge', (_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(6 * 1024 * 1024) }).end(),
    )
    routes.set('/loop', (_req, res) => res.writeHead(302, { location: '/loop' }).end())
    const cases: [string, number, string][] = [
      ['/inside', 422, 'blocked'],
      ['/missing', 404, 'page_not_found'],
      ['/forbidden', 422, 'refused'],
      ['/broken', 502, 'unavailable'],
      ['/pdf', 422, 'not_html'],
      ['/huge', 413, 'too_large'],
      ['/loop', 422, 'too_many_redirects'],
    ]
    for (const [path, status, error] of cases)
      expect(await answer(await fetchArticle(cookie, `http://news.test${path}`)), path).toEqual([status, error])
  })

  it('logs a failure without its address or host', async () => {
    const { cookie } = await signedIn()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    routes.set('/secret-path', (_req, res) => res.writeHead(500).end())
    await fetchArticle(cookie, 'http://private-site.test/secret-path')
    const lines = logged.mock.calls.flat().join('\n')
    expect(lines).toContain('unavailable (500)')
    expect(lines).not.toMatch(/private-site|secret-path/)
  })

  it('holds a reader to 60 fetches an hour, and the server to 4 at once', async () => {
    const { user, cookie } = await signedIn()
    await fillPace('article-page', String(user.id), ARTICLE_FETCH_LIMIT.max)
    const limited = await fetchArticle(cookie, 'http://news.test/article')
    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ error: 'limited', retryAt: expect.any(String) })
    await raw`delete from pace_events`
    const held = Array.from({ length: IN_FLIGHT_MAX.page }, () => enter('page'))
    expect(await answer(await fetchArticle(cookie, 'http://news.test/article'))).toEqual([503, 'busy'])
    for (const release of held) release?.()
    expect((await fetchArticle(cookie, 'http://news.test/article')).status).toBe(200)
  })

  it('says an article is saved already, by the address typed or the one it redirects to', async () => {
    const { cookie } = await signedIn()
    const id = await saved(cookie)
    const typed = await fetchArticle(cookie, 'http://news.test/article#comments')
    expect([typed.status, await typed.json()]).toEqual([409, { error: 'exists', id }])
    routes.set('/short', (_req, res) => res.writeHead(302, { location: '/article?fbclid=1' }).end())
    const redirected = await fetchArticle(cookie, 'http://news.test/short')
    expect([redirected.status, await redirected.json()]).toEqual([409, { error: 'exists', id }])
    const other = await signedIn()
    expect((await fetchArticle(other.cookie, 'http://news.test/article')).status).toBe(200)
  })

  it('refuses no session and bad bodies', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await fetchArticle(null, 'http://news.test/article'))).toEqual([401, 'signed_out'])
    const send = (body: string) => handleArticleFetch(post('/account/articles/fetch', cookie, body), WEB)
    expect(await answer(await send('not json'))).toEqual([400, 'invalid'])
    expect(await answer(await send(JSON.stringify({ url: 1 })))).toEqual([400, 'invalid'])
    expect(await answer(await send(JSON.stringify({ url: 'a.test', more: 1 })))).toEqual([400, 'invalid'])
    expect(await answer(await send(JSON.stringify(['a.test'])))).toEqual([400, 'invalid'])
  })

  it('fails when the database does', async () => {
    const { cookie } = await signedIn()
    databaseDownAfterSignIn()
    expect(await answer(await fetchArticle(cookie, 'http://news.test/article'))).toEqual([500, 'failed'])
  })
})

describe('POST /account/articles/picture', () => {
  it('serves a picture the page named, sniffed, with the headers of a stored picture', async () => {
    const { cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    const response = await fetchPicture(cookie, fetch, 'http://news.test/p.png')
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(PNG.length),
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, no-store',
    })
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG)).toBe(true)
  })

  it('is a 404 for an address the page didn’t name, another reader’s fetch, an expired one and a non-picture', async () => {
    const { user, cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/other.png'))).toEqual([404, 'not_found'])
    const other = await signedIn()
    expect(await answer(await fetchPicture(other.cookie, fetch, 'http://news.test/p.png'))).toEqual([404, 'not_found'])
    const old = await hold(
      getDb(),
      user.id,
      'http://news.test/article',
      ['http://news.test/p.png'],
      new Date(Date.now() - PENDING_TTL_MS),
    )
    expect(await answer(await fetchPicture(cookie, old, 'http://news.test/p.png'))).toEqual([404, 'not_found'])
    routes.set('/lazy.png', (_req, res) => res.writeHead(200, { 'content-type': 'image/png' }).end('<svg></svg>'))
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/lazy.png'))).toEqual([404, 'not_found'])
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/p-800.png'))).toEqual([
      404,
      'page_not_found',
    ])
  })

  it('refuses a picture over 10 MB, and holds a reader to 1,200 an hour and the server to 8 at once', async () => {
    const { user, cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    routes.set('/p-800.png', (_req, res) =>
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(11 * 1024 * 1024) }).end(),
    )
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/p-800.png'))).toEqual([413, 'too_large'])
    const held = Array.from({ length: IN_FLIGHT_MAX.picture }, () => enter('picture'))
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/p.png'))).toEqual([503, 'busy'])
    for (const release of held) release?.()
    await fillPace('article-picture', String(user.id), ARTICLE_PICTURE_LIMIT.max)
    expect(await answer(await fetchPicture(cookie, fetch, 'http://news.test/p.png'))).toEqual([429, 'limited'])
  })

  it('refuses no session and bad bodies', async () => {
    const { cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    const send = (body: unknown, c: string | null = cookie) =>
      handleArticlePicture(post('/account/articles/picture', c, body), WEB)
    expect(await answer(await send({ fetch, url: 'http://news.test/p.png' }, null))).toEqual([401, 'signed_out'])
    expect(await answer(await send({ fetch }))).toEqual([400, 'invalid'])
    expect(await answer(await send('nope'))).toEqual([400, 'invalid'])
  })

  it('is unavailable when resolving throws, and failed when anything else does', async () => {
    const { cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const request = () => post('/account/articles/picture', cookie, { fetch, url: 'http://news.test/p.png' })
    const resolving = handleArticlePicture(request(), {
      ...WEB,
      resolve: () => {
        throw new Error('not a promise')
      },
    })
    expect(await answer(await resolving)).toEqual([502, 'unavailable'])
    const broken = Object.defineProperty({ ...WEB }, 'timeouts', {
      enumerable: true,
      get() {
        throw new Error('broken')
      },
    })
    expect(await answer(await handleArticlePicture(request(), broken))).toEqual([500, 'failed'])
  })
})

describe('saving an article', () => {
  it('makes an article row from the pending fetch, and finishes it with its words and article.saved', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    const [row] = await raw<{ article_url: string; article_words: number; status: string }[]>`
      select article_url, article_words, status from user_books where id = ${id}`
    expect(row).toEqual({ article_url: 'http://news.test/article', article_words: 4, status: 'ready' })
    const events = await raw<{ event: string; detail: unknown }[]>`
      select event, detail from audit_events where user_id = ${user.id} order by id`
    expect(events).toEqual([{ event: 'article.saved', detail: { id, pictures: 0 } }])
    expect(await loadBookPage(db(), user.id, id)).toMatchObject({
      articleUrl: 'http://news.test/article',
      articleWords: 4,
    })
  })

  it('takes a fetch once, and refuses an expired, unknown or malformed one', async () => {
    const { cookie } = await signedIn()
    const { fetch } = await fetched(cookie)
    expect((await start(cookie, { ...META, article: fetch })).status).toBe(201)
    expect(await answer(await start(cookie, { ...META, article: fetch }))).toEqual([409, 'expired'])
    expect(await answer(await start(cookie, { ...META, article: '6f1c0000-0000-4000-8000-000000000000' }))).toEqual([
      409,
      'expired',
    ])
    expect(await answer(await start(cookie, { ...META, article: 'nope' }))).toEqual([400, 'invalid'])
    expect(await answer(await start(cookie, { ...META, article: 1 }))).toEqual([400, 'invalid'])
  })

  it('holds a plain member to the articles limit it is given, and counts articles apart from the books', async () => {
    const limits = { ...DEFAULT_LIMITS, articles: 3 }
    const { user } = await signedIn()
    const book = { ...META, details: NO_DETAILS }
    await fillArticles(user.id, 2)
    expect((await startImport(db(), user.id, book, new Date(), limits, { url: 'https://a.test/third' })).ok).toBe(true)
    expect(await countedArticles(db(), user.id)).toBe(3)
    expect(await startImport(db(), user.id, book, new Date(), limits, { url: 'https://a.test/fourth' })).toEqual({
      ok: false,
      reason: 'quota',
      max: 3,
    })
    expect(await countedBooks(db(), user.id)).toBe(0)
    expect((await startImport(db(), user.id, book, new Date(), limits)).ok).toBe(true)
  })

  it('says the article is saved already at the start too', async () => {
    const { cookie } = await signedIn()
    const first = await fetched(cookie)
    const second = await fetched(cookie)
    const id = await (async () => {
      const started = await start(cookie, { ...META, article: first.fetch })
      const { id } = (await started.json()) as { id: string }
      await handleChapter(post(`/account/books/${id}/chapters/0`, cookie, CHAPTER), id, '0')
      await handleFinish(post(`/account/books/${id}/finish`, cookie, {}), id)
      return id
    })()
    const again = await start(cookie, { ...META, article: second.fetch })
    expect([again.status, await again.json()]).toEqual([409, { error: 'exists', id }])
  })

  it('holds a reader to 60 saves an hour, without touching the imports’ 10', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into audit_events (user_id, event, detail)
      select ${user.id}, 'book.imported', '{}'::jsonb from generate_series(1, ${IMPORT_LIMIT.max})`
    expect((await start(cookie, { ...META, article: (await fetched(cookie)).fetch })).status).toBe(201)
    expect(await answer(await start(cookie, META))).toEqual([429, 'rate'])
    await raw`
      insert into audit_events (user_id, event, detail)
      select ${user.id}, 'article.saved', '{}'::jsonb from generate_series(1, ${ARTICLE_SAVE_LIMIT.max})`
    const limited = await start(cookie, {
      ...META,
      article: (await fetched(cookie, 'http://news.test/article?b')).fetch,
    })
    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ error: 'limited', retryAt: expect.any(String) })
  })

  it('works on the store directly, with and without an article', async () => {
    const { user } = await signedIn()
    const book = { ...META, details: NO_DETAILS }
    const article = await startImport(db(), user.id, book, new Date(), DEFAULT_LIMITS, { url: 'https://a.test/x' })
    if (!article.ok) throw new Error('refused')
    await storeChapter(
      db(),
      user.id,
      article.id,
      0,
      { title: 'x', pages: ['<p>one <em>two</em></p>', '<p></p>'] },
      DEFAULT_LIMITS,
    )
    expect(await finishImport(db(), user.id, article.id, null)).toBe('ok')
    expect(await listArticles(db(), user.id)).toMatchObject([{ id: article.id, words: 2, url: 'https://a.test/x' }])
  })
})

describe('reads and bookkeeping', () => {
  it('lists articles apart from books, newest first, and only the reader’s own', async () => {
    const { user, cookie } = await signedIn()
    const first = await saved(cookie, 'http://news.test/article?1')
    const second = await saved(cookie, 'http://news.test/article?2')
    expect(await listBooks(db(), user.id)).toEqual([])
    expect((await listArticles(db(), user.id)).map((a) => a.id)).toEqual([second, first])
    const state = await articlesState(get(cookie))
    expect(state).toMatchObject({
      state: 'ready',
      max: DEFAULT_LIMITS.articles,
      limits: DEFAULT_LIMITS,
      testHosts: [],
      imageBytesUsed: 0,
      articles: [
        { id: second, title: 'A long read', site: 'news.test', url: 'http://news.test/article?2', words: 4 },
        { id: first },
      ],
    })
    if (state.state === 'ready')
      expect(state.articles[0]?.readHref).toBe(`/read/${privateBookSlug(second)}/a-long-read`)
    const row = await myArticlesState(get(cookie))
    expect(row).toMatchObject({ slug: 'articles', title: 'Articles', books: [{ title: 'A long read' }, {}] })

    const other = await signedIn()
    expect(await articlesState(get(other.cookie))).toMatchObject({ state: 'ready', articles: [] })
    expect(await myArticlesState(get(other.cookie))).toBeNull()
    expect(await loadBookPage(db(), other.user.id, first)).toBeNull()
  })

  it('says whether each article is unread, started or read, and when it was archived, listing every one', async () => {
    const { user, cookie } = await signedIn()
    const ids: Record<string, string> = {}
    for (const name of ['none', 'toRead', 'placed', 'reading', 'gaveUp', 'finished', 'readToEnd'])
      ids[name] = await saved(cookie, `http://news.test/article?${name}`)
    const ref = (name: string) => refFor(privateBookSlug(ids[name] ?? ''))
    await setStatus(db(), user.id, ref('toRead'), 'to_read')
    await setStatus(db(), user.id, ref('reading'), 'reading')
    await setStatus(db(), user.id, ref('gaveUp'), 'did_not_finish')
    await setStatus(db(), user.id, ref('finished'), 'finished')
    await finishBook(db(), user.id, ref('readToEnd'))
    await raw`
      insert into reading_places (user_id, user_book_id, chapter, page, at, device)
      values (${user.id}, ${ids.placed ?? ''}, 'a-long-read', 1, now(), 'test')`
    await setArchived(db(), user.id, ids.finished ?? '', true)
    const state = await articlesState(get(cookie))
    if (state.state !== 'ready') throw new Error(state.state)
    const by = new Map(state.articles.map((a) => [a.id, a]))
    const read = (name: string) => by.get(ids[name] ?? '')?.read
    expect([read('none'), read('toRead')]).toEqual(['unread', 'unread'])
    expect([read('placed'), read('reading'), read('gaveUp')]).toEqual(['started', 'started', 'started'])
    expect([read('finished'), read('readToEnd')]).toEqual(['read', 'read'])
    expect(state.articles).toHaveLength(7)
    expect(by.get(ids.finished ?? '')?.archivedAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/)
    expect(by.get(ids.none ?? '')?.archivedAt).toBeNull()
  })

  it('shows the inbox alone on the Articles shelf, and no shelf once every article is archived', async () => {
    const { user, cookie } = await signedIn()
    const kept = await saved(cookie, 'http://news.test/article?kept')
    const filed = await saved(cookie, 'http://news.test/article?filed')
    await setArchived(db(), user.id, filed, true)
    const shelf = await myArticlesState(get(cookie))
    expect(shelf?.books.map((b) => b.slug)).toEqual([privateBookSlug(kept)])
    await setArchived(db(), user.id, kept, true)
    expect(await myArticlesState(get(cookie))).toBeNull()
    const found = await listSearchEntries(db(), user.id)
    expect(found.map((entry) => entry.href).sort()).toEqual([privateBookHref(filed), privateBookHref(kept)].sort())
  })

  it('answers signed_out and unavailable', async () => {
    expect(await articlesState(get(null))).toEqual({ state: 'signed_out' })
    expect(await myArticlesState(get(null))).toBeNull()
    const { cookie } = await signedIn()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = () => {
      throw new Error('down')
    }
    vi.mocked(getDb).mockImplementationOnce(broken)
    expect(await articlesState(get(cookie))).toEqual({ state: 'unavailable' })
    vi.mocked(getDb).mockImplementationOnce(broken)
    expect(await myArticlesState(get(cookie))).toBeNull()
  })

  it('exports the address and length, and deletes articles with the account', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    const rows = await readAccount(db(), user.id)
    expect(rows?.privateBooks).toMatchObject([
      { id, articleUrl: 'http://news.test/article', articleWords: 4, archivedAt: null },
    ])
    await setArchived(db(), user.id, id, true)
    expect((await readAccount(db(), user.id))?.privateBooks[0]?.archivedAt).toBeInstanceOf(Date)
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from user_books where id = ${id}`).toHaveLength(0)
  })
})

const form = (cookie: string | null, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  handleArticlesForm(
    new Request(`${origin}/account/articles`, {
      method: 'POST',
      headers: { origin, ...(cookie ? { cookie } : {}), ...headers },
      body: new URLSearchParams(fields),
    }),
  )
const where = (response: Response) => [response.status, response.headers.get('location')]

describe('POST /account/articles (Delete)', () => {
  it('deletes the reader’s article and goes back to the list', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    expect(where(await form(cookie, { intent: 'delete', id }))).toEqual([303, '/account/articles?status=deleted'])
    expect(await listArticles(db(), user.id)).toEqual([])
    const [event] = await raw<{ detail: unknown }[]>`select detail from audit_events where event = 'book.deleted'`
    expect(event?.detail).toEqual({ bookId: id })
  })

  it('deletes no book, and no other reader’s article', async () => {
    const { user, cookie } = await signedIn()
    const book = await startImport(db(), user.id, { ...META, details: NO_DETAILS }, new Date(), DEFAULT_LIMITS)
    if (!book.ok) throw new Error('refused')
    expect(where(await form(cookie, { intent: 'delete', id: book.id }))).toEqual([
      303,
      '/account/articles?error=missing',
    ])
    const other = await signedIn()
    const theirs = await saved(other.cookie)
    expect(where(await form(cookie, { intent: 'delete', id: theirs }))).toEqual([
      303,
      '/account/articles?error=missing',
    ])
    expect(await listArticles(db(), other.user.id)).toHaveLength(1)
  })

  it('archives the reader’s article and moves it back, staying on the tab the form came from', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    expect(where(await form(cookie, { intent: 'archive', id }))).toEqual([303, '/account/articles?status=archived'])
    expect((await listArticles(db(), user.id, { archived: true })).map((a) => a.id)).toEqual([id])
    expect(where(await form(cookie, { intent: 'unarchive', id, view: 'archive' }))).toEqual([
      303,
      '/account/articles?view=archive&status=unarchived',
    ])
    expect((await listArticles(db(), user.id, { archived: false })).map((a) => a.id)).toEqual([id])
    expect(where(await form(cookie, { intent: 'archive', id, view: 'inbox' }))).toEqual([
      303,
      '/account/articles?status=archived',
    ])
  })

  it('marks the reader’s article read, as finished with a read, and unread, with no status', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    const ref = refFor(privateBookSlug(id))
    expect(where(await form(cookie, { intent: 'read', id }))).toEqual([303, '/account/articles?status=read'])
    expect(await getStatus(db(), user.id, ref)).toMatchObject({ stored: { status: 'finished' }, reads: 1 })
    expect(where(await form(cookie, { intent: 'unread', id, view: 'archive' }))).toEqual([
      303,
      '/account/articles?view=archive&status=unread',
    ])
    expect(await getStatus(db(), user.id, ref)).toMatchObject({ stored: { status: 'to_read' }, reads: 0 })
  })

  it('shows an article read to its end as unread once marked so, until it is opened again', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    const ref = refFor(privateBookSlug(id))
    const place = (at: string) => raw`
      insert into reading_places (user_id, user_book_id, chapter, page, at, device)
      values (${user.id}, ${id}, 'a-long-read', 1, ${at}, 'test')
      on conflict (user_id, user_book_id) where user_book_id is not null do update set at = excluded.at`
    const readState = async () => {
      const state = await articlesState(get(cookie))
      return state.state === 'ready' ? state.articles[0]?.read : state.state
    }
    await place('2026-01-01T00:00:00Z')
    await finishBook(db(), user.id, ref)
    expect(await readState()).toBe('read')
    await form(cookie, { intent: 'unread', id })
    expect(await readState()).toBe('unread')
    await place('2999-01-01T00:00:00Z')
    expect(await readState()).toBe('started')
  })

  it('archives and marks no book, and no other reader’s article', async () => {
    const { user, cookie } = await signedIn()
    const book = await startImport(db(), user.id, { ...META, details: NO_DETAILS }, new Date(), DEFAULT_LIMITS)
    if (!book.ok) throw new Error('refused')
    const other = await signedIn()
    const theirs = await saved(other.cookie)
    for (const intent of ['archive', 'unarchive', 'read', 'unread'])
      for (const id of [book.id, theirs])
        expect(where(await form(cookie, { intent, id, view: 'archive' }))).toEqual([
          303,
          '/account/articles?view=archive&error=missing',
        ])
    expect(await getStatus(db(), user.id, refFor(privateBookSlug(book.id)))).toMatchObject({ stored: null })
    expect(await getStatus(db(), other.user.id, refFor(privateBookSlug(theirs)))).toMatchObject({ stored: null })
    expect(await listArticles(db(), other.user.id, { archived: false })).toHaveLength(1)
  })

  it('refuses no session and a bad form, and says when the database is down', async () => {
    const { cookie } = await signedIn()
    const id = await saved(cookie)
    expect(where(await form(null, { intent: 'delete', id }))).toEqual([303, '/login?next=%2Faccount%2Farticles'])
    expect(where(await form(cookie, { intent: 'keep', id }))).toEqual([303, '/account/articles?error=invalid'])
    expect(where(await form(cookie, { intent: 'delete', id: 'nope' }))).toEqual([
      303,
      '/account/articles?error=invalid',
    ])
    expect(where(await form(cookie, { intent: 'delete' }))).toEqual([303, '/account/articles?error=invalid'])
    databaseDownAfterSignIn()
    expect(where(await form(cookie, { intent: 'delete', id }))).toEqual([303, '/account/articles?error=unavailable'])
  })
})

describe('article summaries', () => {
  let stub: CompatibleStub
  const config = getConfig()

  beforeAll(async () => {
    stub = await startCompatibleStub()
  })
  beforeEach(() => {
    config.aiEndpointPrivate = true
  })
  afterEach(async () => {
    await summariesSettled()
    config.aiEndpointPrivate = false
  })
  afterAll(async () => {
    await stub.close()
  })

  const listed = (status: string, view = '') => [303, `/account/articles?${view}${status}`]

  /** A signed-in reader whose Ask model is their own endpoint's, which the stub is. */
  async function withEndpoint(model = 'stub-llama') {
    const reader = await signedIn()
    await saveEndpoint(db(), reader.user.id, { baseUrl: stub.base, model, contextTokens: 32_000 })
    await setAiModel(db(), reader.user.id, 'compatible')
    return reader
  }

  const rowOf = async (id: string) =>
    (
      await raw<{ summary: string | null; summary_state: string | null; suggested_shelves: string[] }[]>`
        select summary, summary_state, suggested_shelves from user_books where id = ${id}`
    )[0]
  const suggest = (id: string, shelves: string[]) =>
    raw`update user_books set suggested_shelves = ${shelves}::text[] where id = ${id}`
  const shelvesOf = async (userId: number) =>
    (await listShelves(db(), userId)).map((shelf) => [shelf.name, shelf.books.map((book) => book.userBookId)])
  const changes = (userId: number) => raw<{ detail: unknown }[]>`
    select detail from audit_events where event = 'article.summary_changed' and user_id = ${userId} order by id`

  it('sends nothing to the reader’s model while the setting is off, as it is until they turn it on', async () => {
    const { cookie } = await withEndpoint()
    const from = stub.seen.length
    const id = await saved(cookie)
    await articlesState(get(cookie))
    await summariesSettled()
    expect(stub.seen).toHaveLength(from)
    expect(await rowOf(id)).toEqual({ summary: null, summary_state: null, suggested_shelves: [] })
  })

  it('summarises each article saved once the setting is on, and records each change of it once', async () => {
    const { user, cookie } = await withEndpoint()
    expect(where(await form(cookie, { intent: 'summary-on' }))).toEqual(listed('status=summary-on'))
    await form(cookie, { intent: 'summary-on' })
    const id = await saved(cookie)
    await summariesSettled()
    expect(await rowOf(id)).toEqual({
      summary: 'Stub summary of “A long read”.',
      summary_state: null,
      suggested_shelves: ['Stub shelf'],
    })
    expect(where(await form(cookie, { intent: 'summary-off', view: 'archive' }))).toEqual(
      listed('status=summary-off', 'view=archive&'),
    )
    const from = stub.seen.length
    await saved(cookie, 'http://news.test/article?later')
    await summariesSettled()
    expect(stub.seen).toHaveLength(from)
    expect((await changes(user.id)).map((row) => row.detail)).toEqual([{ on: true }, { on: false }])
  })

  it('can’t be turned on with neither a key nor an endpoint', async () => {
    const { user, cookie } = await signedIn()
    expect(where(await form(cookie, { intent: 'summary-on' }))).toEqual(listed('error=no_key'))
    expect(await raw`select summarise_articles as on from users where id = ${user.id}`).toEqual([{ on: false }])
    expect(await changes(user.id)).toEqual([])
  })

  it('stops waiting for the summaries not yet begun when it is turned off, and leaves one being written', async () => {
    const { cookie } = await withEndpoint()
    await form(cookie, { intent: 'summary-on' })
    const [waiting, lost, writing] = [
      await saved(cookie, 'http://news.test/article?1'),
      await saved(cookie, 'http://news.test/article?2'),
      await saved(cookie, 'http://news.test/article?3'),
    ]
    await summariesSettled()
    await raw`update user_books set summary = null, summary_state = 'pending'`
    await raw`update user_books set summary_leased_until = now() - interval '1 second' where id = ${lost}`
    await raw`update user_books set summary_leased_until = now() + interval '1 minute' where id = ${writing}`
    await form(cookie, { intent: 'summary-off' })
    expect((await rowOf(waiting))?.summary_state).toBeNull()
    expect((await rowOf(lost))?.summary_state).toBeNull()
    expect((await rowOf(writing))?.summary_state).toBe('pending')
  })

  it('sends nothing for a summary whose run died once the setting is off, and offers to ask for it again', async () => {
    const { cookie } = await withEndpoint()
    await form(cookie, { intent: 'summary-on' })
    const id = await saved(cookie)
    await summariesSettled()
    await raw`
      update user_books set summary = null, summary_state = 'pending',
        summary_leased_until = now() + interval '1 minute' where id = ${id}`
    await form(cookie, { intent: 'summary-off' })
    await raw`update user_books set summary_leased_until = now() - interval '1 second' where id = ${id}`
    const from = stub.seen.length
    await articlesState(get(cookie))
    await summariesSettled()
    expect(stub.seen).toHaveLength(from)
    expect(await rowOf(id)).toMatchObject({ summary: null, summary_state: 'failed' })
  })

  it('takes up a summary asked for by hand that a restart lost before it began, with the setting off too', async () => {
    const { cookie } = await withEndpoint()
    const id = await saved(cookie)
    await summariesSettled()
    await raw`update user_books set summary_state = 'pending' where id = ${id}`
    await articlesState(get(cookie))
    await summariesSettled()
    expect(await rowOf(id)).toMatchObject({ summary: 'Stub summary of “A long read”.', summary_state: null })
  })

  it('takes up the summaries a restart lost when the page is opened, and no one else’s', async () => {
    const { user, cookie } = await withEndpoint()
    const other = await withEndpoint()
    const mine = await saved(cookie)
    const held = await saved(cookie, 'http://news.test/article?held')
    const theirs = await saved(other.cookie)
    /** Each save schedules a run after its answer. Let those end first, or one may take a row set waiting below. */
    await summariesSettled()
    await raw`update user_books set summary_state = 'pending'`
    await raw`update users set summarise_articles = true where id = ${user.id}`
    await raw`update user_books set summary_leased_until = now() - interval '1 second' where id = ${mine}`
    await raw`update user_books set summary_leased_until = now() + interval '1 minute' where id = ${held}`
    await articlesState(get(cookie))
    await summariesSettled()
    expect(await rowOf(mine)).toMatchObject({ summary: 'Stub summary of “A long read”.', summary_state: null })
    expect(await rowOf(held)).toMatchObject({ summary: null, summary_state: 'pending' })
    expect(await rowOf(theirs)).toMatchObject({ summary: null, summary_state: 'pending' })
  })

  it('summarises one article by hand, also with the setting off and after a failure', async () => {
    const { cookie } = await withEndpoint()
    const id = await saved(cookie)
    for (const state of [null, 'failed', 'no_key', 'limited']) {
      await raw`update user_books set summary = null, summary_state = ${state} where id = ${id}`
      expect(where(await form(cookie, { intent: 'summarise', id }))).toEqual(listed('status=summarising'))
      await summariesSettled()
      expect(await rowOf(id)).toMatchObject({ summary: 'Stub summary of “A long read”.', summary_state: null })
    }
  })

  it('calls once for a button pressed twice: while the summary is being written, and once it is there', async () => {
    const { cookie } = await withEndpoint()
    const id = await saved(cookie)
    const from = stub.seen.length
    await Promise.all([form(cookie, { intent: 'summarise', id }), form(cookie, { intent: 'summarise', id })])
    await summariesSettled()
    expect(where(await form(cookie, { intent: 'summarise', id }))).toEqual(listed('status=summarised'))
    await summariesSettled()
    expect(stub.seen).toHaveLength(from + 1)
  })

  it('says so when there is no key or endpoint to summarise one with', async () => {
    const { cookie } = await signedIn()
    const id = await saved(cookie)
    expect(where(await form(cookie, { intent: 'summarise', id }))).toEqual(listed('error=no_key'))
    expect(await rowOf(id)).toMatchObject({ summary_state: null })
  })

  it('says failed when the reader’s model can’t be reached', async () => {
    const { cookie } = await withEndpoint(STUB_ENDPOINT_BEHAVIOURS.down)
    const id = await saved(cookie)
    await form(cookie, { intent: 'summarise', id })
    await summariesSettled()
    expect(await rowOf(id)).toMatchObject({ summary: null, summary_state: 'failed' })
  })

  it('puts the article on a shelf the reader has, or on a new one, only when pressed, and takes each off the list', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    await createShelf(db(), user.id, { name: 'History', key: 'history' }, null)
    await suggest(id, ['history', 'Trade'])
    expect(await shelvesOf(user.id)).toEqual([['History', []]])
    expect(where(await form(cookie, { intent: 'shelve', id, shelf: 'history' }))).toEqual(listed('status=shelved'))
    expect(await shelvesOf(user.id)).toEqual([['History', [id]]])
    expect((await rowOf(id))?.suggested_shelves).toEqual(['Trade'])
    await form(cookie, { intent: 'shelve', id, shelf: 'Trade' })
    expect((await shelvesOf(user.id)).sort()).toEqual([
      ['History', [id]],
      ['Trade', [id]],
    ])
    expect((await rowOf(id))?.suggested_shelves).toEqual([])
  })

  it('refuses a shelf that isn’t suggested for the article', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    await suggest(id, ['Trade'])
    const refused = listed('error=not-suggested')
    expect(where(await form(cookie, { intent: 'shelve', id, shelf: 'Secrets' }))).toEqual(refused)
    expect(where(await form(cookie, { intent: 'shelve', id }))).toEqual(refused)
    expect(await shelvesOf(user.id)).toEqual([])
  })

  it('only drops the suggestion when the shelf is a smart one by now', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    await suggest(id, ['Trade', 'History'])
    await createShelf(db(), user.id, { name: 'trade', key: 'trade' }, null, {})
    expect(where(await form(cookie, { intent: 'shelve', id, shelf: 'Trade' }))).toEqual(listed('error=smart-shelf'))
    expect(await shelvesOf(user.id)).toEqual([['trade', []]])
    expect((await rowOf(id))?.suggested_shelves).toEqual(['History'])
  })

  it('keeps the suggestion when the reader has no room for another shelf, or another book on one', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    await suggest(id, ['Trade', 'shelf 1'])
    await raw`
      insert into shelves (user_id, name, name_key)
      select ${user.id}, 'Shelf ' || n, 'shelf ' || n from generate_series(1, ${MAX_SHELVES_PER_USER}) n`
    expect(where(await form(cookie, { intent: 'shelve', id, shelf: 'Trade' }))).toEqual(listed('error=limit-shelves'))
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug)
      select (select id from shelves where name_key = 'shelf 2'), ${user.id}, 'book-' || n
      from generate_series(1, ${MAX_SHELF_BOOKS_PER_USER}) n`
    expect(where(await form(cookie, { intent: 'shelve', id, shelf: 'shelf 1' }))).toEqual(listed('error=limit-books'))
    expect((await rowOf(id))?.suggested_shelves).toEqual(['Trade', 'shelf 1'])
  })

  it('clears an article’s suggestions, and keeps its summary', async () => {
    const { cookie } = await signedIn()
    const id = await saved(cookie)
    await suggest(id, ['Trade'])
    await raw`update user_books set summary = 'Kept.' where id = ${id}`
    expect(where(await form(cookie, { intent: 'dismiss-shelves', id }))).toEqual(listed('status=shelves-dismissed'))
    expect(await rowOf(id)).toEqual({ summary: 'Kept.', summary_state: null, suggested_shelves: [] })
  })

  it('changes no book, and no other reader’s article', async () => {
    const { user, cookie } = await withEndpoint()
    const book = await startImport(db(), user.id, { ...META, details: NO_DETAILS }, new Date(), DEFAULT_LIMITS)
    if (!book.ok) throw new Error('refused')
    const other = await signedIn()
    const theirs = await saved(other.cookie)
    await suggest(theirs, ['Trade'])
    const from = stub.seen.length
    for (const intent of ['summarise', 'shelve', 'dismiss-shelves'])
      for (const id of [book.id, theirs])
        expect(where(await form(cookie, { intent, id, shelf: 'Trade' })), intent).toEqual(listed('error=missing'))
    await summariesSettled()
    expect(stub.seen).toHaveLength(from)
    expect(await rowOf(theirs)).toEqual({ summary: null, summary_state: null, suggested_shelves: ['Trade'] })
    expect(await shelvesOf(user.id)).toEqual([])
  })

  const filingChanges = (userId: number) => raw<{ detail: unknown }[]>`
    select detail from audit_events where event = 'article.filing_changed' and user_id = ${userId} order by id`

  it('files each article saved once filing is on, with no more asked of the model, and records each change once', async () => {
    const { user, cookie } = await withEndpoint()
    await createShelf(db(), user.id, { name: 'History', key: 'history' }, null)
    await form(cookie, { intent: 'summary-on' })
    expect(where(await form(cookie, { intent: 'file-on' }))).toEqual(listed('status=file-on'))
    await form(cookie, { intent: 'file-on' })
    const from = stub.seen.length
    const id = await saved(cookie)
    await summariesSettled()
    expect(stub.seen).toHaveLength(from + 1)
    expect(await shelvesOf(user.id)).toEqual([['History', [id]]])
    expect(await rowOf(id)).toMatchObject({ summary_state: null, suggested_shelves: ['Stub shelf'] })
    expect(where(await form(cookie, { intent: 'file-off', view: 'archive' }))).toEqual(
      listed('status=file-off', 'view=archive&'),
    )
    await form(cookie, { intent: 'file-off' })
    expect((await filingChanges(user.id)).map((row) => row.detail)).toEqual([{ on: true }, { on: false }])
  })

  it('records that filing went off with summaries, and nothing when it was off already', async () => {
    const { user, cookie } = await withEndpoint()
    for (const intent of ['summary-on', 'file-on', 'summary-off', 'summary-on', 'summary-off'])
      await form(cookie, { intent })
    expect((await filingChanges(user.id)).map((row) => row.detail)).toEqual([{ on: true }, { on: false }])
    expect(await changes(user.id)).toHaveLength(4)
  })

  it('can’t turn filing on while summaries are off', async () => {
    const { user, cookie } = await withEndpoint()
    expect(where(await form(cookie, { intent: 'file-on' }))).toEqual(listed('error=summaries-off'))
    expect(await raw`select file_articles as on from users where id = ${user.id}`).toEqual([{ on: false }])
    expect(await filingChanges(user.id)).toEqual([])
  })

  it('takes an article off a shelf the model put it on, and off none the reader chose', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    const shelf = await createShelf(db(), user.id, { name: 'History', key: 'history' }, refFor(privateBookSlug(id)))
    if (typeof shelf === 'string') throw new Error(shelf)
    const refused = listed('error=not-filed')
    expect(where(await form(cookie, { intent: 'unshelve', id, shelf: shelf.id }))).toEqual(refused)
    expect(where(await form(cookie, { intent: 'unshelve', id, shelf: 'History' }))).toEqual(refused)
    expect(where(await form(cookie, { intent: 'unshelve', id }))).toEqual(refused)
    expect(await shelvesOf(user.id)).toEqual([['History', [id]]])
    await raw`update shelf_books set filed_by_model = true`
    expect(where(await form(cookie, { intent: 'unshelve', id, shelf: shelf.id }))).toEqual(listed('status=unshelved'))
    expect(await shelvesOf(user.id)).toEqual([['History', []]])
  })

  it('tells the page the setting and the model that would answer', async () => {
    const summaryOf = async (cookie: string) => {
      const state = await articlesState(get(cookie))
      return state.state === 'ready' ? state.summary : state.state
    }
    const { cookie } = await withEndpoint()
    const answers = { provider: 'compatible', model: 'stub-llama' }
    expect(await summaryOf(cookie)).toEqual({ on: false, answers, filing: false })
    await form(cookie, { intent: 'summary-on' })
    expect(await summaryOf(cookie)).toEqual({ on: true, answers, filing: false })
    await form(cookie, { intent: 'file-on' })
    expect(await summaryOf(cookie)).toEqual({ on: true, answers, filing: true })
    const without = await signedIn()
    expect(await summaryOf(without.cookie)).toEqual({ on: false, answers: null, filing: false })
    await raw`update users set file_articles = true where id = ${without.user.id}`
    expect(await summaryOf(without.cookie)).toMatchObject({ on: false, filing: false })
  })

  it('gives each article the shelves the model put it on, apart from those the reader chose', async () => {
    const { user, cookie } = await signedIn()
    const [first, second] = [await saved(cookie), await saved(cookie, 'http://news.test/article?second')]
    const [history, trade] = [
      await createShelf(db(), user.id, { name: 'History', key: 'history' }, refFor(privateBookSlug(first))),
      await createShelf(db(), user.id, { name: 'Trade', key: 'trade' }, refFor(privateBookSlug(first))),
    ]
    if (typeof history === 'string' || typeof trade === 'string') throw new Error('no shelf')
    await raw`update shelf_books set filed_by_model = true where shelf_id = ${trade.id}`
    const state = await articlesState(get(cookie))
    const listedShelves = state.state === 'ready' ? state.articles.map((one) => [one.id, one.filedShelves]) : []
    expect(Object.fromEntries(listedShelves)).toEqual({ [first]: [{ id: trade.id, name: 'Trade' }], [second]: [] })
  })

  it('gives each article its summary, where it stands, and the suggested shelves it isn’t on yet', async () => {
    const { user, cookie } = await signedIn()
    const id = await saved(cookie)
    await createShelf(db(), user.id, { name: 'Filed', key: 'filed' }, refFor(privateBookSlug(id)))
    await createShelf(db(), user.id, { name: 'Trade', key: 'trade' }, null)
    await createShelf(db(), user.id, { name: 'Clever', key: 'clever' }, null, {})
    await suggest(id, ['Filed', 'Clever', 'trade', 'Tea'])
    await raw`update user_books set summary = 'A summary.' where id = ${id}`
    const state = await articlesState(get(cookie))
    expect(state).toMatchObject({
      articles: [
        {
          language: 'en',
          summary: 'A summary.',
          summaryState: null,
          suggestedShelves: [
            { name: 'trade', isNew: false },
            { name: 'Tea', isNew: true },
          ],
        },
      ],
    })
  })
})

describe('fetchOptions', () => {
  it('asks public DNS for a site’s name, and the system only where a test host may be named', () => {
    const { articleTestHosts } = getConfig()
    expect(fetchOptions().resolve).toBe(publicResolve)
    articleTestHosts.push('site.localhost:3100')
    expect(fetchOptions().resolve).toBe(systemResolve)
    articleTestHosts.pop()
  })
})
