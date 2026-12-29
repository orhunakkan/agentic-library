/**
 * Gates changes to protected contract paths (`.github/CODEOWNERS`: `/tests/e2e/`,
 * `/tests/playwright.config.ts`, `/tests/specs/`) by requiring a `Contract-change: <reason>`
 * commit trailer.
 *
 *   node scripts/ci/contract-changes.ts --commit-msg <file>
 *     Checks staged files in the working tree against the commit message in `<file>`
 *     (used by `.githooks/commit-msg`).
 *
 *   node scripts/ci/contract-changes.ts [--range <base>..<head>]
 *     Checks every commit in the range touching protected paths (or resolves the range from
 *     CI environment variables `EVENT_NAME`, `BEFORE`, `SHA`, `PR_BASE`, `PR_HEAD`, checking
 *     the tip commit when `BEFORE` is all zeros on a new branch). Appends a markdown summary
 *     table to `GITHUB_STEP_SUMMARY` when set.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { findRepoRoot, isProtectedPath, loadProtectedPaths } from '../agent-hooks/protected-paths.ts'

export const CONTRACT_CHANGE_TRAILER = 'Contract-change'

const TRAILER_LINE = /^Contract-change:\s+(\S.*)$/i
const GIT_SCISSORS = /^# -+ >8 -+$/
const ALL_ZEROS = /^0+$/
const FALLBACK_REPO_ROOT = resolve(import.meta.dirname, '../..')

export type RangeTarget =
  | { kind: 'range'; base: string; head: string }
  | { kind: 'single'; commit: string }
  | { kind: 'empty' }

export interface ProtectedCommitEntry {
  sha: string
  shortSha: string
  subject: string
  files: string[]
  trailers: string[]
}

export interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

/** Extracts non-empty `Contract-change: <reason>` trailer values from a commit message. */
export function extractContractChangeTrailers(message: string): string[] {
  const trailers: string[] = []
  for (const rawLine of message.split(/\r?\n/)) {
    if (GIT_SCISSORS.test(rawLine)) break
    const match = TRAILER_LINE.exec(rawLine)
    if (match?.[1]) trailers.push(match[1].trim())
  }
  return trailers
}

function fromEndpoints(base: string | undefined, head: string | undefined): RangeTarget {
  const cleanBase = base?.trim() ?? ''
  const cleanHead = head?.trim() || 'HEAD'
  if (!cleanBase || ALL_ZEROS.test(cleanBase)) return { kind: 'single', commit: cleanHead }
  if (cleanBase === cleanHead) return { kind: 'empty' }
  return { kind: 'range', base: cleanBase, head: cleanHead }
}

/** Resolves which commits to inspect from `--range` or CI event environment variables. */
export function resolveRangeTarget(
  rangeArg: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): RangeTarget {
  if (rangeArg !== undefined) {
    const trimmed = rangeArg.trim()
    if (!trimmed) return { kind: 'single', commit: 'HEAD' }
    if (trimmed.includes('..')) {
      const [base, head] = trimmed.split('..')
      return fromEndpoints(base, head)
    }
    return { kind: 'range', base: trimmed, head: 'HEAD' }
  }

  const eventName = env.EVENT_NAME?.trim() ?? ''
  const sha = env.SHA?.trim() || 'HEAD'
  if (eventName === 'pull_request') {
    const prBase = env.PR_BASE?.trim()
    const prHead = env.PR_HEAD?.trim() || sha
    return fromEndpoints(prBase, prHead)
  }
  if (eventName === 'push') {
    return fromEndpoints(env.BEFORE, sha)
  }
  return { kind: 'single', commit: sha }
}

function escapeCell(text: string): string {
  return text.replaceAll('|', '\\|').replace(/\r?\n/g, ' ')
}

/** Formats a markdown summary table of commits touching protected contract paths. */
export function formatSummary(entries: readonly ProtectedCommitEntry[]): string {
  const heading = '#### Contract changes'
  if (entries.length === 0) return `${heading}\n\nNo protected contract paths changed.\n`

  const lines = [
    heading,
    '',
    '| Commit | Protected files | Contract-change trailer | Status |',
    '| --- | --- | --- | --- |',
  ]
  for (const entry of entries) {
    const files = entry.files.map((filePath) => `\`${escapeCell(filePath)}\``).join(', ')
    const trailerText =
      entry.trailers.length > 0 ? entry.trailers.map((reason) => escapeCell(reason)).join('; ') : '*(missing)*'
    const status = entry.trailers.length > 0 ? 'Pass' : 'Fail'
    lines.push(`| \`${entry.shortSha}\` | ${files} | ${trailerText} | ${status} |`)
  }

  const missingCount = entries.filter((entry) => entry.trailers.length === 0).length
  if (missingCount > 0) {
    lines.push(
      '',
      `**Fails.** ${missingCount} commit(s) modified protected contract paths without a \`${CONTRACT_CHANGE_TRAILER}: <reason>\` trailer.`,
    )
  }
  return `${lines.join('\n')}\n`
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  })
}

