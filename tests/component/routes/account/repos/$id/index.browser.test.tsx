import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { RepoOffline, RepoViewer } from '~/client/features/github-repos/RepoViewer'
import { setRepoThread } from '~/client/features/github-repos/repo-ask-client'
import { Route } from '~/routes/account/repos/$id/index'
import type { AskSetup } from '~/server/ask/setup'
import type { AskEvent } from '~/shared/ask/events'
import type { RepoEntry, RepoFile, RepoTarget, RepoViewState } from '~/shared/github-repos/contract'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import type { CodeTokens, MdNode, RenderedMarkdown } from '~/shared/github-repos/md-node'
import { REPO_ID, repoView } from '../../../../../fixtures/offline-repos'
import { expectNoAxeViolations } from '../../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../../support/client/i18n'
import { withPlayer } from '../../../../../support/client/player'
import { mountAt, mountRoute, type TestRouteContext } from '../../../../../support/client/router'

type Ready = Extract<RepoViewState, { state: 'ready' }>

/** The page's loader, and the Ask setup and highlights the viewer reads once it shows a repository. */
const server = vi.hoisted(() => ({
  getRepoView: vi.fn<() => Promise<RepoViewState>>(),
  getRepoFolder: vi.fn(),
  getAskSetup: vi.fn<() => Promise<AskSetup | { signedIn: false }>>(async () => ({ signedIn: false })),
  getRepoHighlights: vi.fn<() => Promise<unknown>>(async () => ({ state: 'ready', highlights: [] })),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/github-repos/actions', () => ({ handleRepoAction: vi.fn() }))
/** Read aloud, which the player around the page offers, fetches a chapter's text through this one; nothing here reads aloud. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

/** The repository's top folder: a folder, two files and the README shown below them. */
const TOP: Ready = {
  state: 'ready',
  repo: repoView(),
  folders: [
    {
      path: '',
      entries: [
        { name: 'docs', path: 'docs', kind: 'folder', size: null },
        { name: 'index.ts', path: 'index.ts', kind: 'file', size: 120 },
        { name: 'README.md', path: 'README.md', kind: 'file', size: 40 },
      ],
    },
  ],
  target: {
    kind: 'folder',
    folder: {
      path: '',
      entries: [
        { name: 'docs', path: 'docs', kind: 'folder', size: null },
        { name: 'index.ts', path: 'index.ts', kind: 'file', size: 120 },
        { name: 'README.md', path: 'README.md', kind: 'file', size: 40 },
      ],
      readme: {
        path: 'README.md',
        markdown: {
          frontMatter: [],
          externalImages: 0,
          nodes: [{ t: 'el', tag: 'p', c: [{ t: 'text', v: 'Welcome to the sample.' }] }],
        },
      },
    },
  },
  refreshed: null,
}

beforeEach(() => {
  server.getAskSetup.mockResolvedValue({ signedIn: false })
  server.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [] })
  server.getRepoView.mockResolvedValue(TOP)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const open = () =>
  mountRoute(
    Route,
    '/account/repos/$id/',
    { sourceUrl: null },
    { url: `/account/repos/${REPO_ID}`, context: { viewer: { username: 'ada' } }, wrap: withPlayer },
  )

const main = page.getByRole('main')

describe('/account/repos/$id', () => {
  it('shows the repository named in its heading, with its files and its README', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'folio-test/sample' })).toBeVisible()
    await expect.element(main.getByRole('link', { name: 'index.ts 120 bytes' })).toBeVisible()
    const readme = page.getByRole('region', { name: 'README.md' })
    await expect.element(readme.getByText('Welcome to the sample.')).toBeVisible()
    expect(server.getRepoView).toHaveBeenCalledWith({ data: { id: REPO_ID, path: '', view: 'preview' } })
  })

  it('has no accessibility problems', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(page.getByRole('region', { name: 'README.md' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with the files open on a phone', async () => {
    await showRepo(TOP, {}, { phone: true })
    await page.getByTestId('repo-files-toggle').click()
    await expect.element(page.getByRole('dialog', { name: 'Files' })).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})

/** A line of code as the highlighter gives it: one run in the palette's first colour. */
const codeLines = (...lines: string[]): CodeTokens => ({
  palette: [['#000', '#fff']],
  lines: lines.map((line) => [[line, 0, 0]]),
  highlighted: true,
})

const para = (text: string): MdNode => ({ t: 'el', tag: 'p', c: [{ t: 'text', v: text }] })

/**
 * The repository the text tests show, its owner, name and description accented, so data never reads as English left
 * untranslated in the pseudo-locale. File names and file text are accented too.
 */
const TEXT_REPO = repoView({
  owner: 'fōliō-tēst',
  name: 'sāmplē',
  description: 'Ā fīxtūrē rēpōsītōry.',
  checkedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
})

const TEXT_ENTRIES: RepoEntry[] = [
  { name: 'dōcs', path: 'dōcs', kind: 'folder', size: null },
  { name: 'māīn.rs', path: 'māīn.rs', kind: 'file', size: 1 },
  { name: 'līnk', path: 'līnk', kind: 'link', size: 20 },
  { name: 'RĒĀDMĒ.md', path: 'RĒĀDMĒ.md', kind: 'file', size: 2048 },
]

/** The README's preview: front matter, each kind of alert, a task, and pictures from the repository and elsewhere. */
const README: RenderedMarkdown = {
  frontMatter: [{ key: 'tītlē', value: 'Sāmplē', yaml: false }],
  externalImages: 2,
  nodes: [
    { t: 'el', tag: 'h1', c: [{ t: 'text', v: 'Sāmplē' }] },
    para('Wēlcōmē tō thē sāmplē.'),
    ...(['note', 'tip', 'important', 'warning', 'caution'] as const).map(
      (kind): MdNode => ({ t: 'alert', kind, c: [para('Ā wōrd.')] }),
    ),
    {
      t: 'el',
      tag: 'ul',
      c: [
        {
          t: 'el',
          tag: 'li',
          c: [
            { t: 'task', checked: true },
            { t: 'text', v: ' Dōnē' },
          ],
        },
      ],
    },
    { t: 'img', source: { kind: 'external', src: 'https://ēxāmplē.ōrg/ā.png', host: 'ēxāmplē.ōrg' }, alt: 'Ā bādgē' },
    { t: 'img', source: { kind: 'external', src: 'https://ēxāmplē.ōrg/b.png', host: 'ēxāmplē.ōrg' }, alt: '' },
  ],
}

/** The repository's page at `target`, ready, with the top folder listed. */
const ready = (target: RepoTarget, patch: Partial<Ready> = {}): Ready => ({
  state: 'ready',
  repo: TEXT_REPO,
  folders: [{ path: '', entries: TEXT_ENTRIES }],
  target,
  refreshed: null,
  ...patch,
})

const TEXT_TOP = ready({
  kind: 'folder',
  folder: { path: '', entries: TEXT_ENTRIES, readme: { path: 'RĒĀDMĒ.md', markdown: README } },
})

const file = (path: string, content: RepoFile['content'], size = 120, lines: number | null = null): Ready =>
  ready({ kind: 'file', file: { path, name: path.slice(path.lastIndexOf('/') + 1), size, lines, content } })

const README_FILE = file('RĒĀDMĒ.md', { kind: 'markdown', view: 'preview', markdown: README }, 2048, 40)

/** The page as `ada`, at a wide screen unless `phone`, with `state` from the loader, in the context's locale. */
async function showRepo(
  state: RepoViewState,
  context: TestRouteContext,
  { phone = false, url = `/account/repos/${REPO_ID}` } = {},
): Promise<AnyRouter> {
  if (phone) await page.viewport(390, 844)
  else await page.viewport(1280, 900)
  server.getRepoView.mockResolvedValue(state)
  const router = await mountRoute(
    Route,
    '/account/repos/$id/',
    { sourceUrl: null },
    { url, context: { viewer: { username: 'ādā' }, ...context }, wrap: withPlayer },
  )
  await expect.element(page.getByTestId('repo-title')).toBeVisible()
  return router
}

/** Shows `state`, then takes `steps` on it. */
const showThen =
  (state: RepoViewState, steps: () => Promise<void>, options: { phone?: boolean } = {}) =>
  async (context: TestRouteContext) => {
    const router = await showRepo(state, context, options)
    await steps()
    return router
  }

const CLAUDE: AskSetup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: false,
  keepAskHistory: false,
}

/** Ask's endpoint answers with `events`, one JSON line each, or with a refusal. */
function serveAsk(events: AskEvent[] | { status: number; body: unknown } | 'hold') {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input), location.href).pathname
    if (path !== `/account/repos/${REPO_ID}/ask`) throw new TypeError('Failed to fetch')
    if (events === 'hold') return new Promise<Response>(() => {})
    if (!Array.isArray(events)) return Response.json(events.body, { status: events.status })
    return new Response(events.map((e) => `${JSON.stringify(e)}\n`).join(''), {
      headers: { 'content-type': 'application/x-ndjson' },
    })
  })
}

