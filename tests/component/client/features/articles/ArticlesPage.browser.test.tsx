import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { type ArticlesNotice, ArticlesPage } from '~/client/features/articles/ArticlesPage'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import type { ArticlesState, ArticleView } from '~/shared/articles/contract'
import { privateBookSlug } from '~/shared/content/book-slug'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { QueueState } from '~/shared/listen-queue/contract'
import type { MailItemView } from '~/shared/mail-in/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt } from '../../../../support/client/router'

/** The listening queue, which each card's Add to queue button reads. */
const server = vi.hoisted(() => ({ getListenQueue: vi.fn<() => Promise<QueueState>>() }))
vi.mock('~/server/account-functions', () => server)

beforeEach(async () => {
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
})

/** An article saved on `savedAt`, archived on `archivedAt` when given, unread unless `read` says otherwise. */
function article(id: string, savedAt: string, more: Partial<ArticleView> = {}): ArticleView {
  return {
    id,
    title: `Article ${id.slice(0, 1)}`,
    site: 'news.example',
    url: `https://news.example/${id}`,
    words: 900,
    savedAt,
    readHref: `/read/${privateBookSlug(id)}/chapter-1`,
    archivedAt: null,
    read: 'unread',
    ...more,
  }
}

const NEW = article('1a7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', '2026-03-02T12:00:00Z', { read: 'started' })
const OLD = article('2b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', '2026-03-01T12:00:00Z')
const FILED_FIRST = article('3c7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', '2026-02-20T12:00:00Z', {
  archivedAt: '2026-03-01T09:00:00Z',
  read: 'read',
})
const FILED_LATER = article('4d7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', '2026-01-10T12:00:00Z', {
  archivedAt: '2026-03-03T09:00:00Z',
})

const ready = (
  articles: ArticleView[],
  mail: { address: string | null } | null = null,
  mailWaiting: MailItemView[] = [],
): ArticlesState => ({
  state: 'ready',
  articles,
  max: 500,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  imageBytesUsed: 0,
  mail,
  mailWaiting,
})

function mountPage(
  articles: ArticleView[],
  props: {
    view?: 'archive'
    notice?: ArticlesNotice
    mail?: { address: string | null } | null
    mailWaiting?: MailItemView[]
  } = {},
) {
  return mountAt(
    props.view ? '/account/articles?view=archive' : '/account/articles',
    <ArticlesPage state={ready(articles, props.mail, props.mailWaiting)} view={props.view} notice={props.notice} />,
    { viewer: { username: 'ada' } },
  )
}

const ALL = [NEW, OLD, FILED_FIRST, FILED_LATER]
const cards = () =>
  page
    .getByTestId('article-card')
    .elements()
    .map((card) => card.getAttribute('data-key'))

/** The fields a card's button posts, by the button's test id. */
function fields(testId: string, id: string): Record<string, FormDataEntryValue> {
  const button = document.querySelector(`[data-testid="${testId}"][data-key="${id}"]`)
  const owner = button?.closest('form')
  if (!owner) throw new Error(`no form for ${testId}`)
  expect(owner.getAttribute('method')).toBe('post')
  expect(owner.getAttribute('action')).toBe('/account/articles')
  return Object.fromEntries(new FormData(owner))
}

describe('ArticlesPage: the listening queue', () => {
  it('puts an Add to queue button on each card, named with the article, that adds it', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }))
    await mountPage([NEW, OLD])
    const add = page.getByRole('button', { name: `Add to queue ${OLD.title}` })
    await expect.element(add).toBeVisible()
    await add.click()
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const [path, init] = fetchSpy.mock.calls[0] ?? []
    expect([String(path), JSON.parse(String(init?.body))]).toEqual([
      '/account/listen-queue',
      { intent: 'add', books: [privateBookSlug(OLD.id)], at: 'end' },
    ])
  })
})

