import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { problemMessage } from '~/client/features/ask/ask-problems'
import { RepoViewer } from '~/client/features/github-repos/RepoViewer'
import { setRepoThread } from '~/client/features/github-repos/repo-ask-client'
import type { AskSetup } from '~/server/ask/setup'
import type { AskEvent } from '~/shared/ask/events'
import type { RepoViewState } from '~/shared/github-repos/contract'
import { REPO_ID, repoView } from '../../../../fixtures/offline-repos'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { testI18n } from '../../../../support/client/i18n'
import { selectPhrase } from '../../../../support/client/page-text'
import { mountAt } from '../../../../support/client/router'

const english = testI18n('en')

const setupMock = vi.hoisted(() => ({ getAskSetup: vi.fn<() => Promise<AskSetup>>() }))
vi.mock('~/server/account-functions', () => ({ getAskSetup: setupMock.getAskSetup, getRepoFolder: vi.fn() }))

const CLAUDE: AskSetup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, gemini: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: false,
  keepAskHistory: false,
}

type Ready = Extract<RepoViewState, { state: 'ready' }>

const PASSAGE = 'Folio reads repositories.'

/** The README of a repository, open in preview: a heading and one paragraph. */
function readme(patch: Partial<Ready> = {}): Ready {
  return {
    state: 'ready',
    repo: repoView(),
    folders: [{ path: '', entries: [{ name: 'README.md', path: 'README.md', kind: 'file', size: 40 }] }],
    target: {
      kind: 'file',
      file: {
        path: 'README.md',
        name: 'README.md',
        size: 40,
        lines: 3,
        content: {
          kind: 'markdown',
          view: 'preview',
          markdown: {
            frontMatter: [],
            externalImages: 0,
            nodes: [
              { t: 'el', tag: 'h1', c: [{ t: 'text', v: 'Sample' }] },
              { t: 'text', v: '\n' },
              { t: 'el', tag: 'p', c: [{ t: 'text', v: PASSAGE }] },
            ],
          },
        },
      },
    },
    refreshed: null,
    ...patch,
  }
}

const CITATION = { pageHref: `/account/repos/${REPO_ID}?path=README.md`, label: 'README.md', citedText: PASSAGE }

let fetchSpy: MockInstance<typeof fetch>
const asked: unknown[] = []

/** The Ask endpoint answers with `events`, one JSON line each; anything else isn't reachable. */
function serve(events: AskEvent[] | { status: number; body: unknown }) {
  fetchSpy.mockImplementation(async (input, init) => {
    const path = new URL(String(input), location.href).pathname
    if (path !== `/account/repos/${REPO_ID}/ask`) throw new TypeError('Failed to fetch')
    asked.push(JSON.parse(String(init?.body)))
    if (!Array.isArray(events)) return Response.json(events.body, { status: events.status })
    return new Response(events.map((e) => `${JSON.stringify(e)}\n`).join(''), {
      headers: { 'content-type': 'application/x-ndjson' },
    })
  })
}

async function open(
  data: Ready = readme(),
  { offline = null, reports = false }: { offline?: { pictures: string[] } | null; reports?: boolean } = {},
) {
  await mountAt(
    `/account/repos/${REPO_ID}?path=README.md`,
    takingReports(
      <ToastProvider>
        <RepoViewer data={data} path="README.md" offline={offline} />
      </ToastProvider>,
      reports,
    ),
    { viewer: { username: 'ada' } },
  )
}

/** Selects `phrase` in the file, as a reader would by dragging over it. */
const select = (phrase: string) => selectPhrase(document.querySelector('[data-testid="repo-file"]'), phrase)

/** The text of the element with `testId`, polled, for checks on part of it. */
const textOf = (testId: string) =>
  expect.poll(() => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '')

beforeEach(async () => {
  asked.length = 0
  /** The threads live as long as the page, which every test here shares. */
  setRepoThread(REPO_ID, [])
  setupMock.getAskSetup.mockResolvedValue(CLAUDE)
  fetchSpy = vi.spyOn(window, 'fetch')
  await page.viewport(1280, 900)
})