/** Opens the Ask panel with `setup`, then asks a question when `question` is given. */
async function openAsk(setup: AskSetup | { signedIn: false }, question?: string) {
  server.getAskSetup.mockResolvedValue(setup)
  await page.getByTestId('repo-ask-toggle').click()
  await expect.element(page.getByRole('tab', { selected: true })).toBeVisible()
  if (!question) return
  await expect.element(page.getByTestId('repo-ask-question')).toBeVisible()
  await page.getByTestId('repo-ask-question').fill(question)
  await page.getByTestId('repo-ask-send').click()
}

const saved = (over: Partial<RepoHighlightView>): RepoHighlightView => ({
  id: '6f1c0000-0000-4000-8000-000000000001',
  path: 'RĒĀDMĒ.md',
  commit: TEXT_REPO.commit,
  start: 0,
  end: 6,
  text: 'Sāmplē',
  prefix: '',
  suffix: '\nWēlcōmē',
  color: 'yellow',
  note: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...over,
})

/** A highlight found in the README, one at an earlier commit in another file with a note, and one gone from the README. */
const TEXT_HIGHLIGHTS: RepoHighlightView[] = [
  saved({}),
  saved({
    id: '6f1c0000-0000-4000-8000-000000000002',
    path: 'dōcs/gūīdē.md',
    commit: '9'.repeat(40),
    text: 'Īnstāll',
    note: 'Ā nōtē ōf mīnē.',
  }),
  saved({ id: '6f1c0000-0000-4000-8000-000000000003', text: 'Gōnē pāssāgē', prefix: 'X', suffix: 'Y' }),
]

