import { describe, expect, it } from 'vitest'
import { toRepoHighlightView } from '~/server/repo-highlights/view'
import { MAX_REPO_HIGHLIGHTS_PER_REPO, MAX_REPO_HIGHLIGHTS_PER_USER } from '~/shared/github-repos/highlights'

const row = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  path: 'docs/guide.md',
  commit: '1'.repeat(40),
  start: 6,
  end: 13,
  exact: 'Install',
  prefix: 'Guide\n',
  suffix: '\nRun',
  color: 'blue',
  note: null,
  createdAt: new Date('2026-12-03T10:00:00Z'),
  updatedAt: new Date('2026-12-03T11:00:00Z'),
}

describe('toRepoHighlightView', () => {
  it('answers the passage as text, with its anchor, colour and dates', () => {
    expect(toRepoHighlightView(row)).toEqual({
      id: row.id,
      path: 'docs/guide.md',
      commit: '1'.repeat(40),
      start: 6,
      end: 13,
      text: 'Install',
      prefix: 'Guide\n',
      suffix: '\nRun',
      color: 'blue',
      note: null,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T11:00:00.000Z',
    })
  })

  it('shows a colour this release doesn’t know as the default', () => {
    expect(toRepoHighlightView({ ...row, color: 'mauve' }).color).toBe('yellow')
  })
})

describe('the caps', () => {
  it('are a thousand a repository and ten thousand in all', () => {
    expect([MAX_REPO_HIGHLIGHTS_PER_REPO, MAX_REPO_HIGHLIGHTS_PER_USER]).toEqual([1_000, 10_000])
  })
})
