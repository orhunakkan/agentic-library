import '~/client/styles/app.css'
import { createFileRoute } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { type ArticlesNotice, ArticlesPage } from '~/client/features/articles/ArticlesPage'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import type { ArticleSummarySetting, ArticlesState, ArticleView } from '~/shared/articles/contract'
import { privateBookSlug } from '~/shared/content/book-slug'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { QueueState } from '~/shared/listen-queue/contract'
import type { MailItemView } from '~/shared/mail-in/contract'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt, mountRoutes } from '../../../../support/client/router'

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
    language: 'en',
    summary: null,
    summaryState: null,
    suggestedShelves: [],
    filedShelves: [],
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

const CLAUDE = { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const
const OFF: ArticleSummarySetting = { on: false, answers: CLAUDE, filing: false }
const ON: ArticleSummarySetting = { on: true, answers: CLAUDE, filing: false }
const FILING: ArticleSummarySetting = { ...ON, filing: true }

const ready = (
  articles: ArticleView[],
  mail: { address: string | null } | null = null,
  mailWaiting: MailItemView[] = [],
  summary: ArticleSummarySetting = OFF,
): ArticlesState => ({
  state: 'ready',
  articles,
  max: 500,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  imageBytesUsed: 0,
  mail,
  mailWaiting,
  summary,
})

function mountPage(
  articles: ArticleView[],
  props: {
    view?: 'archive'
    notice?: ArticlesNotice
    mail?: { address: string | null } | null
    mailWaiting?: MailItemView[]
    summary?: ArticleSummarySetting
  } = {},
) {
  return mountAt(
    props.view ? '/account/articles?view=archive' : '/account/articles',
    <ArticlesPage
      state={ready(articles, props.mail, props.mailWaiting, props.summary)}
      view={props.view}
      notice={props.notice}
    />,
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
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ items: [] }))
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

