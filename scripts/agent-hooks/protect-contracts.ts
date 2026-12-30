/**
 * Antigravity `PreToolUse` hook that guards behavioural contract files (`tests/e2e/`,
 * `tests/playwright.config.ts`, `tests/specs/` — sourced from `.github/CODEOWNERS`) from
 * unapproved mid-session edits and commits.
 *
 * File-writing tool calls, mutating `run_command` invocations targeting a protected path,
 * and commit-creating git commands (`commit`, `commit-tree`, `merge`, `rebase`,
 * `cherry-pick`) with staged protected paths emit `force_ask` so the user must explicitly
 * approve the change.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isObject } from '../../src/shared/lib/json-shape.ts'
import { findRepoRoot, isProtectedPath, loadProtectedPaths } from './protected-paths.ts'

export const CONTRACT_REASON =
  'tests/e2e/ and tests/specs/ are behavioural contracts (AGENTS.md). Approve only if the test contract itself is wrong, never to make a failing change pass.'

const FILE_WRITING_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
])

const MUTATING_SHELL_PATTERNS: readonly RegExp[] = [
  /\bsed\b[^|;&\n]*?(?:\s-i\b|\s-i['".]|\s--in-place\b)/,
  /\bperl\b[^|;&\n]*?\s-[a-zA-Z]*i/,
  /(?:^|[\s;&|(`])tee(?:\s|$)/,
  /(?<![=-])>>?(?!&\d)(?!\s*\/dev\/null\b)/,
  /(?:^|[\s;&|(`])mv\s/,
  /(?:^|[\s;&|(`])cp\s/,
  /(?:^|[\s;&|(`])rm\s/,
  /\bgit\s+checkout\b[^|;&\n]*\s--(?:\s|$)/,
  /\bgit\s+restore\b/,
  /\bgit\s+apply\b/,
  /(?:^|[\s;&|(`])patch(?:\s|<|$)/,
  /(?:^|[\s;&|(`])truncate\s/,
  /\bnode\b[^|;&\n]*\s(?:-e|--eval)\b/,
  /\bpython3?\b[^|;&\n]*\s-c\b/,
]

const COMMIT_COMMAND_PATTERN =
  /(?:^|[\s;&|(`])git(?:\s+(?:-[A-Za-z](?:\s+\S+)?|--[a-z-]+(?:=\S+)?))*\s+(?:commit-tree|commit|merge|rebase|cherry-pick)(?:\s|$|[;&|)])/

const FALLBACK_REPO_ROOT = resolve(import.meta.dirname, '../..')

export interface PreToolUseInput {
  toolCall?: {
    name?: string
    args?: Record<string, unknown>
  }
  cwd?: string
}

export interface PreToolUseOutput {
  decision: 'allow' | 'force_ask'
  reason?: string
}

export type StagedFilesReader = (cwd: string) => string[]

function stringArg(args: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

function isMutatingShellCommand(commandLine: string): boolean {
  return MUTATING_SHELL_PATTERNS.some((pattern) => pattern.test(commandLine))
}

function isCommitShellCommand(commandLine: string): boolean {
  return COMMIT_COMMAND_PATTERN.test(commandLine)
}

/** Lists repository-relative staged file paths in `cwd`, returning an empty list if git fails. */
export function readStagedFiles(cwd: string): string[] {
  const result = spawnSync('git', ['diff', '--cached', '--name-only', '-z'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status !== 0 || !result.stdout) return []
  return result.stdout.split('\0').filter((filePath) => filePath.length > 0)
}

function extractCommandTokens(commandLine: string): string[] {
  const tokens: string[] = []
  for (const match of commandLine.matchAll(/"([^"]+)"|'([^']+)'/g)) {
    const quoted = match[1] ?? match[2]
    if (quoted) tokens.push(quoted)
  }
  for (const part of commandLine.split(/[\s'"`=<>;|&(),]+/)) {
    if (part) tokens.push(part)
  }
  return tokens
}

function findProtectedCommandPath(
  commandLine: string,
  effectiveCwd: string,
  repoRoot: string,
  patterns: readonly string[],
): string | null {
  for (const token of extractCommandTokens(commandLine)) {
    if (token.startsWith('-')) continue
    const candidate = resolve(effectiveCwd, token.replaceAll('\\', '/'))
    if (isProtectedPath(candidate, repoRoot, patterns)) return token
  }
  return null
}

function evaluateRunCommand(
  args: Record<string, unknown>,
  effectiveCwd: string,
  repoRoot: string,
  patterns: readonly string[],
  getStagedFiles: StagedFilesReader,
): PreToolUseOutput {
  const commandLine = stringArg(args, ['CommandLine', 'command'])
  if (!commandLine) return { decision: 'allow' }

  if (isMutatingShellCommand(commandLine)) {
    const matchedPath = findProtectedCommandPath(commandLine, effectiveCwd, repoRoot, patterns)
    if (matchedPath) {
      return {
        decision: 'force_ask',
        reason: `Command targets protected contract path "${matchedPath}". ${CONTRACT_REASON}`,
      }
    }
  }

  if (isCommitShellCommand(commandLine)) {
    const stagedProtected = getStagedFiles(effectiveCwd).filter((filePath) =>
      isProtectedPath(filePath, repoRoot, patterns),
    )
    if (stagedProtected.length > 0) {
      return {
        decision: 'force_ask',
        reason: `Staged commit includes protected contract path(s): ${stagedProtected.join(', ')}. ${CONTRACT_REASON}`,
      }
    }
  }

  return { decision: 'allow' }
}

/** Decides whether a parsed `PreToolUse` hook payload should be allowed or require explicit user approval. */
export function evaluatePreToolUse(
  input: PreToolUseInput,
  repoRoot: string,
  patterns: readonly string[],
  getStagedFiles: StagedFilesReader = readStagedFiles,
): PreToolUseOutput {
  const toolName = input.toolCall?.name
  const args = input.toolCall?.args
  if (!toolName || !args) return { decision: 'allow' }

  const effectiveCwd = input.cwd ? resolve(input.cwd) : repoRoot

  if (FILE_WRITING_TOOLS.has(toolName)) {
    const targetPath = stringArg(args, ['Path', 'TargetFile', 'AbsolutePath'])
    if (!targetPath) return { decision: 'allow' }
    const candidate = resolve(effectiveCwd, targetPath.replaceAll('\\', '/'))
    return isProtectedPath(candidate, repoRoot, patterns)
      ? { decision: 'force_ask', reason: CONTRACT_REASON }
      : { decision: 'allow' }
  }

  if (toolName === 'run_command') {
    return evaluateRunCommand(args, effectiveCwd, repoRoot, patterns, getStagedFiles)
  }

  return { decision: 'allow' }
}

function parsePreToolUsePayload(raw: string): PreToolUseInput {
  const parsed: unknown = JSON.parse(raw)
  if (!isObject(parsed)) throw new Error('PreToolUse payload is not a JSON object')

  const toolCallValue = parsed.toolCall
  const toolCall: PreToolUseInput['toolCall'] = isObject(toolCallValue)
    ? {
        name: typeof toolCallValue.name === 'string' ? toolCallValue.name : undefined,
        args: isObject(toolCallValue.args) ? toolCallValue.args : undefined,
      }
    : undefined

  return {
    toolCall,
    cwd: typeof parsed.cwd === 'string' ? parsed.cwd : undefined,
  }
}

/** Parses raw stdin JSON and evaluates it, failing open on errors while logging diagnostics to stderr. */
export function handlePreToolUseInput(
  rawInput: string,
  logError: (message: string) => void = (message) => process.stderr.write(`${message}\n`),
): PreToolUseOutput {
  try {
    const payload = parsePreToolUsePayload(rawInput)
    const repoRoot = findRepoRoot(payload.cwd, FALLBACK_REPO_ROOT)
    const patterns = loadProtectedPaths(repoRoot)
    return evaluatePreToolUse(payload, repoRoot, patterns)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logError(`protect-contracts: failed open (${message})`)
    return { decision: 'allow' }
  }
}

if (import.meta.main) {
  let output: PreToolUseOutput = { decision: 'allow' }
  try {
    const rawInput = readFileSync(0, 'utf8')
    output = handlePreToolUseInput(rawInput)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`protect-contracts: failed open (${message})\n`)
  }
  process.stdout.write(`${JSON.stringify(output)}\n`)
  process.exitCode = 0
}