/** Opens the Highlights tab of the panel. */
async function openHighlights() {
  server.getAskSetup.mockResolvedValue(CLAUDE)
  await page.getByTestId('repo-ask-toggle').click()
  await page.getByTestId('repo-panel-tab-highlights').click()
}

/** Every state of the repository page, each reached as a reader reaches it. */
const REPO_STATES: [string, (context: TestRouteContext) => Promise<AnyRouter>][] = [
  ['the top folder, with a README', (context) => showRepo(TEXT_TOP, context)],
  [
    'the files on a phone',
    showThen(
      TEXT_TOP,
      async () => {
        await page.getByTestId('repo-files-toggle').click()
        await expect.element(page.getByTestId('repo-files-close')).toBeVisible()
      },
      { phone: true },
    ),
  ],
  [
    'pictures from other sites shown',
    showThen(README_FILE, async () => {
      await page.getByTestId('repo-show-external').click()
      await expect.element(page.getByTestId('repo-show-external')).not.toBeInTheDocument()
    }),
  ],
  ['a Markdown file’s preview', (context) => showRepo(README_FILE, context)],
  [
    'a Markdown file’s code',
    (context) =>
      showRepo(
        file('RĒĀDMĒ.md', { kind: 'markdown', view: 'code', code: codeLines('# Sāmplē'), capped: true }, 1, 1),
        context,
      ),
  ],
  [
    'a code file',
    (context) =>
      showRepo(
        file('māīn.rs', { kind: 'code', code: codeLines('fn māīn() {}', ''), capped: false }, 3000, 1200),
        context,
      ),
  ],
  ['a picture', (context) => showRepo(file('lōgō.png', { kind: 'picture' }, 300), context)],
  [
    'a file too large',
    (context) => showRepo(file('bīg.json', { kind: 'notice', notice: 'too-large', size: 5_500_000 }), context),
  ],
  ['a binary file', (context) => showRepo(file('ā.bīn', { kind: 'notice', notice: 'binary', size: 1 }), context)],
  ['a Git LFS file', (context) => showRepo(file('ā.psd', { kind: 'notice', notice: 'lfs' }), context)],
  ['a submodule', (context) => showRepo(file('vēndōr', { kind: 'notice', notice: 'submodule' }), context)],
  [
    'a link inside the repository',
    (context) =>
      showRepo(file('līnk', { kind: 'notice', notice: 'link', target: 'dōcs', targetPath: 'dōcs' }), context),
  ],
  [
    'a link out of the repository',
    (context) =>
      showRepo(file('līnk', { kind: 'notice', notice: 'link', target: '/ētc/hōsts', targetPath: null }), context),
  ],
  ['an empty repository', (context) => showRepo(ready({ kind: 'empty' }), context)],
  [
    'a repository GitHub no longer shows',
    (context) =>
      showRepo(ready({ kind: 'gone' }, { repo: { ...TEXT_REPO, goneAt: '2026-12-01T00:00:00.000Z' } }), context),
  ],
  ['a file not in the latest version', (context) => showRepo(ready({ kind: 'missing' }), context)],
  ['just updated', (context) => showRepo({ ...TEXT_TOP, refreshed: { changed: true } }, context)],
  ['already up to date', (context) => showRepo({ ...TEXT_TOP, refreshed: { changed: false } }, context)],
  [
    'a refresh that failed',
    showThen(TEXT_TOP, async () => {
      await page.getByTestId('repo-refresh').click()
      await expect.element(page.getByTestId('repo-error')).toBeVisible()
    }),
  ],
  ['signed out', (context) => showRepo({ state: 'signed_out' }, context)],
  ['GitHub unavailable', (context) => showRepo({ state: 'unavailable' }, context)],
  ['GitHub busy', (context) => showRepo({ state: 'busy', retryAt: null }, context)],
  ['asked too often', (context) => showRepo({ state: 'limited' }, context)],
  [
    'Ask, signed out',
    showThen(TEXT_TOP, async () => {
      await openAsk({ signedIn: false })
      await expect.element(page.getByTestId('repo-ask-blocked')).toBeVisible()
    }),
  ],
  [
    'Ask, with no key',
    showThen(TEXT_TOP, async () => {
      await openAsk({ ...CLAUDE, hasKey: false })
      await expect.element(page.getByTestId('repo-ask-blocked')).toBeVisible()
    }),
  ],
  [
    'Ask, on an endpoint of the reader’s own',
    showThen(TEXT_TOP, async () => {
      await openAsk({ ...CLAUDE, provider: 'compatible' })
      await expect.element(page.getByTestId('repo-ask-blocked')).toBeVisible()
    }),
  ],
  [
    'Ask, before a question',
    showThen(README_FILE, async () => {
      await openAsk(CLAUDE)
      await expect.element(page.getByTestId('repo-ask-empty')).toBeVisible()
    }),
  ],
  [
    'Ask, reading the repository',
    showThen(TEXT_TOP, async () => {
      serveAsk('hold')
      await openAsk(CLAUDE, 'Whāt dōēs īt dō?')
      await expect.element(page.getByTestId('repo-ask-stop')).toBeVisible()
    }),
  ],
  [
    'Ask, answered',
    showThen(TEXT_TOP, async () => {
      serveAsk([
        { type: 'text', text: 'Īt rēāds.' },
        { type: 'done', stop: 'end_turn' },
      ] as AskEvent[])
      await openAsk(CLAUDE, 'Whāt dōēs īt dō?')
      await expect.element(page.getByTestId('repo-ask-answer')).toBeVisible()
    }),
  ],
  [
    'Ask, with Anthropic busy',
    showThen(TEXT_TOP, async () => {
      serveAsk({ status: 503, body: { error: 'busy' } })
      await openAsk(CLAUDE, 'Whāt dōēs īt dō?')
      await expect.element(page.getByTestId('ask-retry')).toBeVisible()
    }),
  ],
  [
    'Ask, with GitHub unavailable',
    showThen(TEXT_TOP, async () => {
      serveAsk({ status: 502, body: { error: 'unavailable' } })
      await openAsk(CLAUDE, 'Whāt dōēs īt dō?')
      await expect.element(page.getByTestId('ask-retry')).toBeVisible()
    }),
  ],
  [
    'Ask, with GitHub busy',
    showThen(TEXT_TOP, async () => {
      serveAsk({ status: 429, body: { error: 'busy' } })
      server.getAskSetup.mockResolvedValue(CLAUDE)
      await openAsk(CLAUDE, 'Whāt dōēs īt dō?')
      await expect.element(page.getByTestId('ask-error')).toBeVisible()
    }),
  ],
  [
    'no highlights',
    showThen(README_FILE, async () => {
      await openHighlights()
      await expect.element(page.getByTestId('repo-highlights-empty')).toBeVisible()
    }),
  ],
  [
    'highlights that couldn’t load',
    (context) => {
      server.getRepoHighlights.mockResolvedValue({ state: 'unavailable' })
      return showThen(README_FILE, async () => {
        await openHighlights()
        await expect.element(page.getByTestId('repo-highlights-unavailable')).toBeVisible()
      })(context)
    },
  ],
  [
    'highlights here, earlier and not found',
    (context) => {
      server.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: TEXT_HIGHLIGHTS })
      return showThen(README_FILE, async () => {
        await openHighlights()
        await expect.element(page.getByTestId('repo-highlights-missing')).toBeVisible()
      })(context)
    },
  ],
]

