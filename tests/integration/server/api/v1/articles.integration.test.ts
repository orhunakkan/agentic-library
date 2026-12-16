import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../../support/server/db-test'

/** Writing a summary and sending webhooks are their schedules' own tests'; here, only that a save asks for them. */
vi.mock('~/server/articles/summary', () => ({ scheduleSummary: vi.fn() }))
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))
/** Watched, so a test can lose the answer to the step that finishes a save. */
vi.mock('~/server/user-books', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/user-books')>()
  return { ...actual, finishImport: vi.fn(actual.finishImport) }
})
/** Watched, so a test can make storing a picture fail halfway through a save. */
vi.mock('~/server/book-images/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/book-images/store')>()
  return { ...actual, storeImage: vi.fn(actual.storeImage) }
})

import { handleArticleChange, handleArticleDelete, handleArticleSave } from '~/server/api/v1/articles'
import type { ResolvedAddress } from '~/server/articles/address-guard'
import { enter, IN_FLIGHT_MAX, resetPacing } from '~/server/articles/pacing'
import { scheduleSummary } from '~/server/articles/summary'
import type { WebFetchOptions } from '~/server/articles/web-fetch'
import { storeImage } from '~/server/book-images/store'
import { closeDb, getDb } from '~/server/db'
import { searchLibrary } from '~/server/library-search/search'
import { ARTICLE_FETCH_LIMIT, ARTICLE_PICTURE_LIMIT, ARTICLE_SAVE_LIMIT } from '~/server/rate-limit'
import { finishImport } from '~/server/user-books'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import { type ApiBook, apiArticleChangeBodySchema, apiArticleSaveBodySchema } from '~/shared/api/v1'
import { MAX_PAGE_BYTES } from '~/shared/articles/contract'
import { privateBookSlug, refFor } from '~/shared/content/book-slug'
import { parseHtml } from '~/shared/import/html'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { XSS_CORPUS } from '../../../../fixtures/xss-corpus'
import { apiReader, origin, send } from '../../../../support/server/api'
import { readyEbook } from '../../../../support/server/audiobooks'
import { parsed } from '../../../../support/server/openapi'
import { fillPace } from '../../../../support/server/pace'
import { queuedEvents, webhookFor } from '../../../../support/server/webhooks'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
const routes = new Map<string, Handler>()
const asked: { path: string; accept: string }[] = []
let server: Server
let port = 0

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000020000000200802000000fc18eda30000001d49444154789cedc1010d000000c2a0f74f6d0e37a00000000000000000be0d210000014e5b0e5f0000000049454e44ae426082',
  'hex',
)
/** The first bytes of a WebP, as a site sends one whatever it is asked for. */
const WEBP = Buffer.from('524946463000000057454250565038580a000000100000001f00001f0000', 'hex')

