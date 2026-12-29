import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_REASON,
  evaluatePreToolUse,
  handlePreToolUseInput,
} from '../../../../scripts/agent-hooks/protect-contracts.ts'
import { loadProtectedPaths } from '../../../../scripts/agent-hooks/protected-paths.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const PATTERNS = loadProtectedPaths(REPO_ROOT)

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
