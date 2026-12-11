import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/repos/$id/index'
import type { RepoViewState } from '~/shared/github-repos/contract'
import { REPO_ID, repoView } from '../../../../../fixtures/offline-repos'
import { expectNoAxeViolations } from '../../../../../support/client/axe'
import { withPlayer } from '../../../../../support/client/player'
import { mountRoute } from '../../../../../support/client/router'

type Ready = Extract<RepoViewState, { state: 'ready' }>

/** The page's loader, and the Ask setup and highlights the viewer reads once it shows a repository. */
const server = vi.hoisted(() => ({
  getRepoView: vi.fn<() => Promise<RepoViewState>>(),
  getRepoFolder: vi.fn(),
  getAskSetup: vi.fn(async () => ({ signedIn: false })),
  getRepoHighlights: vi.fn(async () => ({ state: 'ready', highlights: [] })),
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
})
