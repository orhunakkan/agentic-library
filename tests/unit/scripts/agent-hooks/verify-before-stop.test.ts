import { describe, expect, it } from 'vitest'
import {
  type CommandOutput,
  type CommandRunner,
  evaluateStop,
  handleStopInput,
  parsePorcelainPaths,
  tailLines,
} from '../../../../scripts/agent-hooks/verify-before-stop.ts'

interface RecordedCall {
  command: string
  args: readonly string[]
  cwd: string
}

function createRunner(responses: Record<string, CommandOutput>): {
  runner: CommandRunner
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const runner: CommandRunner = (command, args, cwd) => {
    calls.push({ command, args, cwd })
    const key = [command, ...args].join(' ')
    const response = responses[key]
    if (!response) throw new Error(`Unexpected command: ${key}`)
    return response
  }
  return { runner, calls }
}

describe('parsePorcelainPaths', () => {
  it('parses modified, untracked, quoted, and renamed entries without losing leading status spaces', () => {
    const output = [
      ' M src/server/auth.ts',
      '?? tests/unit/new.test.ts',
      'R  docs/old.md -> src/renamed.ts',
      ' M "scripts/my script.ts"',
      '',
    ].join('\n')
    expect(parsePorcelainPaths(output)).toEqual([
      'src/server/auth.ts',
      'tests/unit/new.test.ts',
      'docs/old.md',
      'src/renamed.ts',
      'scripts/my script.ts',
    ])
  })
})

describe('tailLines', () => {
  it('keeps only the last 60 lines when output exceeds the limit', () => {
    const lines = Array.from({ length: 85 }, (_, i) => `line-${i + 1}`)
    const result = tailLines(`${lines.join('\n')}\n`, 60)
    const kept = result.split('\n')
    expect(kept).toHaveLength(60)
    expect(kept[0]).toBe('line-26')
    expect(kept[59]).toBe('line-85')
  })
})

describe('evaluateStop', () => {
  it('returns {} immediately without running commands when continuationActive is true', () => {
    const { runner, calls } = createRunner({})
    expect(evaluateStop({ continuationActive: true, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner)).toEqual(
      {},
    )
    expect(calls).toEqual([])
  })

  it('returns {} immediately when terminationReason is not NO_TOOL_CALL', () => {
    const { runner, calls } = createRunner({})
    expect(
      evaluateStop({ continuationActive: false, terminationReason: 'USER_CANCELED', cwd: '/repo' }, runner),
    ).toEqual({})
    expect(evaluateStop({ continuationActive: false, terminationReason: 'ERROR', cwd: '/repo' }, runner)).toEqual({})
    expect(calls).toEqual([])
  })

  it('returns {} for docs-only or clean working trees without running pnpm check', () => {
    const { runner, calls } = createRunner({
      'git status --porcelain': { exitCode: 0, output: ' M README.md\n?? docs/notes.md\n' },
    })
    expect(
      evaluateStop({ continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner),
    ).toEqual({})
    expect(calls).toEqual([{ command: 'git', args: ['status', '--porcelain'], cwd: '/repo' }])
  })

  it('runs only pnpm check when changed files are under tests/, scripts/, db/, or android/ (not src/)', () => {
    for (const statusLine of [
      ' M tests/unit/server/auth.test.ts\n',
      '?? scripts/agent-hooks/verify-before-stop.ts\n',
      'A  db/migrations/0099_test.sql\n',
      ' M android/app/build.gradle.kts\n',
    ]) {
      const { runner, calls } = createRunner({
        'git status --porcelain': { exitCode: 0, output: statusLine },
        'pnpm check': { exitCode: 0, output: 'ok' },
      })
      expect(
        evaluateStop({ continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner),
        statusLine,
      ).toEqual({})
      expect(calls, statusLine).toEqual([
        { command: 'git', args: ['status', '--porcelain'], cwd: '/repo' },
        { command: 'pnpm', args: ['check'], cwd: '/repo' },
      ])
    }
  })

  it('runs pnpm check then pnpm test:e2e:smoke when any changed file is under src/', () => {
    const { runner, calls } = createRunner({
      'git status --porcelain': { exitCode: 0, output: ' M src/client/app.tsx\n M tests/unit/app.test.ts\n' },
      'pnpm check': { exitCode: 0, output: 'check ok' },
      'pnpm test:e2e:smoke': { exitCode: 0, output: 'smoke ok' },
    })
    expect(
      evaluateStop({ continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner),
    ).toEqual({})
    expect(calls).toEqual([
      { command: 'git', args: ['status', '--porcelain'], cwd: '/repo' },
      { command: 'pnpm', args: ['check'], cwd: '/repo' },
      { command: 'pnpm', args: ['test:e2e:smoke'], cwd: '/repo' },
    ])
  })

  it('returns continue with output truncated to the last 60 lines when pnpm check fails', () => {
    const longOutput = Array.from({ length: 90 }, (_, i) => `err-${i + 1}`).join('\n')
    const { runner, calls } = createRunner({
      'git status --porcelain': { exitCode: 0, output: ' M src/server/auth.ts\n' },
      'pnpm check': { exitCode: 1, output: longOutput },
    })
    const result = evaluateStop({ continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner)
    expect(result.decision).toBe('continue')
    expect(result.reason).toContain('pnpm check failed:\n')
    expect(result.reason).toContain('err-31\n')
    expect(result.reason).toContain('err-90\n')
    expect(result.reason).not.toContain('err-30\n')
    expect(result.reason).toContain('Fix the application code (not the contract tests) before finishing.')
    expect(calls).toHaveLength(2)
  })

  it('returns continue naming pnpm test:e2e:smoke when smoke tests fail after pnpm check passes', () => {
    const longOutput = Array.from({ length: 75 }, (_, i) => `smoke-${i + 1}`).join('\n')
    const { runner } = createRunner({
      'git status --porcelain': { exitCode: 0, output: ' M src/server/auth.ts\n' },
      'pnpm check': { exitCode: 0, output: 'ok' },
      'pnpm test:e2e:smoke': { exitCode: 1, output: longOutput },
    })
    const result = evaluateStop({ continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/repo' }, runner)
    expect(result.decision).toBe('continue')
    expect(result.reason).toContain('pnpm test:e2e:smoke failed:\n')
    expect(result.reason).toContain('smoke-16\n')
    expect(result.reason).toContain('smoke-75\n')
    expect(result.reason).not.toContain('smoke-15\n')
    expect(result.reason).toContain('Fix the application code (not the contract tests) before finishing.')
  })

  it('fails open with {} when git status fails', () => {
    const errors: string[] = []
    const { runner } = createRunner({
      'git status --porcelain': { exitCode: 128, output: 'fatal: not a git repository' },
    })
    expect(
      evaluateStop(
        { continuationActive: false, terminationReason: 'NO_TOOL_CALL', cwd: '/not-a-repo' },
        runner,
        (message) => errors.push(message),
      ),
    ).toEqual({})
    expect(errors.length).toBeGreaterThan(0)
  })
})

describe('handleStopInput', () => {
  it('logs to stderr and fails open with {} on malformed JSON', () => {
    const errors: string[] = []
    const { runner } = createRunner({})
    expect(handleStopInput('{bad json', runner, (message) => errors.push(message))).toEqual({})
    expect(errors.length).toBeGreaterThan(0)
  })
})
