import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { RepoViewer } from '~/client/features/github-repos/RepoViewer'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'
import type { RunDialog, RunTarget } from '~/client/features/run-code/RunDialog'
import type { RepoViewState } from '~/shared/github-repos/contract'
import type { CodeTokens } from '~/shared/github-repos/md-node'
import { OLD_COMMIT, REPO_ID, repoView } from '../../../../fixtures/offline-repos'
import { mountAt } from '../../../../support/client/router'

/** What the run dialog is given, since this file is only about what the viewer hands it. */
const shown = vi.hoisted(() => ({ target: null as RunTarget | null }))
vi.mock('~/client/features/run-code/RunDialog', async (original) => ({
  ...(await original<typeof import('~/client/features/run-code/RunDialog')>()),
  RunDialog: ({ target }: Parameters<typeof RunDialog>[0]) => {
    shown.target = target
    return null
  },
}))
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({ browserReadAloud: () => () => null }))
vi.mock('~/server/account-functions', () => ({
  getAskSetup: vi.fn(async () => ({ signedIn: false })),
  getRepoHighlights: vi.fn(async () => ({ state: 'ready', highlights: [] })),
  getRepoFolder: vi.fn(),
}))

type Ready = Extract<RepoViewState, { state: 'ready' }>
type Content = Extract<Ready['target'], { kind: 'file' }>['file']['content']

async function open(path: string, content: Content) {
  const data: Ready = {
    state: 'ready',
    repo: repoView({ commit: OLD_COMMIT }),
    folders: [{ path: '', entries: [] }],
    target: { kind: 'file', file: { path, name: path, size: 60, lines: 1, content } },
    refreshed: null,
  }
  await mountAt(
    `/account/repos/${REPO_ID}?path=${path}`,
    <ToastProvider>
      <PlayerProvider>
        <RepoViewer data={data} path={path} />
      </PlayerProvider>
    </ToastProvider>,
    { viewer: { username: 'ada' } },
  )
}

const CODE: CodeTokens = { palette: [['', '']], lines: [[['x = 1', 0, 0]]], highlighted: false }

describe('RepoViewer’s Run buttons', () => {
  it('say which file an example is in, as one session spans the repository’s files', async () => {
    const fence = { t: 'code', lang: 'python', code: CODE } as const
    await open('guide.md', {
      kind: 'markdown',
      view: 'preview',
      markdown: { frontMatter: [], externalImages: 0, nodes: [fence, fence] },
    })
    await page.getByTestId('run-open').nth(1).click()
    await vi.waitFor(() => expect(shown.target).toMatchObject({ key: 'fence-2', noteScope: 'guide.md' }))
    expect(await shown.target?.above?.()).toMatchObject([{ key: 'fence-1', code: 'x = 1' }])
  })

  it('give a code file nothing above it', async () => {
    await open('tool.py', { kind: 'code', code: CODE, capped: false })
    await page.getByTestId('repo-run').click()
    await vi.waitFor(() => expect(shown.target).toMatchObject({ key: 'file', noteScope: 'tool.py' }))
    expect(shown.target?.above).toBeUndefined()
  })
})
