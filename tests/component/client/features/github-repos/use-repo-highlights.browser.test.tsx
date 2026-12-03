import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/client/components/Toast'
import { useRepoHighlights } from '~/client/features/github-repos/use-repo-highlights'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import { mountHook } from '../../../../support/client/mount'

const mocks = vi.hoisted(() => ({ getRepoHighlights: vi.fn() }))
vi.mock('~/server/account-functions', () => ({ getRepoHighlights: mocks.getRepoHighlights }))

const REPO = '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f'
const HIGHLIGHT: RepoHighlightView = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  path: 'README.md',
  commit: '1'.repeat(40),
  start: 0,
  end: 6,
  text: 'Sample',
  prefix: '',
  suffix: '',
  color: 'yellow',
  note: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
}

const withToasts = (children: React.ReactNode) => <ToastProvider>{children}</ToastProvider>

beforeEach(() => {
  mocks.getRepoHighlights.mockResolvedValue({ state: 'ready', highlights: [HIGHLIGHT] })
})

describe('useRepoHighlights', () => {
  it('loads the repository’s highlights when enabled', async () => {
    const hook = mountHook(
      ({ enabled }: { enabled: boolean }) => useRepoHighlights(REPO, enabled),
      { enabled: true },
      withToasts,
    )
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(hook.current.items.map((i) => i.id)).toEqual([HIGHLIGHT.id])
    expect(mocks.getRepoHighlights).toHaveBeenCalledWith({ data: { repo: REPO } })
  })

  it('is off, and loads nothing, when not enabled, such as offline, then loads once it is', async () => {
    const hook = mountHook(
      ({ enabled }: { enabled: boolean }) => useRepoHighlights(REPO, enabled),
      { enabled: false },
      withToasts,
    )
    expect(hook.current.state).toBe('off')
    expect(mocks.getRepoHighlights).not.toHaveBeenCalled()
    hook.rerender({ enabled: true })
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
  })
})