describe('ArticlesPage: sending to an e-reader', () => {
  it('links each card to its article’s steps for a Kindle or Kobo, named with the article', async () => {
    await mountPage(ALL, { view: 'archive' })
    const send = page.getByRole('link', { name: `Send to e-reader ${FILED_LATER.title}` })
    await expect.element(send).toHaveAttribute('href', `/account/books/${FILED_LATER.id}#send`)
    await expect.element(send).toHaveAttribute('data-testid', 'article-send')
    await expect.element(send).toHaveAttribute('data-key', FILED_LATER.id)
  })

  it('has one on each card in the inbox too', async () => {
    await mountPage(ALL)
    await expect.element(page.getByTestId('article-card').first()).toBeVisible()
    expect(
      page
        .getByTestId('article-send')
        .elements()
        .map((link) => link.getAttribute('href')),
    ).toEqual([`/account/books/${NEW.id}#send`, `/account/books/${OLD.id}#send`])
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
    const json = (status: number, body: unknown) => Response.json(body, { status })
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

describe('ArticlesPage: the way to the Organise page', () => {
  it('is there once there are articles', async () => {
    await mountPage(ALL)
    await expect.element(page.getByTestId('organise-link')).toHaveAttribute('href', '/account/organise')
  })

  it('isn’t there with none', async () => {
    await mountPage([])
    await expect.element(page.getByTestId('articles-empty')).toBeVisible()
    expect(page.getByTestId('organise-link').query()).toBeNull()
  })
})

describe('ArticlesPage: the article summaries setting', () => {
  const setting = page.getByTestId('articles-summary-setting')
  /** What the setting's button posts. */
  const posted = () => {
    const owner = setting.element().querySelector('form')
    expect(owner?.getAttribute('method')).toBe('post')
    expect(owner?.getAttribute('action')).toBe('/account/articles')
    return Object.fromEntries(new FormData(owner ?? undefined))
  }

  it('offers to turn it on, naming the model and where the text goes', async () => {
    await mountPage([NEW], { summary: OFF })
    await expect.element(setting).toBeVisible()
    expect(setting.element().textContent).toMatch(/^Your Ask model, now Claude Sonnet 5\.5, writes a short summary/)
    expect(setting.element().textContent).toContain('names of your shelves go to Anthropic on your own API key')
    await expect.element(page.getByTestId('articles-summary-on')).toBeEnabled()
    expect(posted()).toEqual({ intent: 'summary-on' })
    await expectNoAxeViolations()
  })

  it('turns it off once it is on', async () => {
    await mountPage([NEW], { summary: ON })
    await expect.element(page.getByTestId('articles-summary-off')).toBeEnabled()
    expect(page.getByTestId('articles-summary-on').query()).toBeNull()
    expect(posted()).toEqual({ intent: 'summary-off' })
  })

  it('names the reader’s own endpoint’s model, even one named as a listed model', async () => {
    await mountPage([NEW], { summary: { ...OFF, answers: { provider: 'compatible', model: 'claude-sonnet-5-5' } } })
    await expect.element(setting).toBeVisible()
    expect(setting.element().textContent).toMatch(/^Your Ask model, now claude-sonnet-5-5, writes/)
    expect(setting.element().textContent).toContain('If you change your Ask model')
    expect(setting.element().textContent).toContain('go to your own endpoint')
    expect(setting.element().textContent).not.toContain('Anthropic')
  })

  it('can’t be turned on with no key or endpoint, and links to where one is added', async () => {
    await mountPage([NEW], { summary: { ...OFF, answers: null } })
    await expect.element(page.getByTestId('articles-summary-on')).toBeDisabled()
    await expect.element(page.getByTestId('articles-summary-keys')).toHaveAttribute('href', '/account/api-keys')
  })

  it('can still be turned off once the key is gone', async () => {
    await mountPage([NEW], { summary: { ...ON, answers: null } })
    await expect.element(page.getByTestId('articles-summary-off')).toBeEnabled()
    await expect.element(page.getByTestId('articles-summary-keys')).toBeVisible()
  })

  it('is on the inbox alone', async () => {
    await mountPage([FILED_FIRST], { view: 'archive' })
    await expect.element(page.getByTestId('article-card').first()).toBeVisible()
    expect(setting.query()).toBeNull()
  })

  it.each([
    ['summary-on', 'articles-done', 'New articles you save will be summarised.'],
    [
      'summary-off',
      'articles-done',
      'New articles are no longer summarised or put on your shelves. What you have stays as it is.',
    ],
    [
      'summarising',
      'articles-done',
      'Your model is summarising the article. Open this page again in a moment to read it.',
    ],
    ['summarised', 'articles-done', 'This article has its summary already.'],
    ['shelved', 'articles-done', 'Added to the shelf.'],
    ['shelves-dismissed', 'articles-done', 'Suggestions dismissed.'],
    [
      'file-on',
      'articles-done',
      'Articles summarised from now on will go on the suggested shelves you already have. Earlier suggestions still wait for you.',
    ],
    ['file-off', 'articles-done', 'New articles are no longer put on your shelves. Those filed already stay there.'],
    ['unshelved', 'articles-done', 'Taken off the shelf.'],
    ['summaries-off', 'articles-notice', 'Turn on summaries first. The shelves are suggested with them.'],
    [
      'not-filed',
      'articles-notice',
      'Your model no longer has that article on that shelf. You may have taken it off already, or put it there yourself since.',
    ],
    ['no_key', 'articles-notice', 'Add an API key for your model, or your own endpoint, to summarise articles.'],
    ['limit-shelves', 'articles-notice', 'You can have up to 50 shelves. Delete one to make another.'],
    ['limit-books', 'articles-notice', 'Your shelves can hold up to 2,000 books in all. Take one off to add another.'],
    [
      'smart-shelf',
      'articles-notice',
      'That’s a smart shelf, which fills itself from its rules. The suggestion is gone.',
    ],
    ['not-suggested', 'articles-notice', 'That suggestion is gone. You may have added or dismissed it already.'],
  ] as const)('says what %s means', async (notice, testId, text) => {
    await mountPage([NEW], { notice })
    await expect.element(page.getByTestId(testId)).toHaveTextContent(text)
  })
})

describe('ArticlesPage: the filing setting', () => {
  const setting = page.getByTestId('articles-filing-setting')
  const UNPRESSED = 'Nothing is put on a shelf until you press it.'
  /** What the row's one button posts. */
  const posted = () => {
    const forms = setting.element().querySelectorAll('form')
    expect(forms).toHaveLength(1)
    expect([forms[0]?.getAttribute('method'), forms[0]?.getAttribute('action')]).toEqual(['post', '/account/articles'])
    return Object.fromEntries(new FormData(forms[0]))
  }

  it('isn’t there while summaries are off', async () => {
    await mountPage([NEW], { summary: OFF })
    await expect.element(page.getByTestId('articles-summary-on')).toBeVisible()
    expect(setting.query()).toBeNull()
  })

  it('offers to turn it on, saying what is filed and that the card takes it off again', async () => {
    await mountPage([NEW], { summary: ON })
    await expect
      .element(setting.getByRole('paragraph'))
      .toHaveTextContent(
        'File new articles on my shelves. Each new article goes on the shelves of yours your model suggests for it, as soon as its summary is written. A shelf you don’t have yet still waits for you to press it. Each article’s card says where it went, and takes it off again.',
      )
    await expect.element(page.getByRole('button', { name: 'Turn on filing' })).toBeEnabled()
    await expect.element(page.getByTestId('articles-filing-on')).toBeVisible()
    expect(page.getByTestId('articles-filing-off').query()).toBeNull()
    expect(posted()).toEqual({ intent: 'file-on' })
    await expect.element(page.getByTestId('articles-summary-setting')).toMatchTextContent(UNPRESSED)
  })

  it.each([CLAUDE, { provider: 'compatible', model: 'a-model' } as const])(
    'turns it off once it is on, and no longer says that every shelf waits: $provider',
    async (answers) => {
      await mountPage([NEW], { summary: { ...FILING, answers } })
      await expect.element(page.getByRole('button', { name: 'Turn off filing' })).toBeVisible()
      expect(posted()).toEqual({ intent: 'file-off' })
      const summaries = page.getByTestId('articles-summary-setting').element().textContent
      expect(summaries).toContain('they go to the new one.')
      expect(summaries).not.toContain(UNPRESSED)
    },
  )
})

describe('ArticlesPage: an article’s summary', () => {
  it('keeps the summary in a disclosure, in the article’s language', async () => {
    await mountPage([{ ...OLD, language: 'fr', summary: 'Un résumé.\nDeux lignes.' }], { summary: ON })
    const summary = page.getByTestId('article-summary')
    await expect.element(summary).toBeVisible()
    const text = summary.element().querySelector('[lang]')
    expect(text?.textContent).toBe('Un résumé.\nDeux lignes.')
    expect([text?.getAttribute('lang'), text?.getAttribute('dir')]).toEqual(['fr', 'auto'])
    expect(text?.checkVisibility({ contentVisibilityAuto: true })).toBe(false)
    await summary.getByText(`Summary ${OLD.title}`).click()
    await vi.waitFor(() => expect(text?.checkVisibility({ contentVisibilityAuto: true })).toBe(true))
    expect(page.getByTestId('article-summarise').query()).toBeNull()
    await expectNoAxeViolations()
  })

  it('can be reported, from a button named with the article', async () => {
    await mountAt(
      '/account/articles',
      takingReports(<ArticlesPage state={ready([{ ...OLD, summary: 'A short summary.' }, NEW])} />),
      { viewer: { username: 'ada' } },
    )
    await page.getByTestId('article-summary').getByText(`Summary ${OLD.title}`).click()
    const report = page.getByRole('button', { name: `Report ${OLD.title}` })
    await expect.element(report).toBeVisible()
    await expectNoAxeViolations()
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'summary',
      reason: 'other',
      answer: 'A short summary.',
    })
  })

  it('says when one is being written, without a button to ask again', async () => {
    await mountPage([{ ...OLD, summaryState: 'pending' }], { summary: ON })
    await expect
      .element(page.getByTestId('article-summary-state'))
      .toHaveTextContent('Summarising… Open this page again in a moment to read it.')
    expect(page.getByTestId('article-summarise').query()).toBeNull()
  })

  it.each([
    ['failed', 'Your model couldn’t summarise this article. Check its key or endpoint on API keys, then try again.'],
    ['no_key', 'Not summarised: there was no API key or endpoint for your model.'],
    ['limited', 'Not summarised: too many articles were summarised in the last hour. Try again later.'],
  ] as const)(
    'says why there is none when it is %s, and asks again, with the setting off too',
    async (summaryState, text) => {
      await mountPage([{ ...OLD, summaryState }], { summary: OFF })
      await expect.element(page.getByTestId('article-summary-state')).toHaveTextContent(text)
      expect(fields('article-summarise', OLD.id)).toEqual({ intent: 'summarise', id: OLD.id, view: 'inbox' })
    },
  )

  it('offers to summarise an older article while the setting is on', async () => {
    await mountPage([OLD], { summary: ON })
    await expect.element(page.getByRole('button', { name: `Summarise ${OLD.title}` })).toBeVisible()
  })

  it('doesn’t offer to summarise an older article while the setting is off', async () => {
    await mountPage([OLD], { summary: OFF })
    await expect.element(page.getByTestId('article-card')).toBeVisible()
    expect(page.getByTestId('article-summarise').query()).toBeNull()
  })

  it('offers each suggested shelf as a button that posts it, saying which are new, and Dismiss', async () => {
    const suggestedShelves = [
      { name: 'History', isNew: false },
      { name: 'Tea & trade', isNew: true },
    ]
    await mountPage([{ ...FILED_FIRST, suggestedShelves }], { view: 'archive', summary: OFF })
    const buttons = page.getByTestId('article-suggested-shelf')
    await expect.element(buttons.first()).toBeVisible()
    expect(buttons.elements().map((button) => button.firstChild?.textContent)).toEqual([
      'Add to History',
      'New shelf: Tea & trade',
    ])
    const posts = buttons
      .elements()
      .map((button) => Object.fromEntries(new FormData(button.closest('form') ?? undefined)))
    const shared = { intent: 'shelve', id: FILED_FIRST.id, view: 'archive' }
    expect(posts).toEqual([
      { ...shared, shelf: 'History' },
      { ...shared, shelf: 'Tea & trade' },
    ])
    expect(fields('article-dismiss-shelves', FILED_FIRST.id)).toEqual({
      intent: 'dismiss-shelves',
      id: FILED_FIRST.id,
      view: 'archive',
    })
    await expectNoAxeViolations()
  })

  it('links each shelf the model put it on, and takes it off with a button that posts the shelf’s id', async () => {
    const filedShelves = [
      { id: '5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'History' },
      { id: '6f7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'Trade' },
    ]
    const suggestedShelves = [{ name: 'Tea', isNew: true }]
    await mountPage([{ ...OLD, filedShelves, suggestedShelves }], { summary: FILING })
    const filed = page.getByRole('group', { name: 'Your model put this on' })
    await expect.element(filed).toHaveAttribute('data-testid', 'article-filed-shelves')
    const links = filed.getByRole('link').elements()
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual(
      filedShelves.map((shelf) => [shelf.name, `/library?filter=shelf-${shelf.id}`]),
    )
    await expect.element(page.getByRole('button', { name: `Take off History ${OLD.title}` })).toBeVisible()
    const posts = page
      .getByTestId('article-unshelve')
      .elements()
      .map((button) => Object.fromEntries(new FormData(button.closest('form') ?? undefined)))
    expect(posts).toEqual(
      filedShelves.map((shelf) => ({ intent: 'unshelve', id: OLD.id, view: 'inbox', shelf: shelf.id })),
    )
    const suggested = page.getByTestId('article-suggested-shelf').element()
    expect(filed.element().compareDocumentPosition(suggested)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await expectNoAxeViolations()
  })

  it('opens the shelf as it is now, not as the library was when it was last open', async () => {
    const shelf = { id: '5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'History' }
    const loads = vi.fn(() => null)
    const library = createFileRoute('/library/')({
      staleTime: Number.POSITIVE_INFINITY,
      loader: loads,
      component: () => <h1>Library</h1>,
    })
    const articles = createFileRoute('/account/articles/')({
      component: () => <ArticlesPage state={ready([{ ...OLD, filedShelves: [shelf] }], null, [], FILING)} />,
    })
    const router = await mountRoutes(
      [
        { route: library, path: '/library/' },
        { route: articles, path: '/account/articles/' },
      ],
      { sourceUrl: null },
      { url: '/library', context: { viewer: { username: 'ada' } } },
    )
    await router.navigate({ to: '/account/articles' })
    await expect.element(page.getByTestId('article-filed-shelf')).toBeVisible()
    expect(loads).toHaveBeenCalledTimes(1)
    await page.getByTestId('article-filed-shelf').click()
    await expect.element(page.getByRole('heading', { name: 'Library' })).toBeVisible()
    expect(loads).toHaveBeenCalledTimes(2)
  })

  it('names the shelf of an archived article without a link, as the library leaves archived articles out', async () => {
    const filedShelves = [{ id: '5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'History' }]
    await mountPage([{ ...FILED_FIRST, filedShelves }], { view: 'archive', summary: FILING })
    const filed = page.getByTestId('article-filed-shelves')
    await expect.element(filed.getByText('History', { exact: true })).toBeVisible()
    expect(filed.getByRole('link').query()).toBeNull()
    expect(fields('article-unshelve', FILED_FIRST.id)).toEqual({
      intent: 'unshelve',
      id: FILED_FIRST.id,
      view: 'archive',
      shelf: filedShelves[0]?.id,
    })
  })

  it('says nothing of the model’s shelves for an article it put on none', async () => {
    await mountPage([OLD], { summary: FILING })
    await expect.element(page.getByTestId('article-card')).toBeVisible()
    expect(page.getByTestId('article-filed-shelves').query()).toBeNull()
  })
})
