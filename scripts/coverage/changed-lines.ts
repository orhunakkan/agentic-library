/**
 * Changed-line coverage: what share of the .ts and .tsx lines a change adds or edits some test ran, judged on every
 * suite's lcov.info at once, so a line counts as covered when any suite ran it.
 *
 *   node scripts/coverage/changed-lines.ts --range <base..head> [--label <name>] [--advisory] <lcov.info>...
 *
 * The gate exits 1 when under THRESHOLD percent of the measurable changed lines are covered, unless a commit in the
 * range carries a `Coverage-exception: <reason>` trailer, which turns the failure into a warning. A line counts only
 * when some report lists it: lines in files no suite measures, and lines lcov doesn't list, are left out. With
 * --advisory it only reports, for the per-suite summaries in CI, and never fails.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

export type LineHits = Map<string, Map<number, number>>
export type ChangedLines = Map<string, Set<number>>

/** A change, as the commits reachable from `head` and not from `base`. */
export interface Range {
  base: string
  head: string
}

export interface ChangedCoverage {
  covered: number
  total: number
  uncovered: Map<string, number[]>
}

/** The share of measurable changed lines, in percent, that tests must run. */
export const THRESHOLD = 80
const TRAILER = 'Coverage-exception'
const NO_COMMIT = /^0+$/

export function repoPath(path: string, root: string): string {
  const normalized = path.replaceAll('\\', '/')
  const base = root.replaceAll('\\', '/').replace(/\/$/, '')
  if (normalized.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return normalized.slice(base.length + 1)
  return normalized.replace(/^\.\//, '')
}

export function parseLcov(text: string, root: string): LineHits {
  const files: LineHits = new Map()
  let current: Map<number, number> | undefined
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('SF:')) {
      current = new Map()
      files.set(repoPath(line.slice(3), root), current)
    } else if (line.startsWith('DA:') && current) {
      const [lineNumber, hits] = line.slice(3).split(',')
      current.set(Number(lineNumber), Number(hits))
    } else if (line === 'end_of_record') {
      current = undefined
    }
  }
  return files
}

/** One report from several suites' reports: each line any of them lists, with the hits they give it added up. */
export function mergeHits(reports: readonly LineHits[]): LineHits {
  const merged: LineHits = new Map()
  for (const report of reports) {
    for (const [file, lines] of report) {
      const mergedLines = merged.get(file) ?? new Map<number, number>()
      merged.set(file, mergedLines)
      for (const [line, hits] of lines) mergedLines.set(line, (mergedLines.get(line) ?? 0) + hits)
    }
  }
  return merged
}

export function parseDiff(text: string): ChangedLines {
  const files: ChangedLines = new Map()
  let current: Set<number> | undefined
  for (const line of text.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4).trim()
      if (path === '/dev/null') {
        current = undefined
      } else {
        current = new Set()
        files.set(path.replace(/^b\//, ''), current)
      }
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && current) {
      const start = Number(hunk[1])
      const count = hunk[2] === undefined ? 1 : Number(hunk[2])
      for (let n = start; n < start + count; n++) current.add(n)
    }
  }
  return files
}

export function changedCoverage(hits: LineHits, changed: ChangedLines): ChangedCoverage {
  const result: ChangedCoverage = { covered: 0, total: 0, uncovered: new Map() }
  for (const [file, lines] of changed) {
    const fileHits = hits.get(file)
    if (!fileHits) continue
    const missed: number[] = []
    for (const line of [...lines].sort((a, b) => a - b)) {
      const count = fileHits.get(line)
      if (count === undefined) continue
      result.total++
      if (count > 0) result.covered++
      else missed.push(line)
    }
    if (missed.length > 0) result.uncovered.set(file, missed)
  }
  return result
}

export function lineRanges(lines: number[]): string[] {
  const ranges: [number, number][] = []
  for (const line of lines) {
    const last = ranges.at(-1)
    if (last && line === last[1] + 1) last[1] = line
    else ranges.push([line, line])
  }
  return ranges.map(([start, end]) => (start === end ? `${start}` : `${start}-${end}`))
}

/** The range in `base..head`, or none when there is no base commit: a first push, or no range given. */
export function resolveRange(range: string | undefined): Range | undefined {
  const [base, head] = (range ?? '').split('..')
  if (!base || NO_COMMIT.test(base)) return undefined
  return { base, head: head || 'HEAD' }
}

export type Verdict = 'pass' | 'fail' | 'excepted'

const isUnderThreshold = (result: ChangedCoverage) => result.covered * 100 < THRESHOLD * result.total

/** Whether a change passes: at or over THRESHOLD, or with nothing to measure, or let through by an exception. */
export function verdictOf(result: ChangedCoverage, exceptions: readonly string[]): Verdict {
  if (!isUnderThreshold(result)) return 'pass'
  return exceptions.length > 0 ? 'excepted' : 'fail'
}

