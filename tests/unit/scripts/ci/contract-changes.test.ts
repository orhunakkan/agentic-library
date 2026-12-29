import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractContractChangeTrailers, run } from '../../../../scripts/ci/contract-changes.ts'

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
