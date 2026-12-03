import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { RepoViewer } from '~/client/features/github-repos/RepoViewer'
import { readPage } from '~/client/features/highlights/dom-text'
import type { AskSetup } from '~/server/ask/setup'
import type { RepoViewState } from '~/shared/github-repos/contract'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import { OLD_COMMIT, REPO_ID, repoView } from '../../../../fixtures/offline-repos'
import { mountAt } from '../../../../support/client/router'

type HighlightsState = { state: 'ready'; highlights: RepoHighlightView[] } | { state: 'unavailable' }

const mocks = vi.hoisted(() => ({
  getAskSetup: vi.fn<() => Promise<AskSetup>>(),
  getRepoHighlights: vi.fn<() => Promise<HighlightsState>>(),
}))
vi.mock('~/server/account-functions', () => ({
  getAskSetup: mocks.getAskSetup,
  getRepoHighlights: mocks.getRepoHighlights,
  getRepoFolder: vi.fn(),
}))

type Ready = Extract<RepoViewState, { state: 'ready' }>

const NEWER = '3'.repeat(40)
const INSTALL = 'Install the tools first.'

/** docs/guide.md in preview: a heading and two paragraphs, at `commit`. */
function guide(commit = OLD_COMMIT): Ready {
  return {
    state: 'ready',
    repo: repoView({ commit }),
    folders: [{ path: '', entries: [{ name: 'docs', path: 'docs', kind: 'folder', size: null }] }],
    target: {
      kind: 'file',
      file: {
        path: 'docs/guide.md',
        name: 'guide.md',
        size: 60,
        lines: 5,
        content: {
          kind: 'markdown',
          view: 'preview',
          markdown: {
            frontMatter: [],
            externalImages: 0,
            nodes: [
              { t: 'el', tag: 'h1', c: [{ t: 'text', v: 'Guide' }] },
              { t: 'text', v: '\n' },
              { t: 'el', tag: 'p', c: [{ t: 'text', v: INSTALL }] },
              { t: 'text', v: '\n' },
              { t: 'el', tag: 'p', c: [{ t: 'text', v: 'Then run the tests.' }] },
            ],
          },
        },
      },
    },
    refreshed: null,
  }
}

const saved = (over: Partial<RepoHighlightView> = {}): RepoHighlightView => ({
  id: '6f1c0000-0000-4000-8000-000000000001',
  path: 'docs/guide.md',
  commit: OLD_COMMIT,
  start: 6,
  end: 13,
  text: 'Install',
  prefix: 'Guide\n',
  suffix: ' the tools first.\nThen run the t',
  color: 'yellow',
  note: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...over,
})

let fetchSpy: MockInstance<typeof fetch>
const posts: { path: string; body: Record<string, unknown> }[] = []

/** The highlight endpoints answer as the server would: a create with its view, a change with the one changed. */
function serve() {
  fetchSpy.mockImplementation(async (input, init) => {
    const path = new URL(String(input), location.href).pathname
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    posts.push({ path, body })
    if (path === `/account/repos/${REPO_ID}/highlights`)
      return Response.json(
        { highlight: saved({ ...body, id: '6f1c0000-0000-4000-8000-0000000000aa' }) },
        { status: 201 },
      )
    if (path.startsWith(`/account/repos/${REPO_ID}/highlights/`)) {
      if (body.intent === 'delete') return Response.json({ ok: true })
      const { intent: _, ...change } = body
      return Response.json({ highlight: saved({ ...change }) })
    }
    throw new TypeError('Failed to fetch')
  })
}

async function open(data: Ready = guide()) {
  await mountAt(
    `/account/repos/${REPO_ID}?path=docs/guide.md`,
    <ToastProvider>
      <RepoViewer data={data} path="docs/guide.md" />
    </ToastProvider>,
    { viewer: { username: 'ada' } },
  )
  await expect.element(page.getByTestId('repo-file')).toBeVisible()
}

const preview = () => document.querySelector<HTMLElement>('[data-testid="repo-file"] .repo-md') as HTMLElement

/** Selects `phrase` in the preview, as a reader would by dragging over it. */
function select(phrase: string) {
  const walker = document.createTreeWalker(preview(), NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = node.textContent?.indexOf(phrase) ?? -1
    if (start < 0) continue
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + phrase.length)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    return
  }
  throw new Error(`“${phrase}” isn’t in the preview`)
}

/** What is painted in `colour`, as the text of each range. */
const painted = (colour: string) => [...(CSS.highlights.get(`hl-${colour}`) ?? [])].map((r) => String(r))

/** Clicks the middle of the painted passage `phrase`, as a reader taps a highlight. */
function tapPainted(phrase: string) {
  const text = readPage(preview()).text
  const at = text.indexOf(phrase)
  const range = [...CSS.highlights.values()].flatMap((h) => [...h] as Range[]).find((r) => String(r) === phrase)
  if (at < 0 || !range) throw new Error(`“${phrase}” isn’t painted`)
  const rect = range.getBoundingClientRect()
  preview().dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )
}

beforeEach(async () => {
  posts.length = 0
  CSS.highlights.clear()
  mocks.getAskSetup.mockResolvedValue({ signedIn: false })
  mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [] })
  fetchSpy = vi.spyOn(window, 'fetch')
  serve()
  await page.viewport(1280, 900)
})

