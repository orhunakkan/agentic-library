import '@tanstack/react-start/server-only'
import { canonicalArticleUrl, parseArticleUrl } from '../../shared/articles/article-url.ts'
import {
  type ArticleErrorCode,
  type ArticleReadState,
  type ArticlesState,
  type ArticleView,
  type FiledShelf,
  siteOf,
  type WebFetchProblem,
} from '../../shared/articles/contract.ts'
import { privateBookSlug, refFor } from '../../shared/content/book-slug.ts'
import type { Shelf } from '../../shared/content/library.ts'
import { chapterPageHref } from '../../shared/content/navigation.ts'
import { myArticles } from '../../shared/content/private-book.ts'
import { sniffImage } from '../../shared/import/image.ts'
import { exactly, isObject, isOneOf } from '../../shared/lib/json-shape.ts'
import type { ReadingStatus } from '../../shared/reading-status/status.ts'
import { isUuid } from '../../shared/uuid.ts'
import { readerAiTarget } from '../ai-call.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther } from '../auth.ts'
import { COVER_HEADERS } from '../book-details/actions.ts'
import { imageBytesUsed } from '../book-images/store.ts'
import { getConfig } from '../config.ts'
import type { Pool } from '../db.ts'
import { listMailItems } from '../mail-in/actions.ts'
import { getAddress, mailAddressText, makeAddress, removeAddress } from '../mail-in/address.ts'
import { folioUserAgent } from '../outbound.ts'
import { publicResolve, systemResolve } from '../outbound-address.ts'
import { takePace } from '../pace.ts'
import { libraryStatuses } from '../reading-status/read.ts'
import { setStatus } from '../reading-status/store.ts'
import { listShelves, type ShelfRow } from '../shelves/store.ts'
import { signedInEndpoints, signedInForm, signedInRead } from '../signed-in.ts'
import {
  articleUrls,
  deleteArticle,
  findArticle,
  listArticles,
  requestSummary,
  setArchived,
  type UserArticle,
} from '../user-books.ts'
import { filedShelves, setFileArticles, unshelveArticle } from './filing.ts'
import { enter } from './pacing.ts'
import { decodePage, pictureAddresses } from './page.ts'
import { hold, pictureAllowed } from './pending.ts'
import { scheduleSummary } from './summary.ts'
import {
  dismissShelves,
  offeredShelves,
  resumeSummaries,
  setSummariseArticles,
  shelveArticle,
  summarySetting,
} from './summary-changes.ts'
import { fetchPage, fetchPicture, type WebFetchOptions } from './web-fetch.ts'

const BODY_BYTES = 4 * 1024

const articles = signedInEndpoints<ArticleErrorCode>({ maxBytes: BODY_BYTES })
const { fail } = articles

export const PROBLEM_STATUSES: Record<WebFetchProblem, number> = {
  blocked: 422,
  page_not_found: 404,
  refused: 422,
  not_html: 422,
  too_large: 413,
  too_many_redirects: 422,
  unavailable: 502,
}

/**
 * What every fetch of a page, picture or feed a reader names is made with. Their sites' names are asked of public DNS,
 * not the system resolver, whose few threads a name that never answers would hold (`publicResolve`); only a test host
 * may be a name this machine alone knows.
 */
export function fetchOptions(extra: WebFetchOptions = {}): WebFetchOptions {
  const config = getConfig()
  return {
    ownHosts: [new URL(config.appOrigin).hostname],
    testHosts: config.articleTestHosts,
    userAgent: folioUserAgent(),
    resolve: config.articleTestHosts.length ? systemResolve : publicResolve,
    ...extra,
  }
}

function stringFields<K extends string>(value: unknown, keys: readonly K[]): Record<K, string> | null {
  if (!isObject(value) || !exactly(value, keys)) return null
  for (const key of keys) if (typeof value[key] !== 'string') return null
  return value as Record<K, string>
}