/** The repository offline: a downloaded copy, its picture not kept, and the page for one not downloaded. */
async function showOffline(copy: boolean) {
  await page.viewport(1280, 900)
  if (copy)
    await mountAt(
      `/account/repos/${REPO_ID}`,
      withPlayer(
        <RepoViewer data={file('lōgō.png', { kind: 'picture' }, 300)} path="lōgō.png" offline={{ pictures: [] }} />,
      ),
      { viewer: null, offline: true },
    )
  else await mountAt(`/account/repos/${REPO_ID}`, withPlayer(<RepoOffline />), { viewer: null, offline: true })
  await expect.element(page.getByTestId(copy ? 'repo-offline' : 'repo-offline-title')).toBeVisible()
}

/**
 * The page's text without the check time's tooltip, the full date and time: it is in the zone of whoever renders it,
 * which differs between machines, and the check time itself is a moment before each run. Its own test checks it.
 */
function repoText(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time[title]')) time.removeAttribute('title')
  return visibleText(document.body)
}

describe('the repository page’s text', () => {
  it.each(REPO_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    const router = await show({})
    expect({ title: pageTitle(router), text: repoText() }).toMatchSnapshot()
  })

  it.each([
    ['a downloaded copy, offline', true],
    ['no copy, offline', false],
  ])('reads in English as it did before translation: %s', async (_state, copy) => {
    await showOffline(copy)
    expect(repoText()).toMatchSnapshot()
  })
})