function gitTopLevel(cwd: string): string {
  try {
    return git(['rev-parse', '--show-toplevel'], cwd).trim() || resolve(cwd)
  } catch {
    return resolve(cwd)
  }
}

function stagedFilesIn(cwd: string): string[] {
  return git(['diff', '--cached', '--name-only', '-z'], cwd)
    .split('\0')
    .filter((filePath) => filePath.length > 0)
}

function commitsIn(target: RangeTarget, cwd: string): string[] {
  if (target.kind === 'empty') return []
  if (target.kind === 'single') {
    const resolved = git(['rev-parse', target.commit], cwd).trim()
    return resolved ? [resolved] : []
  }
  return git(['rev-list', '--reverse', `${target.base}..${target.head}`], cwd)
    .split('\n')
    .map((sha) => sha.trim())
    .filter((sha) => sha.length > 0)
}

function commitTouchedFiles(sha: string, cwd: string): string[] {
  return git(['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '-c', '-z', sha], cwd)
    .split('\0')
    .filter((filePath) => filePath.length > 0)
}

function inspectCommit(sha: string, repoRoot: string, patterns: readonly string[]): ProtectedCommitEntry | null {
  const protectedFiles = commitTouchedFiles(sha, repoRoot).filter((filePath) =>
    isProtectedPath(filePath, repoRoot, patterns),
  )
  if (protectedFiles.length === 0) return null

  const message = git(['log', '-1', '--format=%B', sha], repoRoot)
  const subject = git(['log', '-1', '--format=%s', sha], repoRoot).trim()
  return {
    sha,
    shortSha: sha.slice(0, 7),
    subject,
    files: protectedFiles,
    trailers: extractContractChangeTrailers(message),
  }
}

function checkCommitMessage(commitMsgFile: string, cwd: string): RunResult {
  const repoRoot = gitTopLevel(cwd)
  const patterns = loadProtectedPaths(findRepoRoot(repoRoot, FALLBACK_REPO_ROOT))
  const protectedStaged = stagedFilesIn(repoRoot).filter((filePath) => isProtectedPath(filePath, repoRoot, patterns))
  if (protectedStaged.length === 0) return { exitCode: 0, stdout: '', stderr: '' }

  const message = readFileSync(resolve(cwd, commitMsgFile), 'utf8')
  const trailers = extractContractChangeTrailers(message)
  if (trailers.length > 0) return { exitCode: 0, stdout: '', stderr: '' }

  const fileList = protectedStaged.map((filePath) => `  - ${filePath}`).join('\n')
  const stderr = [
    `commit-msg: refusing commit touching protected contract path(s) without a \`${CONTRACT_CHANGE_TRAILER}: <reason>\` trailer:`,
    fileList,
    '',
    'Paths listed in .github/CODEOWNERS are behavioural contracts (AGENTS.md).',
    'Add a trailer explaining why the contract itself changed, for example:',
    `  ${CONTRACT_CHANGE_TRAILER}: Update login selector after form redesign`,
    '',
  ].join('\n')
  return { exitCode: 1, stdout: '', stderr }
}

function checkRange(
  rangeArg: string | undefined,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): RunResult {
  const repoRoot = gitTopLevel(cwd)
  const patterns = loadProtectedPaths(findRepoRoot(repoRoot, FALLBACK_REPO_ROOT))
  const target = resolveRangeTarget(rangeArg, env)
  const entries: ProtectedCommitEntry[] = []
  for (const sha of commitsIn(target, repoRoot)) {
    const entry = inspectCommit(sha, repoRoot, patterns)
    if (entry) entries.push(entry)
  }

  const summary = formatSummary(entries)
  const summaryPath = env.GITHUB_STEP_SUMMARY?.trim()
  if (summaryPath) appendFileSync(summaryPath, summary, 'utf8')

  const hasFailure = entries.some((entry) => entry.trailers.length === 0)
  return { exitCode: hasFailure ? 1 : 0, stdout: summary, stderr: '' }
}

/** Runs the contract-changes check for the given CLI arguments, working directory, and environment. */
export function run(
  args: string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): RunResult {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      'commit-msg': { type: 'string' },
      range: { type: 'string' },
    },
  })

  if (values['commit-msg']) return checkCommitMessage(values['commit-msg'], cwd)
  return checkRange(values.range, cwd, env)
}

if (import.meta.main) {
  try {
    const result = run(process.argv.slice(2), process.cwd(), process.env)
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exitCode = result.exitCode
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`contract-changes: ${message}\n`)
    process.exitCode = 1
  }
}