describe('Ask on the repository page', () => {
  it('streams an answer about the open file, with a citation that links to the file', async () => {
    serve([
      { type: 'text', text: 'It says Folio reads repositories' },
      { type: 'citation', ...CITATION },
      { type: 'text', text: '.' },
      { type: 'done', stop: 'end_turn' },
    ])
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await expect.element(page.getByRole('complementary', { name: 'Ask about this repository' })).toBeVisible()
    await userEvent.fill(page.getByTestId('repo-ask-question'), 'What does it say?')
    await userEvent.click(page.getByTestId('repo-ask-send'))
    await textOf('repo-ask-answer').toContain('It says Folio reads repositories')
    await expect.element(page.getByTestId('ask-citation')).toHaveAttribute('href', CITATION.pageHref)
    expect(asked).toEqual([{ path: 'README.md', question: 'What does it say?', quote: null, history: [] }])
  })

  it('reports an answer', async () => {
    serve([
      { type: 'text', text: 'It says Folio reads repositories.' },
      { type: 'done', stop: 'end_turn' },
    ])
    await open(readme(), { reports: true })
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await userEvent.fill(page.getByTestId('repo-ask-question'), 'What does it say?')
    await userEvent.click(page.getByTestId('repo-ask-send'))
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'repo',
      reason: 'other',
      answer: 'It says Folio reads repositories.',
    })
  })

  it('says how to add a key when the reader has none', async () => {
    setupMock.getAskSetup.mockResolvedValue({ ...CLAUDE, hasKey: false, keys: { ...CLAUDE.keys, anthropic: false } })
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await expect
      .element(page.getByTestId('repo-ask-blocked'))
      .toHaveTextContent(english._(problemMessage('no_key', 'anthropic')))
    await expect.element(page.getByTestId('repo-ask-add-key')).toHaveAttribute('href', '/account/api-keys')
    await expect.element(page.getByTestId('repo-ask-question')).not.toBeInTheDocument()
  })

  it('asks a reader on their own endpoint to choose Claude, GPT or Gemini', async () => {
    setupMock.getAskSetup.mockResolvedValue({
      ...CLAUDE,
      keys: { ...CLAUDE.keys, compatible: true },
      model: 'compatible',
      endpointModel: 'llama',
      provider: 'compatible',
    })
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await textOf('repo-ask-blocked').toContain('works with a Claude, GPT or Gemini model')
  })

  it('says when to try again over the quota', async () => {
    serve({ status: 429, body: { error: 'limit', retryAt: '2026-12-03T18:00:00.000Z' } })
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await userEvent.fill(page.getByTestId('repo-ask-question'), 'Again?')
    await userEvent.click(page.getByTestId('repo-ask-send'))
    await textOf('ask-error').toContain('You’ve asked a lot this hour. Try again at')
  })

  it('opens Ask with a selection as the quote, and Explain sends it at once', async () => {
    serve([
      { type: 'text', text: 'It means Folio can open them.' },
      { type: 'done', stop: 'end_turn' },
    ])
    await open()
    select(PASSAGE)
    await userEvent.click(page.getByTestId('selection-ask'))
    await expect.element(page.getByTestId('repo-ask-quote')).toHaveTextContent(`“${PASSAGE}”`)
    await expect.element(page.getByTestId('repo-ask-question')).toHaveFocus()

    select('Sample')
    await userEvent.click(page.getByTestId('selection-explain'))
    await expect.element(page.getByTestId('repo-ask-answer')).toHaveTextContent('It means Folio can open them.')
    expect(asked).toEqual([{ path: 'README.md', question: 'Explain this.', quote: 'Sample', history: [] }])
  })

  it('keeps the thread while the page lives, and clears it on request', async () => {
    serve([
      { type: 'text', text: 'First answer.' },
      { type: 'done', stop: 'end_turn' },
    ])
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await userEvent.fill(page.getByTestId('repo-ask-question'), 'One?')
    await userEvent.click(page.getByTestId('repo-ask-send'))
    await expect.element(page.getByTestId('repo-ask-answer')).toBeVisible()
    await userEvent.click(page.getByTestId('repo-ask-close'))
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await expect.element(page.getByTestId('repo-ask-answer')).toHaveTextContent('First answer.')
    await userEvent.fill(page.getByTestId('repo-ask-question'), 'Two?')
    await userEvent.click(page.getByTestId('repo-ask-send'))
    await expect.poll(() => asked.length).toBe(2)
    expect(asked[1]).toMatchObject({
      history: [
        { role: 'user', text: 'One?' },
        { role: 'assistant', text: 'First answer.' },
      ],
    })
    await userEvent.click(page.getByTestId('repo-ask-clear'))
    await expect.element(page.getByTestId('repo-ask-answer')).not.toBeInTheDocument()
  })

  it('opens in a bottom sheet on a narrow screen', async () => {
    await page.viewport(420, 800)
    await open()
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await expect.element(page.getByTestId('repo-ask-sheet')).toBeVisible()
    await expect.element(page.getByTestId('repo-ask-question')).toBeVisible()
  })

  it('has no Ask offline', async () => {
    await open(readme(), { offline: { pictures: [] } })
    await expect.element(page.getByTestId('repo-title')).toBeVisible()
    await expect.element(page.getByTestId('repo-ask-toggle')).not.toBeInTheDocument()
  })

  it('has no Ask for an empty repository', async () => {
    await open(readme({ target: { kind: 'empty' }, folders: [] }))
    await expect.element(page.getByTestId('repo-title')).toBeVisible()
    await expect.element(page.getByTestId('repo-ask-toggle')).not.toBeInTheDocument()
  })
})
