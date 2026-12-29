import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  extractContractChangeTrailers,
  formatSummary,
  resolveRangeTarget,
  run,
} from '../../../../scripts/ci/contract-changes.ts'

/** Clear git hook env vars so scratch repos never inherit the parent repo's GIT_DIR or index. */
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
})

const scratchRepos: string[] = []
afterAll(() => {
  for (const root of scratchRepos) rmSync(root, { recursive: true, force: true })
})

const CODEOWNERS = '/tests/e2e/ @orhunakkan\n/tests/playwright.config.ts @orhunakkan\n/tests/specs/ @orhunakkan\n'

function scratchRepo() {
  const root = mkdtempSync(join(tmpdir(), 'folio-contract-changes-'))
  scratchRepos.push(root)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    ).trim()
  const write = (relPath: string, text: string) => {
    mkdirSync(dirname(join(root, relPath)), { recursive: true })
    writeFileSync(join(root, relPath), text)
  }
  const commit = (...paragraphs: string[]) => {
    git('add', '-A')
    git('commit', '-q', '--allow-empty', ...paragraphs.flatMap((paragraph) => ['-m', paragraph]))
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  write('.github/CODEOWNERS', CODEOWNERS)
  const base = commit('init')
  return { root, git, write, commit, base }
}

describe('extractContractChangeTrailers', () => {
  it('extracts valid Contract-change reasons and ignores empty or non-leading lines', () => {
    const message = [
      'test(e2e): update login selector',
      '',
      'Mentions Contract-change: inline text does not count.',
      '# Contract-change: commented line does not count',
      'Contract-change:   ',
      'Contract-change: Update selector after login form redesign',
      '# ------------------------ >8 ------------------------',
      'Contract-change: ignored after git scissors line',
    ].join('\n')
    expect(extractContractChangeTrailers(message)).toEqual(['Update selector after login form redesign'])
  })

  it('rejects missing reason or newline-only whitespace after colon', () => {
    expect(extractContractChangeTrailers('fix: change\n\nContract-change:\nnext line\n')).toEqual([])
    expect(extractContractChangeTrailers('fix: change\n\nContract-change:   \t \n')).toEqual([])
  })
})

describe('run --commit-msg', () => {
  it('passes when no staged files are protected', () => {
    const repo = scratchRepo()
    repo.write('src/server/auth.ts', 'export const ok = true\n')
    repo.git('add', 'src/server/auth.ts')
    const msgFile = join(repo.root, 'COMMIT_EDITMSG')
    writeFileSync(msgFile, 'feat: normal change\n')

    const result = run(['--commit-msg', msgFile], repo.root)
    expect(result.exitCode).toBe(0)
  })

  it('fails with a clear explanation when a protected file is staged without a Contract-change trailer', () => {
    const repo = scratchRepo()
    repo.write('tests/e2e/auth.e2e.test.ts', 'export {}\n')
    repo.git('add', 'tests/e2e/auth.e2e.test.ts')
    const msgFile = join(repo.root, 'COMMIT_EDITMSG')
    writeFileSync(msgFile, 'test(e2e): weaken auth test\n')

    const result = run(['--commit-msg', msgFile], repo.root)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('tests/e2e/auth.e2e.test.ts')
    expect(result.stderr).toContain('Contract-change:')
  })

  it('passes when a protected file is staged and the commit message carries a Contract-change trailer', () => {
    const repo = scratchRepo()
    repo.write('tests/specs/sync/Sync.tla', '---- MODULE Sync ----\n====\n')
    repo.git('add', 'tests/specs/sync/Sync.tla')
    const msgFile = join(repo.root, 'COMMIT_EDITMSG')
    writeFileSync(msgFile, 'test(specs): tighten invariant\n\nContract-change: Add liveness check per #231\n')

    const result = run(['--commit-msg', msgFile], repo.root)
    expect(result.exitCode).toBe(0)
  })
})

describe('resolveRangeTarget', () => {
  it('resolves base..head, handles all-zero before SHA as single tip commit, and supports CI env vars', () => {
    expect(resolveRangeTarget('aaa..bbb', {})).toEqual({ kind: 'range', base: 'aaa', head: 'bbb' })
    expect(resolveRangeTarget(`${'0'.repeat(40)}..bbb`, {})).toEqual({ kind: 'single', commit: 'bbb' })
    expect(resolveRangeTarget('aaa..aaa', {})).toEqual({ kind: 'empty' })

    expect(
      resolveRangeTarget(undefined, {
        EVENT_NAME: 'pull_request',
        PR_BASE: 'base1',
        PR_HEAD: 'head1',
        SHA: 'merge1',
      }),
    ).toEqual({ kind: 'range', base: 'base1', head: 'head1' })

    expect(
      resolveRangeTarget(undefined, {
        EVENT_NAME: 'push',
        BEFORE: '0'.repeat(40),
        SHA: 'tip1',
      }),
    ).toEqual({ kind: 'single', commit: 'tip1' })

    expect(
      resolveRangeTarget(undefined, {
        EVENT_NAME: 'push',
        BEFORE: 'prev1',
        SHA: 'next1',
      }),
    ).toEqual({ kind: 'range', base: 'prev1', head: 'next1' })

    expect(
      resolveRangeTarget(undefined, {
        EVENT_NAME: 'workflow_dispatch',
        SHA: 'manual1',
      }),
    ).toEqual({ kind: 'single', commit: 'manual1' })
  })
})