const PROSE = `<p>${'Words of the quiet article. '.repeat(40)}</p>`
const page = (body: string, title = 'A long read') =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`

const html =
  (body: string): Handler =>
  (_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end(body)

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    asked.push({ path, accept: req.headers.accept ?? '' })
    const handler =
      routes.get(path) ?? ((_req: IncomingMessage, missing: ServerResponse) => missing.writeHead(404).end())
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await closeDb()
})

beforeEach(() => {
  resetPacing()
  routes.clear()
  asked.length = 0
  vi.mocked(scheduleSummary).mockClear()
  vi.mocked(nudgeWebhooks).mockClear()
  routes.set('/article', html(page(PROSE)))
  routes.set('/p.png', (_req, res) => res.writeHead(200, { 'content-type': 'image/png' }).end(PNG))
  routes.set('/p.webp', (_req, res) => res.writeHead(200, { 'content-type': 'image/webp' }).end(WEBP))
})

/** Every host is the local server, but for one that answers from inside a private network. */
const WEB: WebFetchOptions = {
  resolve: async (host): Promise<ResolvedAddress[]> => [
    { address: host === 'intranet.example' ? '10.0.0.5' : '93.184.216.34', family: 4 },
  ],
  connect: () => ({ address: '127.0.0.1', family: 4, port }),
}

const ARTICLES = '/api/v1/articles'
const ARTICLE = '/api/v1/articles/{book}'
const SITE = 'http://news.example'

/** Each endpoint called as a script calls it, its answer checked against the document: the status and the body. */
const calls = (bearer: string) => ({
  save: async (body: unknown) => {
    const response = await handleArticleSave(send('POST', ARTICLES, { bearer, body }), WEB)
    return [response.status, await parsed(ARTICLES, 'post', response)] as const
  },
  change: async (book: string, body: unknown) => {
    const response = await handleArticleChange(send('PATCH', `${ARTICLES}/${book}`, { bearer, body }), book)
    return [response.status, await parsed(ARTICLE, 'patch', response)] as const
  },
  remove: async (book: string) => {
    const response = await handleArticleDelete(send('DELETE', `${ARTICLES}/${book}`, { bearer }), book)
    return [response.status, await parsed(ARTICLE, 'delete', response)] as const
  },
})

async function writer() {
  const { user, token } = await apiReader('write')
  return { user, token, api: calls(token) }
}

interface Saved {
  article: ApiBook
  picturesLeftOut: number
}

async function saved(api: ReturnType<typeof calls>, body: unknown): Promise<Saved> {
  const [status, answer] = await api.save(body)
  expect(status, JSON.stringify(answer)).toBe(201)
  return answer as Saved
}

const idOf = (book: string) => refFor(book).userBookId ?? ''

const pagesOf = async (book: string): Promise<string> =>
  (
    await raw<{ pages: string[] }[]>`
    select pages from user_book_chapters where book_id = ${idOf(book)} order by position`
  )
    .flatMap((chapter) => chapter.pages)
    .join('\n')

const bookCount = async (userId: number) =>
  Number((await raw<{ n: string }[]>`select count(*) as n from user_books where user_id = ${userId}`)[0]?.n)

describe('POST /api/v1/articles', () => {
  it('saves a page from its address, readable and searchable, with no browser open', async () => {
    const { api, user } = await writer()
    const { article, picturesLeftOut } = await saved(api, { url: `${SITE}/article?utm_source=x#top` })
    expect(picturesLeftOut).toBe(0)
    expect(article).toEqual({
      book: expect.stringMatching(/^u-/),
      source: 'mine',
      kind: 'article',
      title: 'A long read',
      author: 'news.example',
      language: 'en',
      addedAt: expect.any(String),
      url: `${origin}/account/books/${idOf(article.book)}`,
      articleUrl: `${SITE}/article`,
      archivedAt: null,
      place: null,
      finishedAt: null,
      highlights: 0,
      cards: 0,
    })
    expect(await pagesOf(article.book)).toContain('Words of the quiet article.')
    const found = await searchLibrary(getDb(), user.id, 'quiet article')
    expect(found).toEqual([expect.objectContaining({ kind: 'article', bookId: idOf(article.book) })])
  })

  it('saves the HTML it is sent without fetching the page, under the title given', async () => {
    const { api } = await writer()
    const sent = { url: `${SITE}/members/only`, html: PROSE, title: '  My own title ' }
    const { article } = await saved(api, sent)
    expect(article).toMatchObject({ title: 'My own title', articleUrl: `${SITE}/members/only` })
    expect(asked).toEqual([])
  })

  it('keeps the rest of HTML with half a character in it', async () => {
    const { api } = await writer()
    const { article } = await saved(api, { url: `${SITE}/broken`, html: page(`${PROSE}<p>Half \ud800 here.</p>`) })
    expect(await pagesOf(article.book)).toContain('Half \ufffd here.')
  })

  it('records who saved it, queues its webhook, and leaves it waiting for its summary when that is on', async () => {
    const { api, user } = await writer()
    await webhookFor(user.id)
    await raw`update users set summarise_articles = true where id = ${user.id}`
    const { article } = await saved(api, { url: `${SITE}/article` })
    const id = idOf(article.book)
    expect(await queuedEvents(user.id)).toEqual([{ event: 'article.saved', subject: id }])
    expect(nudgeWebhooks).toHaveBeenCalledOnce()
    expect(scheduleSummary).toHaveBeenCalledExactlyOnceWith(user.id, id)
    const [row] = await raw`select summary_state from user_books where id = ${id}`
    expect(row?.summary_state).toBe('pending')
    const events = await raw`select detail from audit_events where user_id = ${user.id} and event = 'article.saved'`
    expect(events.map((event) => event.detail)).toEqual([{ id, pictures: 0, via: 'api' }])
  })

  it('keeps a PNG as it is, and leaves out a picture it can’t keep undrawn, saying how many', async () => {
    const { api } = await writer()
    const figure = (src: string, caption: string) =>
      `<figure><img src="${src}"><figcaption>${caption}</figcaption></figure>`
    routes.set(
      '/article',
      html(
        page(
          `${PROSE}${figure('/p.png', 'Kept')}${PROSE}${figure('/p.webp', 'Left out')}${figure('/gone.png', 'Gone')}`,
        ),
      ),
    )
    const { article, picturesLeftOut } = await saved(api, { url: `${SITE}/article` })
    expect(picturesLeftOut).toBe(2)
    const images = await raw<{ media_type: string; bytes: Buffer }[]>`
      select media_type, bytes from user_book_images where book_id = ${idOf(article.book)}`
    expect(images.map((image) => [image.media_type, image.bytes.equals(PNG)])).toEqual([['image/png', true]])
    const pages = await pagesOf(article.book)
    expect(pages).toContain(`src="/account/books/${idOf(article.book)}/images/1"`)
    for (const caption of ['Kept', 'Left out', 'Gone']) expect(pages).toContain(caption)
    expect(asked.filter(({ path }) => path.startsWith('/p.')).map(({ accept }) => accept)).toEqual([
      'image/jpeg,image/png',
      'image/jpeg,image/png',
    ])
  })

  it('leaves pictures out past the reader’s limit, with no place free, and with no room in the account', async () => {
    routes.set('/article', html(page(`${PROSE}<img src="/p.png">`)))
    const paced = await writer()
    await fillPace('article-picture', String(paced.user.id), ARTICLE_PICTURE_LIMIT.max)
    expect((await saved(paced.api, { url: `${SITE}/article` })).picturesLeftOut).toBe(1)
    const crowded = await writer()
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(300))
    const places = Array.from({ length: IN_FLIGHT_MAX.picture }, () => enter('picture'))
    expect((await saved(crowded.api, { url: `${SITE}/article` })).picturesLeftOut).toBe(1)
    for (const release of places) release?.()
    expect(asked.filter(({ path }) => path === '/p.png')).toEqual([])
  })

  it('waits for a place to fetch a picture, and to read a page, while there is time', async () => {
    const { api } = await writer()
    routes.set('/article', html(page(`${PROSE}<img src="/p.png">`)))
    const places = [
      ...Array.from({ length: IN_FLIGHT_MAX.picture }, () => enter('picture')),
      ...Array.from({ length: IN_FLIGHT_MAX.read }, () => enter('read')),
    ]
    setTimeout(() => {
      for (const release of places) release?.()
    }, 400)
    expect((await saved(api, { url: `${SITE}/article` })).picturesLeftOut).toBe(0)
  })

  it('leaves nothing of a hostile page’s markup in what it stores', async () => {
    const { api } = await writer()
    const body = XSS_CORPUS.map(([, markup]) => `${PROSE}<div>${markup}</div>`).join('')
    const { article } = await saved(api, { url: `${SITE}/hostile`, html: page(`${body}${PROSE}`) })
    const pages = await pagesOf(article.book)
    expect(pages).toContain('Words of the quiet article.')
    const elements = parseHtml(pages).querySelectorAll('*')
    expect(elements.length).toBeGreaterThan(XSS_CORPUS.length / 2)
    for (const element of elements) {
      expect(element.tagName).not.toMatch(/^(script|style|iframe|object|embed|form|input|button|base|meta|link|svg)$/i)
      for (const [name, value] of Object.entries(element.attributes)) {
        expect(name).not.toMatch(/^(on|style|srcset|srcdoc|formaction)/i)
        expect(value).not.toMatch(/^\s*(javascript|vbscript|data):/i)
      }
    }
  })

  it('answers an article already saved as it is, whichever address it was sent under', async () => {
    const { api, user } = await writer()
    const { article } = await saved(api, { url: `${SITE}/article` })
    routes.set('/old', (_req, res) => res.writeHead(301, { location: '/article' }).end())
    for (const url of [`${SITE}/article`, `${SITE}/article?utm_medium=y`, `${SITE}/old`])
      expect(await api.save({ url, title: 'Another title' }), url).toEqual([200, { article, picturesLeftOut: 0 }])
    expect(asked.map(({ path }) => path)).toEqual(['/article', '/old', '/article'])
    expect(await bookCount(user.id)).toBe(1)
  })

  it('makes one article of the same address sent twice at once', async () => {
    const { api, user } = await writer()
    const answers = await Promise.all([
      api.save({ url: `${SITE}/article` }),
      api.save({ url: `${SITE}/article`, html: page(PROSE) }),
    ])
    expect(answers.map(([status]) => status).sort()).toEqual([200, 201])
    expect(new Set(answers.map(([, answer]) => (answer as Saved).article.book)).size).toBe(1)
    expect(await bookCount(user.id)).toBe(1)
  })

  it('refuses an address that isn’t a public page’s, and names the problem', async () => {
    const { api } = await writer()
    for (const [url, reason] of [
      ['', 'empty'],
      ['ftp://example.com/a', 'scheme'],
      ['http://127.0.0.1/admin', 'private_host'],
      ['http://localhost/admin', 'private_host'],
      ['https://user:pass@example.com/', 'credentials'],
      ['https://example.com:8443/', 'port'],
      [`${SITE}/${'x'.repeat(2_000)}`, 'too_long'],
    ])
      expect(await api.save({ url }), url).toEqual([400, { error: 'invalid', reason }])
  })

  it('never connects to a private address, for the page, for a redirect or for a picture', async () => {
    const { api, user } = await writer()
    const blocked = [422, { error: 'unfetchable', reason: 'blocked' }]
    expect(await api.save({ url: 'http://intranet.example/article' })).toEqual(blocked)
    routes.set('/hop', (_req, res) => res.writeHead(302, { location: 'http://intranet.example/article' }).end())
    expect(await api.save({ url: `${SITE}/hop` })).toEqual(blocked)
    expect(asked.map(({ path }) => path)).toEqual(['/hop'])
    expect(await bookCount(user.id)).toBe(0)
    const pictured = page(`${PROSE}<img src="http://intranet.example/p.png"><img src="http://169.254.169.254/p.png">`)
    const { picturesLeftOut } = await saved(api, { url: `${SITE}/pictured`, html: pictured })
    expect(picturesLeftOut).toBe(2)
    expect(asked.map(({ path }) => path)).toEqual(['/hop'])
  })

  it('refuses a page that can’t be fetched, has no article, or is longer than an article may be', async () => {
    const { api, user } = await writer()
    expect(await api.save({ url: `${SITE}/nowhere` })).toEqual([
      422,
      { error: 'unfetchable', reason: 'page_not_found' },
    ])
    routes.set('/file', (_req, res) => res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF'))
    expect(await api.save({ url: `${SITE}/file` })).toEqual([422, { error: 'unfetchable', reason: 'not_html' }])
    expect(await api.save({ url: `${SITE}/short`, html: '<p>Short.</p>' })).toEqual([422, { error: 'no_article' }])
    const long = page(PROSE.repeat(Math.ceil((1.2 * DEFAULT_LIMITS.articleTextBytes) / PROSE.length)))
    expect(await api.save({ url: `${SITE}/long`, html: long })).toEqual([
      413,
      { error: 'article_too_large', max: DEFAULT_LIMITS.articleTextBytes },
    ])
    expect(await bookCount(user.id)).toBe(0)
  })

  it('leaves nothing behind when the save fails halfway', async () => {
    const { api, user } = await writer()
    const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
    routes.set('/article', html(page(`${PROSE}<img src="/p.png">`)))
    vi.mocked(storeImage).mockRejectedValueOnce(new Error('the disk is full'))
    expect(await api.save({ url: `${SITE}/article` })).toEqual([500, { error: 'failed' }])
    expect(silent).toHaveBeenCalled()
    expect(await bookCount(user.id)).toBe(0)
    expect(nudgeWebhooks).not.toHaveBeenCalled()
  })

  it('keeps an article that was finished but whose answer was lost, for the save sent again', async () => {
    const { api, user } = await writer()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const finish = vi.mocked(finishImport).getMockImplementation()
    vi.mocked(finishImport).mockImplementationOnce(async (...args) => {
      await finish?.(...args)
      throw new Error('the connection was lost')
    })
    expect(await api.save({ url: `${SITE}/article` })).toEqual([500, { error: 'failed' }])
    const [status, answer] = await api.save({ url: `${SITE}/article` })
    expect([status, (answer as Saved).article.title]).toEqual([200, 'A long read'])
    expect(await bookCount(user.id)).toBe(1)
  })

  it('refuses an account with its most articles, and one whose pictures filled up meanwhile', async () => {
    const { api, user } = await writer()
    await raw`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, article_url)
      select ${user.id}, 'Saved', 'Ada', 'en', 'ready', 1, now(), 'https://example.com/' || n
      from generate_series(1, ${DEFAULT_LIMITS.articles}) n`
    expect(await api.save({ url: `${SITE}/article` })).toEqual([
      409,
      { error: 'quota', scope: 'articles', max: DEFAULT_LIMITS.articles },
    ])
    const other = await writer()
    routes.set('/article', html(page(`${PROSE}<img src="/p.png">`)))
    vi.mocked(storeImage).mockResolvedValueOnce({ quota: 'user', max: DEFAULT_LIMITS.userPictureBytes })
    expect(await other.api.save({ url: `${SITE}/article` })).toEqual([
      409,
      { error: 'quota', scope: 'pictures', max: DEFAULT_LIMITS.userPictureBytes },
    ])
    expect(await bookCount(other.user.id)).toBe(0)
  })

  it('is limited by the pages read an hour, and by the articles saved', async () => {
    const reading = await writer()
    await fillPace('article-page', String(reading.user.id), ARTICLE_FETCH_LIMIT.max)
    const saving = await writer()
    await raw`
      insert into audit_events (user_id, event, detail)
      select ${saving.user.id}, 'article.saved', '{}'::jsonb from generate_series(1, ${ARTICLE_SAVE_LIMIT.max})`
    for (const { token } of [reading, saving]) {
      const body = { url: `${SITE}/article`, html: page(PROSE) }
      const limited = await handleArticleSave(send('POST', ARTICLES, { bearer: token, body }), WEB)
      expect(limited.status).toBe(429)
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
      expect(await parsed(ARTICLES, 'post', limited)).toEqual({ error: 'limited', retryAt: expect.any(String) })
    }
  })

  it('answers busy when the server has no place to fetch or to read another page, counting only a page fetched', async () => {
    const { api, user } = await writer()
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(300))
    const counted = async () =>
      (
        await raw`select count(*)::int as n from pace_events where key = ${String(user.id)} and pacer = 'article-page'`
      )[0]?.n
    const busy = [503, { error: 'busy' }]
    const fetching = Array.from({ length: IN_FLIGHT_MAX.page }, () => enter('page'))
    expect(await api.save({ url: `${SITE}/article` })).toEqual(busy)
    for (const release of fetching) release?.()
    expect(await counted()).toBe(0)
    const reading = Array.from({ length: IN_FLIGHT_MAX.read }, () => enter('read'))
    expect(await api.save({ url: `${SITE}/article`, html: page(PROSE) })).toEqual(busy)
    expect(await counted()).toBe(0)
    expect(await api.save({ url: `${SITE}/article` })).toEqual(busy)
    expect(await counted()).toBe(1)
    for (const release of reading) release?.()
    await saved(api, { url: `${SITE}/article` })
  })

  it('refuses a body that isn’t the documented one, and HTML over 5 MB', async () => {
    const { api } = await writer()
    const url = `${SITE}/article`
    for (const body of [
      null,
      {},
      { url: 5 },
      { url, html: 5 },
      { url, title: '  ' },
      { url, title: 'x'.repeat(301) },
      { url, title: '\ud800' },
      { url, via: 'mcp' },
    ])
      expect(await api.save(body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    const tooLarge = [413, { error: 'invalid' }]
    expect(await api.save({ url, html: 'é'.repeat(MAX_PAGE_BYTES / 2 + 1) })).toEqual(tooLarge)
    expect(await api.save({ url, html: 'x'.repeat(6 * 1024 * 1024) })).toEqual(tooLarge)
    expect(apiArticleSaveBodySchema.safeParse({ url, html: 'x', title: 'y' }).success).toBe(true)
    expect(apiArticleSaveBodySchema.safeParse({ url, via: 'mcp' }).success).toBe(false)
  })
})