const limited = (retryAt: Date) => fail(429, 'limited', { retryAt: retryAt.toISOString() })

export function handleArticleFetch(request: Request, extra: WebFetchOptions = {}): Promise<Response> {
  const options = fetchOptions(extra)
  const parseAddress = (value: unknown) => {
    const input = stringFields(value, ['url'])
    if (!input) return null
    const address = parseArticleUrl(input.url, options)
    return address.ok ? address : fail(400, 'invalid', { reason: address.reason })
  }
  return articles.post(request, { log: 'article fetch', parse: parseAddress }, async ({ session, db, input }) => {
    const { userId } = session
    const retryAt = await takePace(db, 'article-page', String(userId))
    if (retryAt) return limited(retryAt)
    const saved = await findArticle(db, userId, canonicalArticleUrl(input.url))
    if (saved) return fail(409, 'exists', { id: saved })
    const release = enter('page')
    if (!release) return fail(503, 'busy')
    const page = await fetchPage(input.url.href, options).finally(release)
    if (!page.ok) return fail(PROBLEM_STATUSES[page.problem], page.problem)
    const canonical = canonicalArticleUrl(page.finalUrl)
    const again = await findArticle(db, userId, canonical)
    if (again) return fail(409, 'exists', { id: again })
    const html = decodePage(page.body, page.contentType)
    const id = await hold(db, userId, canonical, pictureAddresses(html, page.finalUrl))
    return noStoreJson(200, { fetch: id, finalUrl: page.finalUrl, html })
  })
}

const pictureNotFound = () => fail(404, 'not_found')

export const handleArticlePicture = (request: Request, extra: WebFetchOptions = {}) =>
  articles.post(
    request,
    { log: 'article picture', parse: (value) => stringFields(value, ['fetch', 'url']) },
    async ({ session, db, input }) => {
      const { userId } = session
      if (!(await pictureAllowed(db, userId, input.fetch, input.url))) return pictureNotFound()
      const retryAt = await takePace(db, 'article-picture', String(userId))
      if (retryAt) return limited(retryAt)
      const release = enter('picture')
      if (!release) return fail(503, 'busy')
      const picture = await fetchPicture(input.url, fetchOptions(extra)).finally(release)
      if (!picture.ok) return fail(PROBLEM_STATUSES[picture.problem], picture.problem)
      const info = sniffImage(picture.body)
      if (!info) return pictureNotFound()
      return new Response(new Uint8Array(picture.body), {
        headers: { 'content-type': info.type, 'content-length': String(picture.body.length), ...COVER_HEADERS },
      })
    },
  )

/** Each change the Articles page's buttons post beside Delete, and the notice it lands on. */
const CHANGES = {
  archive: 'archived',
  unarchive: 'unarchived',
  read: 'read',
  unread: 'unread',
} as const
type Change = keyof typeof CHANGES

const isChange = (intent: unknown): intent is Change => typeof intent === 'string' && Object.hasOwn(CHANGES, intent)

/** Getting an address, replacing it with a new one, and turning it off; each lands on the notice of its own name. */
const MAIL_INTENTS = ['mail-on', 'mail-new', 'mail-off'] as const
type MailIntent = (typeof MAIL_INTENTS)[number]

/** Turning on and off summarising new articles with the reader's own model; each lands on the notice of its own name. */
const SUMMARY_SETTINGS = ['summary-on', 'summary-off'] as const

/** Turning on and off filing new articles on the reader's shelves; each lands on the notice of its own name. */
const FILING_SETTINGS = ['file-on', 'file-off'] as const

/** What the buttons about one article's summary and its shelves post. */
const SUMMARY_INTENTS = ['summarise', 'shelve', 'dismiss-shelves', 'unshelve'] as const
type SummaryIntent = (typeof SUMMARY_INTENTS)[number]

