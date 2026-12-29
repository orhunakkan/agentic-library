/**
 * Parses `.github/CODEOWNERS` as the single source of truth for protected contract paths
 * and checks whether candidate file paths resolve inside any of those patterns.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

/** Extracts the leading path patterns from `.github/CODEOWNERS` text. */
export function parseCodeowners(content: string): string[] {
  const patterns: string[] = []
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const [pattern] = line.split(/\s+/)
    if (pattern) patterns.push(pattern)
  }
  return patterns
}

/** Loads protected contract path patterns from `<repoRoot>/.github/CODEOWNERS`. */
export function loadProtectedPaths(repoRoot: string): string[] {
  const codeownersPath = join(repoRoot, '.github', 'CODEOWNERS')
  return parseCodeowners(readFileSync(codeownersPath, 'utf8'))
}

/** Walks up from `startDir` to locate the directory containing `.github/CODEOWNERS`. */
export function findRepoRoot(startDir: string | undefined, fallbackRoot: string): string {
  if (!startDir) return fallbackRoot
  let current = resolve(startDir)
  while (true) {
    if (existsSync(join(current, '.github', 'CODEOWNERS'))) return current
    const parent = dirname(current)
    if (parent === current) return fallbackRoot
    current = parent
  }
}

/**
 * Checks whether `filePath` (relative to `repoRoot` or absolute) falls within any
 * `.github/CODEOWNERS` pattern in `patterns`.
 */
export function isProtectedPath(filePath: string, repoRoot: string, patterns: readonly string[]): boolean {
  const trimmed = filePath.trim()
  if (!trimmed) return false

  const normalizedInput = trimmed.replaceAll('\\', '/')
  const resolvedRoot = resolve(repoRoot)
  const resolvedTarget = resolve(resolvedRoot, normalizedInput)
  const rel = relative(resolvedRoot, resolvedTarget).replaceAll('\\', '/')
  if (!rel || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return false

  for (const pattern of patterns) {
    const cleaned = pattern.replace(/^\/+/, '').replace(/\/+$/, '')
    if (!cleaned) continue
    if (rel === cleaned || rel.startsWith(`${cleaned}/`)) return true
  }
  return false
}