describe('Highlights in a repository’s Markdown file', () => {
  it('highlights a selection at the page’s commit, with the text either side, and paints it', async () => {
    await open()
    select('Install')
    await userEvent.click(page.getByTestId('selection-highlight'))
    await expect.poll(() => painted('yellow')).toEqual(['Install'])
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]).toEqual({
      path: `/account/repos/${REPO_ID}/highlights`,
      body: {
        path: 'docs/guide.md',
        commit: OLD_COMMIT,
        start: 6,
        end: 13,
        text: 'Install',
        prefix: 'Guide\n',
        suffix: ' the tools first.\nThen run the t',
        color: 'yellow',
      },
    })
  })

  it('shows the reader’s highlights on the next visit, and recolours one from its popover', async () => {
    mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [saved()] })
    await open()
    await expect.poll(() => painted('yellow')).toEqual(['Install'])
    tapPainted('Install')
    await expect.element(page.getByTestId('highlight-popover')).toBeVisible()
    await userEvent.click(page.getByTestId('highlight-popover-color').and(page.getByRole('radio', { name: 'Blue' })))
    await expect.poll(() => painted('blue')).toEqual(['Install'])
    expect(posts.at(-1)).toEqual({
      path: `/account/repos/${REPO_ID}/highlights/${saved().id}`,
      body: { intent: 'update', color: 'blue' },
    })
  })

  it('adds a note from the popover in the Highlights tab', async () => {
    mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [saved()] })
    await open()
    await expect.poll(() => painted('yellow')).toEqual(['Install'])
    tapPainted('Install')
    await userEvent.click(page.getByTestId('highlight-popover-note'))
    await expect.element(page.getByTestId('note-input')).toHaveFocus()
    await userEvent.fill(page.getByTestId('note-input'), 'Do this first.')
    await userEvent.click(page.getByTestId('note-save'))
    await expect.element(page.getByTestId('repo-highlight-note')).toHaveTextContent('Note: Do this first.')
    expect(posts.at(-1)?.body).toEqual({ intent: 'update', note: 'Do this first.' })
  })

  it('deletes a highlight from its popover, and stops painting it', async () => {
    mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [saved()] })
    await open()
    await expect.poll(() => painted('yellow')).toEqual(['Install'])
    tapPainted('Install')
    await userEvent.click(page.getByTestId('highlight-popover-delete'))
    await expect.poll(() => painted('yellow')).toEqual([])
    expect(posts.at(-1)?.body).toEqual({ intent: 'delete' })
  })

  it('places a highlight made at an older commit by its text, where the passage moved to', async () => {
    const moved = saved({ start: 0, end: 7, prefix: '' })
    mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [moved] })
    await open(guide(NEWER))
    await expect.poll(() => painted('yellow')).toEqual(['Install'])
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await userEvent.click(page.getByTestId('repo-panel-tab-highlights'))
    await expect.element(page.getByTestId('repo-highlight').getByText('Install', { exact: true })).toBeVisible()
    await expect.element(page.getByTestId('repo-highlights-missing')).not.toBeInTheDocument()
  })

  it('lists a highlight whose passage is gone apart, as not found in this version, and paints none', async () => {
    const gone = saved({ text: 'Uninstall', start: 0, end: 9, prefix: '', suffix: '' })
    const other = saved({ id: '6f1c0000-0000-4000-8000-000000000002', path: 'README.md', commit: NEWER })
    mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [gone, other] })
    await open(guide(NEWER))
    await userEvent.click(page.getByTestId('repo-ask-toggle'))
    await userEvent.click(page.getByTestId('repo-panel-tab-highlights'))
    await expect
      .element(page.getByTestId('repo-highlights-missing').getByText('Not found in this version'))
      .toBeVisible()
    await expect
      .element(page.getByTestId('repo-highlights-missing').getByTestId('repo-highlight').getByText('Uninstall'))
      .toBeVisible()
    await expect
      .element(page.getByRole('link', { name: 'README.md', exact: true }))
      .toHaveAttribute('href', `/account/repos/${REPO_ID}?path=README.md`)
    await expect
      .element(page.getByTestId('repo-highlights-missing').getByTestId('repo-highlight-file'))
      .toHaveAttribute('href', `/account/repos/${REPO_ID}?path=docs%2Fguide.md`)
    expect(painted('yellow')).toEqual([])
  })

  it('highlights nothing in a code view, where the toolbar offers Ask and Explain only', async () => {
    const data = guide()
    if (data.target.kind !== 'file') throw new Error('not a file')
    data.target.file.content = {
      kind: 'markdown',
      view: 'code',
      code: { palette: [['#000', '#fff']], lines: [[['# Guide', 0, 0]], [[INSTALL, 0, 0]]], highlighted: true },
      capped: false,
    }
    await mountAt(
      `/account/repos/${REPO_ID}?path=docs/guide.md&view=code`,
      <ToastProvider>
        <RepoViewer data={data} path="docs/guide.md" />
      </ToastProvider>,
      { viewer: { username: 'ada' } },
    )
    const code = document.querySelector('[data-testid="repo-file"]') as HTMLElement
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && node.textContent !== INSTALL) node = walker.nextNode()
    if (!node) throw new Error('no line')
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, 7)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    await expect.element(page.getByTestId('selection-ask')).toBeVisible()
    await expect.element(page.getByTestId('selection-highlight')).not.toBeInTheDocument()
  })
})