describe('formatSummary', () => {
  it('formats a markdown summary table of protected files, trailers, and status', () => {
    const markdown = formatSummary([
      {
        sha: '11111112222222',
        shortSha: '1111111',
        subject: 'test(e2e): update login',
        files: ['tests/e2e/auth.e2e.test.ts', 'tests/playwright.config.ts'],
        trailers: ['Update selector | new form'],
      },
      {
        sha: '33333334444444',
        shortSha: '3333333',
        subject: 'test(specs): drop invariant',
        files: ['tests/specs/sync/Sync.tla'],
        trailers: [],
      },
    ])
    expect(markdown).toContain('#### Contract changes')
    expect(markdown).toContain('| Commit | Protected files | Contract-change trailer | Status |')
    expect(markdown).toContain(
      '| `1111111` | `tests/e2e/auth.e2e.test.ts`, `tests/playwright.config.ts` | Update selector \\| new form | Pass |',
    )
    expect(markdown).toContain('| `3333333` | `tests/specs/sync/Sync.tla` | *(missing)* | Fail |')
  })

  it('reports cleanly when no protected paths changed', () => {
    expect(formatSummary([])).toContain('No protected contract paths changed.')
  })
})

describe('run --range and CI env mode', () => {
  it('passes an unprotected commit', () => {
    const repo = scratchRepo()
    repo.write('src/server/auth.ts', 'export const auth = 1\n')
    const head = repo.commit('feat: update auth')

    const result = run(['--range', `${repo.base}..${head}`], repo.root, {})
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('No protected contract paths changed.')
  })

  it('fails a protected commit without a Contract-change trailer', () => {
    const repo = scratchRepo()
    repo.write('tests/e2e/auth.e2e.test.ts', 'export const ok = true\n')
    const head = repo.commit('test(e2e): tweak auth test')

    const result = run(['--range', `${repo.base}..${head}`], repo.root, {})
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('tests/e2e/auth.e2e.test.ts')
    expect(result.stdout).toContain('*(missing)*')
    expect(result.stdout).toContain('Fail')
  })

  it('passes a protected commit carrying a Contract-change trailer', () => {
    const repo = scratchRepo()
    repo.write('tests/playwright.config.ts', 'export default {}\n')
    const head = repo.commit('test(e2e): update timeout', 'Contract-change: Raise timeout for slow CI container')

    const result = run(['--range', `${repo.base}..${head}`], repo.root, {})
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('tests/playwright.config.ts')
    expect(result.stdout).toContain('Raise timeout for slow CI container')
    expect(result.stdout).toContain('Pass')
  })

  it('fails a multi-commit range when one protected commit is missing a trailer', () => {
    const repo = scratchRepo()
    repo.write('tests/e2e/auth.e2e.test.ts', 'export const v = 1\n')
    repo.commit('test(e2e): approved edit', 'Contract-change: Update after auth redesign')
    repo.write('src/server/auth.ts', 'export const x = 2\n')
    repo.commit('feat: server code')
    repo.write('tests/specs/sync/Sync.tla', '---- MODULE Sync ----\n====\n')
    const head = repo.commit('test(specs): unapproved edit')

    const result = run(['--range', `${repo.base}..${head}`], repo.root, {})
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('tests/e2e/auth.e2e.test.ts')
    expect(result.stdout).toContain('tests/specs/sync/Sync.tla')
    expect(result.stdout).toContain('Pass')
    expect(result.stdout).toContain('Fail')
  })

  it('handles an all-zero before SHA on a new branch by checking the tip commit', () => {
    const repo = scratchRepo()
    repo.write('tests/e2e/new-branch.e2e.test.ts', 'export {}\n')
    const missingHead = repo.commit('test(e2e): missing trailer on new branch')

    const failed = run([], repo.root, {
      EVENT_NAME: 'push',
      BEFORE: '0'.repeat(40),
      SHA: missingHead,
    })
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout).toContain('tests/e2e/new-branch.e2e.test.ts')

    repo.write('tests/e2e/new-branch.e2e.test.ts', 'export const ok = 1\n')
    const approvedHead = repo.commit('test(e2e): approved on new branch', 'Contract-change: New journey for #231')
    const passed = run(['--range', `${'0'.repeat(40)}..${approvedHead}`], repo.root, {})
    expect(passed.exitCode).toBe(0)
    expect(passed.stdout).toContain('New journey for #231')
  })

  it('writes the markdown summary table to GITHUB_STEP_SUMMARY when set', () => {
    const repo = scratchRepo()
    repo.write('tests/e2e/auth.e2e.test.ts', 'export {}\n')
    const head = repo.commit('test(e2e): update journey', 'Contract-change: Reflect new header label')
    const summaryPath = join(repo.root, 'step-summary.md')

    const result = run([], repo.root, {
      EVENT_NAME: 'pull_request',
      PR_BASE: repo.base,
      PR_HEAD: head,
      SHA: head,
      GITHUB_STEP_SUMMARY: summaryPath,
    })
    expect(result.exitCode).toBe(0)
    const summary = readFileSync(summaryPath, 'utf8')
    expect(summary).toContain('#### Contract changes')
    expect(summary).toContain('| Commit | Protected files | Contract-change trailer | Status |')
    expect(summary).toContain('`tests/e2e/auth.e2e.test.ts`')
    expect(summary).toContain('Reflect new header label')
  })
})