describe('/api/v1/articles/{book}', () => {
  async function withArticle() {
    const made = await writer()
    const id = await readyEbook(raw, made.user.id, { title: 'Saved', articleUrl: `${SITE}/saved` })
    return { ...made, id, book: privateBookSlug(id) }
  }

  it('archives an article and moves it back, and marks it read and unread', async () => {
    const { api, book, user } = await withArticle()
    const [status, archived] = await api.change(book, { archived: true })
    expect(status).toBe(200)
    expect(archived).toMatchObject({ book, archivedAt: expect.any(String), finishedAt: null })
    const [, both] = await api.change(book, { archived: false, read: true })
    expect(both).toMatchObject({ archivedAt: null, finishedAt: expect.any(String) })
    await api.change(book, { read: false })
    const [row] = await raw`select status from book_status where user_id = ${user.id}`
    expect(row?.status).toBe('to_read')
    for (const body of [{}, { archived: 'yes' }, { read: null }, { archived: true, title: 'x' }])
      expect(await api.change(book, body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    expect(apiArticleChangeBodySchema.safeParse({ read: true }).success).toBe(true)
  })

  it('deletes an article, recording it as the app does', async () => {
    const { api, book, id, user } = await withArticle()
    expect(await api.remove(book)).toEqual([200, { deleted: true }])
    expect(await bookCount(user.id)).toBe(0)
    expect(await api.remove(book)).toEqual([404, { error: 'not_found' }])
    const events = await raw`select detail from audit_events where user_id = ${user.id} and event = 'book.deleted'`
    expect(events.map((event) => event.detail)).toEqual([{ bookId: id, via: 'api' }])
  })

  it('answers a book that isn’t an article, another reader’s article and a slug that isn’t one as 404', async () => {
    const { api, user } = await withArticle()
    const other = await withArticle()
    const book = privateBookSlug(await readyEbook(raw, user.id, { title: 'A book' }))
    const missing = [404, { error: 'not_found' }]
    for (const slug of [book, other.book, 'pride-and-prejudice', 'Bad Slug']) {
      expect(await api.change(slug, { archived: true }), slug).toEqual(missing)
      expect(await api.change(slug, { read: true }), slug).toEqual(missing)
      expect(await api.remove(slug), slug).toEqual(missing)
    }
    expect(await bookCount(user.id)).toBe(2)
    expect(await bookCount(other.user.id)).toBe(1)
  })

  it('refuses a read token each write', async () => {
    const { token } = await apiReader('read')
    const api = calls(token)
    const refused = [403, { error: 'insufficient_scope' }]
    expect(await api.save({ url: `${SITE}/article` })).toEqual(refused)
    expect(await api.change('pride-and-prejudice', { read: true })).toEqual(refused)
    expect(await api.remove('pride-and-prejudice')).toEqual(refused)
    expect(asked).toEqual([])
  })
})
