import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isProtectedPath,
  loadProtectedPaths,
  parseCodeowners,
} from '../../../../scripts/agent-hooks/protected-paths.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

describe('parseCodeowners', () => {
  it('extracts path patterns and ignores blank lines and comments', () => {
    const content = [
      '# Behavioural contracts',
      '',
      '  # Indented comment',
      '/tests/e2e/ @orhunakkan',
      '/tests/playwright.config.ts @orhunakkan @other',
      '/tests/specs/ @orhunakkan',
      '   ',
    ].join('\n')
    expect(parseCodeowners(content)).toEqual(['/tests/e2e/', '/tests/playwright.config.ts', '/tests/specs/'])
  })
})

describe('loadProtectedPaths', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('parses the repository .github/CODEOWNERS to the three contract patterns', () => {
    expect(loadProtectedPaths(REPO_ROOT)).toEqual(['/tests/e2e/', '/tests/playwright.config.ts', '/tests/specs/'])
  })

  it('loads patterns from a custom repo root', () => {
    const dir = mkdtempSync(join(tmpdir(), 'protected-paths-'))
    tempDirs.push(dir)
    mkdirSync(join(dir, '.github'), { recursive: true })
    writeFileSync(join(dir, '.github', 'CODEOWNERS'), '/contracts/ @owner\n', 'utf8')
    expect(loadProtectedPaths(dir)).toEqual(['/contracts/'])
  })
})

describe('isProtectedPath', () => {
  const patterns = loadProtectedPaths(REPO_ROOT)

  it('matches nested files inside tests/e2e/ and tests/specs/ for relative and absolute paths', () => {
    expect(isProtectedPath('tests/e2e/auth.e2e.test.ts', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests/e2e/support/stub-server.ts', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('./tests/e2e/run.ts', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath(join(REPO_ROOT, 'tests/e2e/support/global-setup.ts'), REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests/specs/sync/Sync.tla', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests/specs/sync/mutants.json', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath(join(REPO_ROOT, 'tests/specs/check.ts'), REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests/playwright.config.ts', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath(join(REPO_ROOT, 'tests/playwright.config.ts'), REPO_ROOT, patterns)).toBe(true)
  })

  it('matches the protected directory paths themselves and normalized traversal paths', () => {
    expect(isProtectedPath('tests/e2e', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests/specs/', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('src/../tests/e2e/auth.e2e.test.ts', REPO_ROOT, patterns)).toBe(true)
    expect(isProtectedPath('tests\\specs\\sync\\Sync.tla', REPO_ROOT, patterns)).toBe(true)
  })

  it('rejects unprotected paths, prefix collisions, empty inputs, and paths outside repoRoot', () => {
    expect(isProtectedPath('', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('   ', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('src/server/auth.ts', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('tests/unit/server/auth.test.ts', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('tests/e2e-other/auth.e2e.test.ts', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('tests/specs-backup/Sync.tla', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('tests/playwright.config.ts.bak', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('/tmp/tests/e2e/auth.e2e.test.ts', REPO_ROOT, patterns)).toBe(false)
    expect(isProtectedPath('../other-repo/tests/e2e/auth.e2e.test.ts', REPO_ROOT, patterns)).toBe(false)
  })
})
