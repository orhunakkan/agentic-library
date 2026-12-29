/**
 * Gates changes to protected contract paths (`.github/CODEOWNERS`: `/tests/e2e/`,
 * `/tests/playwright.config.ts`, `/tests/specs/`) by requiring a `Contract-change: <reason>`
 * commit trailer.
 *
 *   node scripts/ci/contract-changes.ts --commit-msg <file>
 *     Checks staged files in the working tree against the commit message in `<file>`
 *     (used by `.githooks/commit-msg`).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { findRepoRoot, isProtectedPath, loadProtectedPaths } from '../agent-hooks/protected-paths.ts'

export const CONTRACT_CHANGE_TRAILER = 'Contract-change'

const TRAILER_LINE = /^Contract-change:\s+(\S.*)$/i
const GIT_SCISSORS = /^# -+ >8 -+$/
const FALLBACK_REPO_ROOT = resolve(import.meta.dirname, '../..')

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
    `Add a trailer explaining why the contract itself changed, for example:`,
    `  ${CONTRACT_CHANGE_TRAILER}: Update login selector after form redesign`,
    '',
  ].join('\n')
  return { exitCode: 1, stdout: '', stderr }
}

/** Runs the contract-changes check for the given CLI arguments and working directory. */
export function run(args: string[], cwd: string): RunResult {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      'commit-msg': { type: 'string' },
    },
  })

  if (values['commit-msg']) return checkCommitMessage(values['commit-msg'], cwd)

  return {
    exitCode: 2,
    stdout: '',
    stderr: 'Usage: node scripts/ci/contract-changes.ts --commit-msg <file>\n',
  }
}

if (import.meta.main) {
  try {
    const result = run(process.argv.slice(2), process.cwd())
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exitCode = result.exitCode
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`contract-changes: ${message}\n`)
    process.exitCode = 1
  }
}