describe('ArticlesPage', () => {
  it('opens on the inbox: the save form and the articles not archived, newest saved first', async () => {
    await mountPage(ALL)
    const nav = page.getByRole('navigation', { name: 'Saved articles' })
    await expect.element(nav).toBeInTheDocument()
    const inbox = page.getByTestId('articles-view').and(page.getByText('Inbox (2)'))
    const archive = page.getByTestId('articles-view').and(page.getByText('Archive (2)'))
    await expect.element(inbox).toHaveAttribute('data-key', 'inbox')
    await expect.element(inbox).toHaveAttribute('aria-current', 'page')
    await expect.element(inbox).toHaveAttribute('href', '/account/articles')
    await expect.element(archive).toHaveAttribute('data-key', 'archive')
    await expect.element(archive).not.toHaveAttribute('aria-current')
    await expect.element(archive).toHaveAttribute('href', '/account/articles?view=archive')
    await expect.element(page.getByTestId('articles-url')).toBeInTheDocument()
    expect(cards()).toEqual([NEW.id, OLD.id])
    await expect.element(page.getByTestId('articles-count')).toHaveTextContent('4 of 500 articles')
  })

  it('has no accessibility problems', async () => {
    await mountPage(ALL)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(page.getByTestId('article-card').first()).toBeVisible()
    await expectNoAxeViolations()
  })

  it('shows the archive, newest archived first, without the save form', async () => {
    await mountPage(ALL, { view: 'archive' })
    await expect
      .element(page.getByTestId('articles-view').and(page.getByText('Archive (2)')))
      .toHaveAttribute('aria-current', 'page')
    await expect
      .element(page.getByTestId('articles-view').and(page.getByText('Inbox (2)')))
      .not.toHaveAttribute('aria-current')
    await expect.element(page.getByTestId('article-card').first()).toBeInTheDocument()
    expect(cards()).toEqual([FILED_LATER.id, FILED_FIRST.id])
    expect(page.getByTestId('articles-url').query()).toBeNull()
    await expect.element(page.getByTestId('articles-count')).toHaveTextContent('4 of 500 articles')
  })

  it('shows each article’s read state, with a dot for unread', async () => {
    await mountPage([NEW, OLD, { ...FILED_FIRST, archivedAt: null }])
    const states = page.getByTestId('article-read-state').elements()
    expect(states.map((s) => s.textContent)).toEqual(['Started', 'Unread', 'Read'])
    expect(states.map((s) => s.getAttribute('data-key'))).toEqual(['started', 'unread', 'read'])
    expect(states.map((s) => s.querySelector('[data-testid="article-unread-dot"]') !== null)).toEqual([
      false,
      true,
      false,
    ])
  })

  it('posts Archive, Mark as read and Delete from the inbox, each with the tab', async () => {
    await mountPage([OLD, { ...NEW, read: 'read' }])
    await expect.element(page.getByTestId('article-card').first()).toBeInTheDocument()
    expect(fields('article-archive', OLD.id)).toEqual({ intent: 'archive', id: OLD.id, view: 'inbox' })
    expect(fields('article-mark-read', OLD.id)).toEqual({ intent: 'read', id: OLD.id, view: 'inbox' })
    expect(fields('article-mark-unread', NEW.id)).toEqual({ intent: 'unread', id: NEW.id, view: 'inbox' })
    expect(fields('article-delete', OLD.id)).toEqual({ intent: 'delete', id: OLD.id, view: 'inbox' })
    expect(document.querySelector(`[data-testid="article-mark-unread"][data-key="${OLD.id}"]`)).toBeNull()
    expect(document.querySelector(`[data-testid="article-mark-read"][data-key="${NEW.id}"]`)).toBeNull()
    expect(document.querySelector('[data-testid="article-unarchive"]')).toBeNull()
    await expect
      .element(page.getByTestId('article-archive').first())
      .toHaveTextContent(`Archive ${OLD.title}`, { normalizeWhitespace: true })
    await expect
      .element(page.getByTestId('article-mark-read').first())
      .toHaveTextContent(`Mark as read ${OLD.title}`, { normalizeWhitespace: true })
  })

  it('posts Move to inbox from the archive, with the tab', async () => {
    await mountPage([FILED_FIRST], { view: 'archive' })
    await expect.element(page.getByTestId('article-card').first()).toBeInTheDocument()
    expect(fields('article-unarchive', FILED_FIRST.id)).toEqual({
      intent: 'unarchive',
      id: FILED_FIRST.id,
      view: 'archive',
    })
    expect(fields('article-mark-unread', FILED_FIRST.id)).toEqual({
      intent: 'unread',
      id: FILED_FIRST.id,
      view: 'archive',
    })
    expect(fields('article-delete', FILED_FIRST.id)).toMatchObject({ view: 'archive' })
    expect(document.querySelector('[data-testid="article-archive"]')).toBeNull()
    await expect
      .element(page.getByTestId('article-unarchive'))
      .toHaveTextContent(`Move to inbox ${FILED_FIRST.title}`, { normalizeWhitespace: true })
    const title = page.getByTestId('article-unarchive').element().querySelector('.sr-only')
    expect(title?.textContent?.trim()).toBe(FILED_FIRST.title)
  })

  it.each([
    ['deleted', 'Article deleted.'],
    ['archived', 'Archived.'],
    ['unarchived', 'Moved to your inbox.'],
    ['read', 'Marked as read.'],
    ['unread', 'Marked as unread.'],
  ] as const)('says %s', async (notice, text) => {
    await mountPage(ALL, { notice })
    await expect.element(page.getByTestId('articles-done')).toHaveTextContent(text)
  })

  it('says when the inbox is empty, and when the archive is', async () => {
    await mountPage([FILED_FIRST])
    await expect
      .element(page.getByTestId('articles-empty'))
      .toHaveTextContent('Nothing in your inbox. Articles you save land here.')
    await expect.element(page.getByTestId('articles-view').and(page.getByText('Inbox (0)'))).toBeInTheDocument()
  })

  it('says when the archive is empty', async () => {
    await mountPage([NEW], { view: 'archive' })
    await expect
      .element(page.getByTestId('articles-empty'))
      .toHaveTextContent('Nothing archived yet. Archive an article when you’re done with it.')
  })

  it('shows the email address section above the save form when the server has email to Folio on', async () => {
    await mountPage([NEW], { mail: { address: 'abcdefghijklmnopqrstuvwxyz@in.example.com' } })
    await expect.element(page.getByTestId('mail-address')).toHaveValue('abcdefghijklmnopqrstuvwxyz@in.example.com')
    const section = document.getElementById('mail-address')
    const form = page.getByTestId('articles-url').element()
    expect(section?.compareDocumentPosition(form)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('leaves the email address section out when the server has email to Folio off', async () => {
    await mountPage([NEW], { mail: null })
    await expect.element(page.getByTestId('articles-url')).toBeVisible()
    expect(document.getElementById('mail-address')).toBeNull()
  })

  it('leaves the email address section out of the archive', async () => {
    await mountPage([NEW], { view: 'archive', mail: { address: null } })
    await expect.element(page.getByTestId('articles-empty')).toBeVisible()
    expect(document.getElementById('mail-address')).toBeNull()
  })

  it.each([
    ['mail-on', 'Your Folio email address is ready.'],
    ['mail-new', 'Your new address is ready. The old one no longer works.'],
    ['mail-off', 'Your Folio email address is off. Mail already waiting stays until you save or discard it.'],
  ] as const)('says what %s did', async (notice, text) => {
    await mountPage([NEW], { notice, mail: { address: null } })
    await expect.element(page.getByTestId('articles-done')).toHaveTextContent(text)
  })

  it('saves a waiting newsletter as an article through the article saver, titled with its subject', async () => {
    const waiting: MailItemView = {
      id: '5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d',
      kind: 'newsletter',
      subject: 'Issue 42',
      sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
      senderVerified: true,
      receivedAt: '2026-12-09T09:00:00.000Z',
      bytes: 40,
      fileName: null,
    }
    const bookId = '6f7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const sent: [string, unknown][] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = String(input)
      sent.push([path, typeof init?.body === 'string' ? JSON.parse(init.body) : null])
      if (path === '/account/mail/open')
        return json(200, {
          fetch: 'f1',
          finalUrl: 'mid:issue-42@weekly.example',
          html: '<p>Read one page a day, and think about it.</p>',
          subject: 'Issue 42',
          sender: waiting.sender,
        })
      if (path === '/account/books/new') return json(200, { id: bookId, imageBytesLeft: 10_000_000 })
      if (path.startsWith(`/account/books/${bookId}/`)) return json(200, { ok: true })
      throw new TypeError('Failed to fetch')
    })
    await mountPage([NEW], { mail: { address: null }, mailWaiting: [waiting] })
    await vi.waitFor(() => expect(sent.map(([path]) => path)).toContain(`/account/books/${bookId}/finish`))
    expect(sent[0]).toEqual(['/account/mail/open', { id: waiting.id }])
    expect(sent.find(([path]) => path === '/account/books/new')?.[1]).toMatchObject({
      title: 'Issue 42',
      author: 'The Weekly Read',
      article: 'f1',
    })
  })
})