const reportHeading = (label: string) => `#### Changed lines covered (${label})`

const VERDICT_TEXT: Record<Verdict | 'advisory', string> = {
  advisory: 'Advisory: the gate judges every suite together.',
  pass: `At or over the ${THRESHOLD}% threshold.`,
  fail: `That's under the ${THRESHOLD}% threshold.`,
  excepted: `That's under the ${THRESHOLD}% threshold.`,
}

export function formatReport(
  label: string,
  result: ChangedCoverage,
  verdict: Verdict | 'advisory',
  exceptions: readonly string[] = [],
): string {
  const heading = reportHeading(label)
  if (result.total === 0) return `${heading}\n\nNo measurable lines changed.\n`
  /** Rounded down, so a change just under the threshold never shows as on it. */
  const percent = (Math.floor((result.covered / result.total) * 1000) / 10).toFixed(1)
  const lines = [heading, '', `**${percent}%** (${result.covered} of ${result.total} lines). ${VERDICT_TEXT[verdict]}`]
  if (result.uncovered.size > 0) {
    lines.push('', 'Uncovered:', '')
    for (const [file, missed] of result.uncovered) {
      for (const range of lineRanges(missed)) lines.push(`- \`${file}:${range}\``)
    }
  }
  if (verdict === 'fail')
    lines.push(
      '',
      `**Fails.** Test the lines above. If they can't run under test, say why in a \`${TRAILER}: <reason>\` trailer on a commit in the range.`,
    )
  if (verdict === 'excepted') {
    lines.push('', `**Warning:** let through by a \`${TRAILER}\` trailer:`)
    for (const reason of exceptions) lines.push('', `> ${reason}`)
  }
  return `${lines.join('\n')}\n`
}

const git = (args: string[], cwd: string) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })

/**
 * The lines that `range` adds or changes in the .ts and .tsx files of the repo at `cwd`, from the merge base, so what
 * `base` gained after the change branched off isn't counted. Each extension needs its own pathspec: `*.ts` doesn't
 * match `.tsx`. Throws when git can't diff the range.
 */
export function changedLinesIn(range: Range, cwd: string): ChangedLines {
  const diffRange = `${range.base}...${range.head}`
  return parseDiff(git(['diff', '--unified=0', '--no-color', '--no-renames', diffRange, '--', '*.ts', '*.tsx'], cwd))
}

/** The reason in each `Coverage-exception:` trailer on the commits in `range`, whatever the key's case. */
export function exceptionsIn(range: Range, cwd: string): string[] {
  const format = `--format=%(trailers:key=${TRAILER},valueonly,unfold)`
  return git(['log', format, `${range.base}..${range.head}`], cwd)
    .split('\n')
    .map((reason) => reason.trim())
    .filter(Boolean)
}

export interface RunResult {
  output: string
  exitCode: number
}

/** The command line, with its arguments and the repo it runs in, as the report to print and the exit code. */
export function run(args: string[], cwd: string): RunResult {
  const { values, positionals: reports } = parseArgs({
    args,
    allowPositionals: true,
    options: { range: { type: 'string' }, label: { type: 'string' }, advisory: { type: 'boolean', default: false } },
  })
  const advisory = values.advisory
  const label = values.label ?? reports.join(' + ')
  const end = (message: string, failed: boolean): RunResult => ({
    output: `${reportHeading(label)}\n\n${message}\n`,
    exitCode: failed && !advisory ? 1 : 0,
  })

  if (reports.length === 0) return end('No report given: pass the lcov.info of each suite.', true)
  const missing = reports.filter((path) => !existsSync(resolve(cwd, path)))
  if (missing.length > 0)
    return end(`No report: ${missing.map((path) => `\`${path}\``).join(', ')} is missing. Run its suite first.`, true)

  const range = resolveRange(values.range)
  if (!range)
    return end('No base commit to compare with (a first push, or no range given), so nothing to judge.', false)
  let changed: ChangedLines
  try {
    changed = changedLinesIn(range, cwd)
  } catch {
    return end(
      `git could not diff \`${range.base}...${range.head}\` (is the base commit fetched?), so nothing to judge.`,
      false,
    )
  }

  const hits = mergeHits(reports.map((path) => parseLcov(readFileSync(resolve(cwd, path), 'utf8'), cwd)))
  const result = changedCoverage(hits, changed)
  if (advisory) return { output: formatReport(label, result, 'advisory'), exitCode: 0 }
  const exceptions = isUnderThreshold(result) ? exceptionsIn(range, cwd) : []
  const verdict = verdictOf(result, exceptions)
  return { output: formatReport(label, result, verdict, exceptions), exitCode: verdict === 'fail' ? 1 : 0 }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  try {
    const { output, exitCode } = run(args, process.cwd())
    process.stdout.write(output)
    process.exitCode = exitCode
  } catch (error) {
    process.stdout.write(`Changed-lines report failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = args.includes('--advisory') ? 0 : 1
  }
}
