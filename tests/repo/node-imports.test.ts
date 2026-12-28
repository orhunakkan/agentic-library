import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Node runs the scripts folder's .ts files itself, and the process that reads an article's HTML, with type stripping and no bundler: the `~/` alias and
 * extensionless relative paths resolve only under Vite and Vitest, so they fail at run time.
 * Every module they reach must import with a relative path that names its `.ts` file. Lingui's macros are
 * compiled away by its Vite plugin, and throw if Node runs them, so those modules can't import them either.
 */

const ROOT = resolve(import.meta.dirname, '../..')
const SPECIFIER =
  /(?:^|[\n;])\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

function runtimeImports(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  return [...code.matchAll(SPECIFIER)].filter((m) => !m[1]).map((m) => (m[2] ?? m[3]) as string)
}

function problemWith(specifier: string): string | null {
  if (specifier.startsWith('~/')) return 'uses the ~/ alias'
  if (specifier.startsWith('.') && !/\.(ts|tsx|json)$/.test(specifier)) return 'has no .ts extension'
  if (/^@lingui\/[\w-]+\/macro$/.test(specifier)) return 'imports a Lingui macro, which only Vite compiles'
  return null
}

/** Every file Node is started on: the scripts, the E2E and spec runners, and the child process `readPage` forks. */
function entries(): string[] {
  const scripts = readdirSync(join(ROOT, 'scripts'), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.ts$/.test(name) && !/\.test\.ts$/.test(name))
    .map((name) => join(ROOT, 'scripts', name))
  return [
    ...scripts,
    join(ROOT, 'src/server/articles/read-child.ts'),
    join(ROOT, 'tests/e2e/run.ts'),
    join(ROOT, 'tests/specs/check.ts'),
  ]
}

function nodeImportProblems(): string[] {
  const seen = new Set<string>()
  const problems: string[] = []
  const queue = entries()
  while (queue.length) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    for (const specifier of runtimeImports(readFileSync(file, 'utf8'))) {
      const problem = problemWith(specifier)
      if (problem) problems.push(`${relative(ROOT, file)}: '${specifier}' ${problem}`)
      else if (specifier.startsWith('.') && /\.tsx?$/.test(specifier)) {
        const target = resolve(dirname(file), specifier)
        if (existsSync(target)) queue.push(target)
      }
    }
  }
  return problems.sort()
}

describe('runtimeImports', () => {
  it('reads static, side-effect, re-export and dynamic imports, and skips type-only ones and comments', () => {
    const source = [
      "import { a } from './a.ts'",
      "import '@tanstack/react-start/server-only'",
      "import type { B } from '~/b'",
      'import {\n  c,\n  type D,\n} from "../c.ts"',
      "export { e } from './e.ts'",
      "export type { F } from './f'",
      "const g = await import('./g.ts')",
      "// import { h } from '~/h'",
    ].join('\n')
    expect(runtimeImports(source)).toEqual([
      './a.ts',
      '@tanstack/react-start/server-only',
      '../c.ts',
      './e.ts',
      './g.ts',
    ])
  })
})

describe('problemWith', () => {
  it('names the alias and a missing extension, and passes packages and .ts paths', () => {
    expect(problemWith('~/shared/x')).toBe('uses the ~/ alias')
    expect(problemWith('../shared/x')).toBe('has no .ts extension')
    expect(problemWith('../shared/x.ts')).toBeNull()
    expect(problemWith('node:fs')).toBeNull()
    expect(problemWith('@anthropic-ai/sdk')).toBeNull()
  })

  it('names a Lingui macro, and passes Lingui itself', () => {
    expect(problemWith('@lingui/core/macro')).toBe('imports a Lingui macro, which only Vite compiles')
    expect(problemWith('@lingui/react/macro')).toBe('imports a Lingui macro, which only Vite compiles')
    expect(problemWith('@lingui/core')).toBeNull()
  })
})

describe('modules Node runs from source', () => {
  it('import only with relative .ts paths', () => {
    expect(nodeImportProblems()).toEqual([])
  })
})