/** Sets the reader's setting, recorded when it changes, as is filing going off with it; answers what to land on. */
async function changeSetting(db: Pool, userId: number, on: boolean, ip: string | null): Promise<string> {
  if (on && !(await readerAiTarget(db, userId))) return 'error=no_key'
  const { changed, filingOff } = await setSummariseArticles(db, userId, on)
  if (changed) await recordEvent(db, 'article.summary_changed', { userId, ip, detail: { on } })
  if (filingOff) await recordEvent(db, 'article.filing_changed', { userId, ip, detail: { on: false } })
  return `status=${on ? 'summary-on' : 'summary-off'}`
}

/** Sets whether new articles are filed, recorded when it changes, and answers what to land on. */
async function changeFiling(db: Pool, userId: number, on: boolean, ip: string | null): Promise<string> {
  const set = await setFileArticles(db, userId, on)
  if (set === 'summaries-off') return 'error=summaries-off'
  if (set.changed) await recordEvent(db, 'article.filing_changed', { userId, ip, detail: { on } })
  return `status=${on ? 'file-on' : 'file-off'}`
}

/** Does what one of an article's summary buttons asks, and answers what to land on. */
async function changeSummary(
  db: Pool,
  userId: number,
  id: string,
  intent: SummaryIntent,
  shelf: unknown,
): Promise<string> {
  if (intent === 'shelve') {
    const shelved = await shelveArticle(db, userId, id, shelf)
    return shelved === 'shelved' ? 'status=shelved' : `error=${shelved}`
  }
  if (intent === 'dismiss-shelves')
    return (await dismissShelves(db, userId, id)) ? 'status=shelves-dismissed' : 'error=missing'
  if (intent === 'unshelve') {
    const taken = typeof shelf === 'string' && isUuid(shelf) && (await unshelveArticle(db, userId, id, shelf))
    return taken ? 'status=unshelved' : 'error=not-filed'
  }
  if (!(await readerAiTarget(db, userId))) return 'error=no_key'
  const asked = await requestSummary(db, userId, id)
  if (asked === 'missing') return 'error=missing'
  if (asked === 'summarised') return 'status=summarised'
  scheduleSummary(userId, id)
  return 'status=summarising'
}

/**
 * Archives, moves back, or marks the reader's article read or unread; false when it isn't their article. Unread is To
 * read rather than no status: an article read to its end keeps its place, which makes one with no status Reading,
 * while To read stays unread until the reader opens it again.
 */
export async function changeArticle(db: Pool, userId: number, id: string, intent: Change): Promise<boolean> {
  if (intent === 'archive' || intent === 'unarchive') return setArchived(db, userId, id, intent === 'archive')
  if (!(await articleUrls(db, userId, [id])).has(id)) return false
  const ref = refFor(privateBookSlug(id))
  return (await setStatus(db, userId, ref, intent === 'read' ? 'finished' : 'to_read')) === 'ok'
}

/** Deletes the reader's article and records it, with `detail` added; false when it isn't their article. */
export async function removeArticle(
  db: Pool,
  userId: number,
  id: string,
  ip: string | null,
  detail: object = {},
): Promise<boolean> {
  if (!(await deleteArticle(db, userId, id))) return false
  await recordEvent(db, 'book.deleted', { userId, ip, detail: { bookId: id, ...detail } })
  return true
}

/** Turns the reader's newsletter address on, replaces it, or removes it, and answers what to land on. */
async function changeMail(db: Pool, userId: number, intent: MailIntent, ip: string | null): Promise<string> {
  if (!getConfig().mailIn) return 'error=invalid'
  if (intent === 'mail-off') await removeAddress(db, userId, ip)
  else await makeAddress(db, userId, ip)
  return `status=${intent}`
}

/** Runs one article-scoped form intent (delete, summary/shelf, or archive/read status) and answers what to land on. */
async function changeArticleIntent(
  db: Pool,
  userId: number,
  id: string,
  intent: FormDataEntryValue | null,
  form: FormData,
  ip: string | null,
): Promise<string> {
  if (intent === 'delete') return (await removeArticle(db, userId, id, ip)) ? 'status=deleted' : 'error=missing'
  if (isOneOf(intent, SUMMARY_INTENTS)) return changeSummary(db, userId, id, intent, form.get('shelf'))
  if (isChange(intent))
    return (await changeArticle(db, userId, id, intent)) ? `status=${CHANGES[intent]}` : 'error=missing'
  return 'error=invalid'
}

