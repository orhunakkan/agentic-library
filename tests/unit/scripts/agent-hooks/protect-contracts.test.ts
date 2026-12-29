import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONTRACT_REASON,
  evaluatePreToolUse,
  handlePreToolUseInput,
  readStagedFiles,
} from '../../../../scripts/agent-hooks/protect-contracts.ts'
import { loadProtectedPaths } from '../../../../scripts/agent-hooks/protected-paths.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const PATTERNS = loadProtectedPaths(REPO_ROOT)

const scratchRepos: string[] = []
afterAll(() => {
  for (const dir of scratchRepos) rmSync(dir, { recursive: true, force: true })
})

/** Clear git hook env vars so tests invoking git in a temp repo stay isolated from pre-commit. */
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
})

function makeScratchRepo() {
  const root = mkdtempSync(join(tmpdir(), 'folio-protect-contracts-'))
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
  git('init', '-q', '-b', 'main')
  write(
    '.github/CODEOWNERS',
    '/tests/e2e/ @orhunakkan\n/tests/playwright.config.ts @orhunakkan\n/tests/specs/ @orhunakkan\n',
  )
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  return { root, git, write }
}

describe('evaluatePreToolUse', () => {
  const fileTools = [
    'write_file',
    'edit_file',
    'write_to_file',
    'replace_file_content',
    'multi_replace_file_content',
  ] as const

  const pathKeys = ['Path', 'TargetFile', 'AbsolutePath'] as const

  for (const toolName of fileTools) {
    for (const pathKey of pathKeys) {
      it(`forces ask for ${toolName} with ${pathKey} targeting a protected contract path`, () => {
        const result = evaluatePreToolUse(
          {
            toolCall: {
              name: toolName,
              args: { [pathKey]: join(REPO_ROOT, 'tests/e2e/auth.e2e.test.ts') },
            },
            cwd: REPO_ROOT,
          },
          REPO_ROOT,
          PATTERNS,
        )
        expect(result).toEqual({
          decision: 'force_ask',
          reason: CONTRACT_REASON,
        })
      })
    }
  }

  it('forces ask for protected relative paths, playwright.config.ts, and tests/specs/', () => {
    for (const target of ['tests/e2e/auth.e2e.test.ts', 'tests/playwright.config.ts', 'tests/specs/sync/Sync.tla']) {
      const result = evaluatePreToolUse(
        {
          toolCall: { name: 'edit_file', args: { Path: target } },
          cwd: REPO_ROOT,
        },
        REPO_ROOT,
        PATTERNS,
      )
      expect(result.decision, target).toBe('force_ask')
      expect(result.reason, target).toBe(CONTRACT_REASON)
    }
  })

  it('allows file-writing tools on unprotected paths', () => {
    for (const target of ['src/server/auth.ts', 'tests/unit/server/auth.test.ts', 'tests/repo/docs.test.ts']) {
      expect(
        evaluatePreToolUse(
          {
            toolCall: { name: 'write_file', args: { Path: join(REPO_ROOT, target) } },
            cwd: REPO_ROOT,
          },
          REPO_ROOT,
          PATTERNS,
        ),
        target,
      ).toEqual({ decision: 'allow' })
    }
  })

  it('forces ask for every mutating shell pattern targeting a protected path and names the matched path', () => {
    const mutatingCommands = [
      { command: "sed -i 's/foo/bar/' tests/e2e/auth.e2e.test.ts", matched: 'tests/e2e/auth.e2e.test.ts' },
      { command: "perl -pi -e 's/foo/bar/' tests/specs/sync/Sync.tla", matched: 'tests/specs/sync/Sync.tla' },
      { command: 'echo x | tee tests/e2e/new.e2e.test.ts', matched: 'tests/e2e/new.e2e.test.ts' },
      { command: 'echo x > tests/playwright.config.ts', matched: 'tests/playwright.config.ts' },
      { command: 'echo x >> tests/specs/sync/Sync.tla', matched: 'tests/specs/sync/Sync.tla' },
      { command: 'mv tests/e2e/a.e2e.test.ts tests/e2e/b.e2e.test.ts', matched: 'tests/e2e/a.e2e.test.ts' },
      { command: 'cp /tmp/fake.ts tests/e2e/auth.e2e.test.ts', matched: 'tests/e2e/auth.e2e.test.ts' },
      { command: 'rm -f tests/specs/sync/mutants.json', matched: 'tests/specs/sync/mutants.json' },
      { command: 'git checkout -- tests/e2e/auth.e2e.test.ts', matched: 'tests/e2e/auth.e2e.test.ts' },
      { command: 'git restore tests/specs/sync/Sync.tla', matched: 'tests/specs/sync/Sync.tla' },
      { command: 'git apply fix.patch && ls tests/e2e/auth.e2e.test.ts', matched: 'tests/e2e/auth.e2e.test.ts' },
      { command: 'patch tests/playwright.config.ts < change.diff', matched: 'tests/playwright.config.ts' },
      { command: 'truncate -s 0 tests/e2e/auth.e2e.test.ts', matched: 'tests/e2e/auth.e2e.test.ts' },
      {
        command: `node -e "fs.writeFileSync('tests/e2e/auth.e2e.test.ts', '')"`,
        matched: 'tests/e2e/auth.e2e.test.ts',
      },
      {
        command: `python3 -c "open('tests/specs/sync/Sync.tla', 'w').write('')"`,
        matched: 'tests/specs/sync/Sync.tla',
      },
      {
        command: `python -c "open('tests/playwright.config.ts', 'w').write('')"`,
        matched: 'tests/playwright.config.ts',
      },
    ]

    for (const { command, matched } of mutatingCommands) {
      const result = evaluatePreToolUse(
        {
          toolCall: { name: 'run_command', args: { CommandLine: command } },
          cwd: REPO_ROOT,
        },
        REPO_ROOT,
        PATTERNS,
      )
      expect(result.decision, command).toBe('force_ask')
      expect(result.reason, command).toContain(matched)
    }
  })

  it('supports args.command as well as args.CommandLine for run_command', () => {
    const result = evaluatePreToolUse(
      {
        toolCall: { name: 'run_command', args: { command: 'rm tests/e2e/auth.e2e.test.ts' } },
        cwd: REPO_ROOT,
      },
      REPO_ROOT,
      PATTERNS,
    )
    expect(result.decision).toBe('force_ask')
    expect(result.reason).toContain('tests/e2e/auth.e2e.test.ts')
  })

  it('allows read-only shell commands inspecting protected paths', () => {
    const readOnlyCommands = [
      'cat tests/e2e/auth.e2e.test.ts',
      'grep -n expect tests/e2e/auth.e2e.test.ts',
      'rg "NoOlderOverwrite" tests/specs/',
      'wc -l tests/playwright.config.ts',
      'ls -la tests/e2e/',
      'git diff tests/specs/',
      'git log -n 5 -- tests/e2e/',
      'rg "a => b" tests/e2e/ 2>&1',
      'ls tests/specs/ 2>/dev/null',
      'node tests/e2e/run.ts --grep @smoke',
      'node tests/specs/check.ts',
    ]

    for (const command of readOnlyCommands) {
      expect(
        evaluatePreToolUse(
          {
            toolCall: { name: 'run_command', args: { CommandLine: command } },
            cwd: REPO_ROOT,
          },
          REPO_ROOT,
          PATTERNS,
        ),
        command,
      ).toEqual({ decision: 'allow' })
    }
  })

  it('allows mutating shell commands on unprotected paths and unknown tools', () => {
    expect(
      evaluatePreToolUse(
        {
          toolCall: { name: 'run_command', args: { CommandLine: "sed -i 's/a/b/' src/server/auth.ts" } },
          cwd: REPO_ROOT,
        },
        REPO_ROOT,
        PATTERNS,
      ),
    ).toEqual({ decision: 'allow' })

    expect(
      evaluatePreToolUse(
        {
          toolCall: { name: 'read_file', args: { Path: join(REPO_ROOT, 'tests/e2e/auth.e2e.test.ts') } },
          cwd: REPO_ROOT,
        },
        REPO_ROOT,
        PATTERNS,
      ),
    ).toEqual({ decision: 'allow' })
  })

  it('forces ask when git commit-like commands run with staged protected files and lists them', () => {
    const commitCommands = [
      'git commit -m "chore: update"',
      'git -c commit.gpgsign=false commit -m "chore: update"',
      'git -C . commit --amend --no-edit',
      'git commit-tree HEAD^{tree} -m "raw commit"',
      'git merge feature-branch',
      'git rebase main',
      'git cherry-pick abc1234',
      'echo ok && git commit -m "chained"',
    ]
    const staged = ['src/server/auth.ts', 'tests/e2e/auth.e2e.test.ts', 'tests/specs/sync/Sync.tla']

    for (const command of commitCommands) {
      const result = evaluatePreToolUse(
        {
          toolCall: { name: 'run_command', args: { CommandLine: command } },
          cwd: REPO_ROOT,
        },
        REPO_ROOT,
        PATTERNS,
        () => staged,
      )
      expect(result.decision, command).toBe('force_ask')
      expect(result.reason, command).toContain('tests/e2e/auth.e2e.test.ts')
      expect(result.reason, command).toContain('tests/specs/sync/Sync.tla')
      expect(result.reason, command).not.toContain('src/server/auth.ts')
    }
  })

  it('allows git commit-like commands when only unprotected files are staged', () => {
    const result = evaluatePreToolUse(
      {
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: normal change"' } },
        cwd: REPO_ROOT,
      },
      REPO_ROOT,
      PATTERNS,
      () => ['src/server/auth.ts', 'tests/unit/server/auth.test.ts'],
    )
    expect(result).toEqual({ decision: 'allow' })
  })

  it('inspects real staged files in cwd when handlePreToolUseInput sees git commit', () => {
    const repo = makeScratchRepo()
    repo.write('tests/e2e/login.e2e.test.ts', 'export {}\n')
    repo.git('add', 'tests/e2e/login.e2e.test.ts')

    expect(readStagedFiles(repo.root)).toEqual(['tests/e2e/login.e2e.test.ts'])

    const payload = JSON.stringify({
      toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "test: edit e2e"' } },
      cwd: repo.root,
    })
    const errors: string[] = []
    const result = handlePreToolUseInput(payload, (message) => errors.push(message))
    expect(result.decision).toBe('force_ask')
    expect(result.reason).toContain('tests/e2e/login.e2e.test.ts')
    expect(errors).toEqual([])
  })
})

describe('handlePreToolUseInput', () => {
  it('logs to stderr and returns allow on malformed JSON', () => {
    const errors: string[] = []
    const result = handlePreToolUseInput('{not valid json', (message) => errors.push(message))
    expect(result).toEqual({ decision: 'allow' })
    expect(errors.length).toBeGreaterThan(0)
  })

  it('returns force_ask for valid PreToolUse JSON targeting a contract file', () => {
    const payload = JSON.stringify({
      toolCall: {
        name: 'edit_file',
        args: { Path: join(REPO_ROOT, 'tests/specs/sync/Sync.tla') },
      },
      cwd: REPO_ROOT,
    })
    const errors: string[] = []
    const result = handlePreToolUseInput(payload, (message) => errors.push(message))
    expect(result).toEqual({ decision: 'force_ask', reason: CONTRACT_REASON })
    expect(errors).toEqual([])
  })
})
