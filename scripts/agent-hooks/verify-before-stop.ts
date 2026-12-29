/**
 * Antigravity `Stop` hook that verifies the repository before an agent ends its turn.
 *
 * When a normal turn (`terminationReason === 'NO_TOOL_CALL'`) finishes with modified or
 * untracked code under `src/`, `scripts/`, `tests/`, `db/`, or `android/`, runs `pnpm check`
 * and (when `src/` changed) `pnpm test:e2e:smoke`. Failures return `{"decision":"continue",...}`
 * with the last 60 lines of combined output so the agent fixes the application code before stopping.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const CODE_PREFIXES = ['src/', 'scripts/', 'tests/', 'db/', 'android/'] as const
const MAX_OUTPUT_LINES = 60
const FALLBACK_REPO_ROOT = resolve(import.meta.dirname, '../..')

export interface StopInput {
  continuationActive?: boolean
  terminationReason?: string
  cwd?: string
}

export interface StopOutput {
  decision?: 'continue'
  reason?: string
}

export interface CommandOutput {
  exitCode: number
  output: string
}

export type CommandRunner = (command: string, args: readonly string[], cwd: string) => CommandOutput

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

function unquoteGitPath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/** Extracts changed or untracked repo-relative paths from `git status --porcelain` output. */
export function parsePorcelainPaths(output: string): string[] {
  const paths: string[] = []
  for (const rawLine of output.replaceAll('\r\n', '\n').split('\n')) {
    if (rawLine.length <= 3) continue
    const entry = rawLine.slice(3)
    const parts = entry.includes(' -> ') ? entry.split(' -> ') : [entry]
    for (const part of parts) {
      const normalized = unquoteGitPath(part).replaceAll('\\', '/')
      if (normalized) paths.push(normalized)
    }
  }
  return paths
}

/** Returns at most the last `maxLines` lines of combined command output. */
export function tailLines(output: string, maxLines = MAX_OUTPUT_LINES): string {
  const normalized = output.replaceAll('\r\n', '\n').replace(/\n+$/, '')
  if (!normalized) return ''
  return normalized.split('\n').slice(-maxLines).join('\n')
}

/** Runs a command synchronously and returns its exit code and combined stdout/stderr output. */
export function defaultCommandRunner(command: string, args: readonly string[], cwd: string): CommandOutput {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const chunks: string[] = []
  if (result.stdout) chunks.push(result.stdout)
  if (result.stderr) chunks.push(result.stderr)
  if (result.error) chunks.push(result.error.message)
  return {
    exitCode: result.status ?? 1,
    output: chunks.join('\n'),
  }
}

function failureResponse(commandLabel: string, output: string): StopOutput {
  const snippet = tailLines(output, MAX_OUTPUT_LINES)
  return {
    decision: 'continue',
    reason: `${commandLabel} failed:\n${snippet}\nFix the application code (not the contract tests) before finishing.`,
  }
}

/** Evaluates a parsed `Stop` hook payload using the provided command runner. */
export function evaluateStop(
  input: StopInput,
  runner: CommandRunner = defaultCommandRunner,
  logError: (message: string) => void = (message) => process.stderr.write(`${message}\n`),
): StopOutput {
  if (input.continuationActive === true) return {}
  if (input.terminationReason !== 'NO_TOOL_CALL') return {}

  const workDir = input.cwd ? resolve(input.cwd) : FALLBACK_REPO_ROOT
  const statusResult = runner('git', ['status', '--porcelain'], workDir)
  if (statusResult.exitCode !== 0) {
    logError(`verify-before-stop: git status failed (${tailLines(statusResult.output, 5)})`)
    return {}
  }

  const changedPaths = parsePorcelainPaths(statusResult.output)
  const hasCodeChange = changedPaths.some((filePath) => CODE_PREFIXES.some((prefix) => filePath.startsWith(prefix)))
  if (!hasCodeChange) return {}

  const checkResult = runner('pnpm', ['check'], workDir)
  if (checkResult.exitCode !== 0) {
    return failureResponse('pnpm check', checkResult.output)
  }

  const hasSrcChange = changedPaths.some((filePath) => filePath.startsWith('src/'))
  if (hasSrcChange) {
    const smokeResult = runner('pnpm', ['test:e2e:smoke'], workDir)
    if (smokeResult.exitCode !== 0) {
      return failureResponse('pnpm test:e2e:smoke', smokeResult.output)
    }
  }

  return {}
}

function parseStopPayload(raw: string): StopInput {
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed)) throw new Error('Stop payload is not a JSON object')
  return {
    continuationActive: typeof parsed.continuationActive === 'boolean' ? parsed.continuationActive : undefined,
    terminationReason: typeof parsed.terminationReason === 'string' ? parsed.terminationReason : undefined,
    cwd: typeof parsed.cwd === 'string' ? parsed.cwd : undefined,
  }
}

/** Parses raw stdin JSON and runs the stop verification checks, failing open on unexpected errors. */
export function handleStopInput(
  rawInput: string,
  runner: CommandRunner = defaultCommandRunner,
  logError: (message: string) => void = (message) => process.stderr.write(`${message}\n`),
): StopOutput {
  try {
    const payload = parseStopPayload(rawInput)
    return evaluateStop(payload, runner, logError)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logError(`verify-before-stop: failed open (${message})`)
    return {}
  }
}

if (import.meta.main) {
  let output: StopOutput = {}
  try {
    const rawInput = readFileSync(0, 'utf8')
    output = handleStopInput(rawInput)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`verify-before-stop: failed open (${message})\n`)
  }
  process.stdout.write(`${JSON.stringify(output)}\n`)
  process.exitCode = 0
}