export const handleArticlesForm = (request: Request) =>
  signedInForm(request, { log: 'article change', next: '/account/articles' }, async ({ session, db, form }) => {
    const id = form.get('id')
    const intent = form.get('intent')
    const ip = requestIp(request)
    /** The Archive tab, when the form was posted from it, so the reader lands back there. */
    const back = (query: string) =>
      seeOther(`/account/articles?${form.get('view') === 'archive' ? 'view=archive&' : ''}${query}`)
    if (isOneOf(intent, MAIL_INTENTS)) return back(await changeMail(db, session.userId, intent, ip))
    if (isOneOf(intent, SUMMARY_SETTINGS))
      return back(await changeSetting(db, session.userId, intent === 'summary-on', ip))
    if (isOneOf(intent, FILING_SETTINGS)) return back(await changeFiling(db, session.userId, intent === 'file-on', ip))
    if (typeof id !== 'string' || !isUuid(id)) return back('error=invalid')
    return back(await changeArticleIntent(db, session.userId, id, intent, form, ip))
  })

/** An article's read state from its reading status, as `libraryStatuses` gives it. */
function readStateOf(status: ReadingStatus | undefined): ArticleReadState {
  if (status === 'finished') return 'read'
  return status === 'reading' || status === 'did_not_finish' ? 'started' : 'unread'
}

function toArticleView(
  article: UserArticle,
  statuses: Record<string, ReadingStatus>,
  shelves: readonly ShelfRow[],
  filed: ReadonlyMap<string, FiledShelf[]>,
): ArticleView {
  return {
    id: article.id,
    title: article.title,
    site: siteOf(article.url),
    url: article.url,
    words: article.words,
    savedAt: article.savedAt.toISOString(),
    readHref: chapterPageHref(privateBookSlug(article.id), article.firstChapter, 1),
    archivedAt: article.archivedAt?.toISOString() ?? null,
    read: readStateOf(statuses[privateBookSlug(article.id)]),
    language: article.language,
    summary: article.summary,
    summaryState: article.summaryState,
    suggestedShelves: offeredShelves(article, shelves),
    filedShelves: filed.get(article.id) ?? [],
  }
}

export function articlesState(request: Request): Promise<ArticlesState> {
  return signedInRead(request, 'articles', async ({ session, db }): Promise<ArticlesState> => {
    const { limits, articleTestHosts, mailIn } = getConfig()
    const [articles, used, statuses, token, mailWaiting, summary, shelves, filed] = await Promise.all([
      listArticles(db, session.userId),
      imageBytesUsed(db, session.userId),
      libraryStatuses(db, session.userId),
      mailIn ? getAddress(db, session.userId) : null,
      listMailItems(db, session.userId, 'newsletter'),
      summarySetting(db, session.userId),
      listShelves(db, session.userId),
      filedShelves(db, session.userId),
      resumeSummaries(db, session.userId),
    ])
    return {
      state: 'ready',
      articles: articles.map((article) => toArticleView(article, statuses, shelves, filed)),
      max: limits.articles,
      limits,
      testHosts: articleTestHosts,
      imageBytesUsed: used,
      mail: mailIn ? { address: token && mailAddressText(token) } : null,
      mailWaiting,
      summary,
    }
  })
}

export const myArticlesState = (request: Request): Promise<Shelf | null> =>
  signedInRead(
    request,
    'my articles',
    async ({ session, db }) => {
      const inbox = await listArticles(db, session.userId, { archived: false })
      return inbox.length ? myArticles(inbox) : null
    },
    { signedOut: null, unavailable: null },
  )