/**
 * The same states in the pseudo-locale. A repository's Ask thread is kept in memory for the page's life, so it starts
 * empty here, as it did for the English states, and each state finds the thread the English one found.
 */
describe('the repository page in the pseudo-locale', () => {
  beforeAll(() => setRepoThread(REPO_ID, []))

  it.each(REPO_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    const router = await show({ locale: 'en-XA' })
    expect(untranslatedWords([pageTitle(router), ...repoText()], ALLOWED)).toEqual([])
  })

  it('leaves no English in the pseudo-locale: a downloaded copy, offline', async () => {
    await mountAt(
      `/account/repos/${REPO_ID}`,
      withPlayer(
        <RepoViewer data={file('lōgō.png', { kind: 'picture' }, 300)} path="lōgō.png" offline={{ pictures: [] }} />,
      ),
      { viewer: null, offline: true, locale: 'en-XA' },
    )
    await expect.element(page.getByTestId('repo-offline')).toBeVisible()
    expect(untranslatedWords(repoText(), ALLOWED)).toEqual([])
  })

  /** The page's Try again is the offline page's own (`OfflineMissingPage`), which another area translates. */
  it('leaves no English in the pseudo-locale: no copy, offline', async () => {
    await mountAt(`/account/repos/${REPO_ID}`, withPlayer(<RepoOffline />), {
      viewer: null,
      offline: true,
      locale: 'en-XA',
    })
    await expect.element(page.getByTestId('repo-offline-title')).toBeVisible()
    expect(untranslatedWords(repoText(), [...ALLOWED, 'Try', 'again'])).toEqual([])
  })
})

/**
 * Words that stay as they are in every language: Folio, GitHub, Git LFS, and Claude Opus, the model; and the fixtures' data that can't be
 * accented: the default branch, file extensions and a line of code.
 */
const ALLOWED = ['Folio', 'GitHub', 'Git', 'LFS', 'Claude', 'Opus', 'main', 'md', 'rs', 'png', 'psd', 'json', 'fn']
