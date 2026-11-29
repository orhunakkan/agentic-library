import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  changedCoverage,
  changedLinesIn,
  exceptionsIn,
  formatReport,
  lineRanges,
  mergeHits,
  parseDiff,
  parseLcov,
  repoPath,
  resolveRange,
  run,
  verdictOf,
} from '../../../../scripts/coverage/changed-lines.ts'

const LCOV = `TN:
SF:/repo/src/shared/a.ts
FN:1,a
DA:1,1
DA:2,1
DA:3,0
DA:5,0
DA:6,0
end_of_record
TN:
SF:C:\\Repo\\src\\shared\\b.ts
DA:10,4
end_of_record
`

const DIFF = `diff --git a/src/shared/a.ts b/src/shared/a.ts
index 1111111..2222222 100644
--- a/src/shared/a.ts
+++ b/src/shared/a.ts
@@ -1,0 +2,2 @@ export function a() {
+  if (x) return 1
+  return 2
@@ -9 +5 @@ export function b() {
-  old
+  new
@@ -12,3 +7,0 @@
-  gone
-  gone
-  gone
diff --git a/src/shared/removed.ts b/src/shared/removed.ts
deleted file mode 100644
--- a/src/shared/removed.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const x = 1
-export const y = 2
diff --git a/src/shared/c.ts b/src/shared/c.ts
new file mode 100644
--- /dev/null
+++ b/src/shared/c.ts
@@ -0,0 +1,3 @@
+export const c = 1
`

describe('repoPath', () => {
  it('makes absolute paths repo-relative, whatever the slashes and drive-letter case', () => {
    expect(repoPath('/repo/src/a.ts', '/repo')).toBe('src/a.ts')
    expect(repoPath('C:\\Repo\\src\\a.ts', 'c:\\repo')).toBe('src/a.ts')
    expect(repoPath('./src/a.ts', '/elsewhere')).toBe('src/a.ts')
  })
})

describe('parseLcov', () => {
  it('reads the executable lines and their hit counts per file', () => {
    const hits = parseLcov(LCOV, '/repo')
    expect([...(hits.get('src/shared/a.ts') ?? [])]).toEqual([
      [1, 1],
      [2, 1],
      [3, 0],
      [5, 0],
      [6, 0],
    ])
    expect(parseLcov(LCOV, 'C:\\Repo').get('src/shared/b.ts')?.get(10)).toBe(4)
  })

  it('ignores DA lines outside a record', () => {
    expect(parseLcov('DA:1,1\n', '/repo').size).toBe(0)
  })
})

describe('mergeHits', () => {
  it('adds up the hits each suite gives a line, and keeps every line and file any suite measures', () => {
    const unit = new Map([
      [
        'src/a.ts',
        new Map([
          [1, 0],
          [2, 3],
        ]),
      ],
    ])
    const browser = new Map([
      [
        'src/a.ts',
        new Map([
          [1, 2],
          [4, 0],
        ]),
      ],
      ['src/B.tsx', new Map([[7, 1]])],
    ])
    expect(mergeHits([unit, browser])).toEqual(
      new Map([
        [
          'src/a.ts',
          new Map([
            [1, 2],
            [2, 3],
            [4, 0],
          ]),
        ],
        ['src/B.tsx', new Map([[7, 1]])],
      ]),
    )
  })

  it('leaves the reports it merges as they were', () => {
    const unit = new Map([['src/a.ts', new Map([[1, 1]])]])
    mergeHits([unit, new Map([['src/a.ts', new Map([[1, 1]])]])])
    expect(unit.get('src/a.ts')?.get(1)).toBe(1)
  })
})

describe('parseDiff', () => {
  it('takes the added and changed lines from each hunk, by the new line numbers', () => {
    const changed = parseDiff(DIFF)
    expect([...(changed.get('src/shared/a.ts') ?? [])]).toEqual([2, 3, 5])
    expect([...(changed.get('src/shared/c.ts') ?? [])]).toEqual([1, 2, 3])
  })

  it('skips deleted files and pure deletions', () => {
    const changed = parseDiff(DIFF)
    expect(changed.has('src/shared/removed.ts')).toBe(false)
    expect(changed.get('src/shared/a.ts')?.has(7)).toBe(false)
  })
})

describe('changedCoverage', () => {
  it('counts only changed lines the report measures, and lists the ones no test ran', () => {
    const result = changedCoverage(parseLcov(LCOV, '/repo'), parseDiff(DIFF))
    expect(result).toEqual({ covered: 1, total: 3, uncovered: new Map([['src/shared/a.ts', [3, 5]]]) })
  })

  it('counts a line as covered when one suite ran it, though another suite that measures the file did not', () => {
    const unit = new Map([
      [
        'src/client/use-thing.ts',
        new Map([
          [1, 1],
          [2, 0],
        ]),
      ],
    ])
    const browser = new Map([
      [
        'src/client/use-thing.ts',
        new Map([
          [1, 0],
          [2, 4],
        ]),
      ],
    ])
    const changed = new Map([['src/client/use-thing.ts', new Set([1, 2])]])
    expect(changedCoverage(unit, changed).covered).toBe(1)
    expect(changedCoverage(mergeHits([unit, browser]), changed)).toEqual({ covered: 2, total: 2, uncovered: new Map() })
  })

  it('reports nothing when no measured line changed', () => {
    const changed = new Map([['README.md', new Set([1, 2])]])
    expect(changedCoverage(parseLcov(LCOV, '/repo'), changed)).toEqual({ covered: 0, total: 0, uncovered: new Map() })
  })
})

describe('lineRanges', () => {
  it('collapses consecutive lines into ranges', () => {
    expect(lineRanges([3, 4, 5, 9, 11, 12])).toEqual(['3-5', '9', '11-12'])
    expect(lineRanges([])).toEqual([])
  })
})

describe('resolveRange', () => {
  it('reads base..head, with HEAD for a missing head', () => {
    expect(resolveRange('abc..def')).toEqual({ base: 'abc', head: 'def' })
    expect(resolveRange('abc')).toEqual({ base: 'abc', head: 'HEAD' })
    expect(resolveRange('origin/main..HEAD')).toEqual({ base: 'origin/main', head: 'HEAD' })
  })

  it('has no range without a base commit: a first push, a run with no change, or no range given', () => {
    expect(resolveRange(`${'0'.repeat(40)}..def`)).toBeUndefined()
    expect(resolveRange('..def')).toBeUndefined()
    expect(resolveRange(undefined)).toBeUndefined()
  })
})

describe('verdictOf', () => {
  const coverage = (covered: number, total: number) => ({ covered, total, uncovered: new Map() })

  it('passes at 80% of changed lines or more, and fails under it', () => {
    expect(verdictOf(coverage(4, 5), [])).toBe('pass')
    expect(verdictOf(coverage(5, 5), [])).toBe('pass')
    expect(verdictOf(coverage(79, 99), [])).toBe('fail')
    expect(verdictOf(coverage(0, 1), [])).toBe('fail')
  })

  it('passes a change with no measurable changed lines', () => {
    expect(verdictOf(coverage(0, 0), [])).toBe('pass')
  })

  it('lets a change under the threshold through when it carries a Coverage-exception reason', () => {
    expect(verdictOf(coverage(1, 5), ['window.location.assign moves the test page away'])).toBe('excepted')
    expect(verdictOf(coverage(5, 5), ['not needed'])).toBe('pass')
  })
})

describe('formatReport', () => {
  const missed = { covered: 3, total: 4, uncovered: new Map([['src/a.ts', [7, 8, 12]]]) }

  it('prints the percentage and each uncovered range as file:start-end', () => {
    const text = formatReport('unit', missed, 'advisory')
    expect(text).toContain('**75.0%** (3 of 4 lines)')
    expect(text).toContain('- `src/a.ts:7-8`')
    expect(text).toContain('- `src/a.ts:12`')
  })

  it('rounds the percentage down, so a change just under the threshold never shows as on it', () => {
    expect(formatReport('all', { covered: 1599, total: 1999, uncovered: new Map() }, 'fail')).toContain('**79.9%**')
  })

  it('says a failing change is under the threshold, and how to pass it', () => {
    const text = formatReport('all', missed, 'fail')
    expect(text).toContain('under the 80% threshold')
    expect(text).toContain('Coverage-exception: <reason>')
  })

  it('warns that an exception let the change through, and quotes each reason', () => {
    const text = formatReport('all', missed, 'excepted', ['it redirects', 'it prints'])
    expect(text).toContain('Warning')
    expect(text).toContain('> it redirects')
    expect(text).toContain('> it prints')
  })

  it('says so when no measurable lines changed', () => {
    expect(formatReport('unit', { covered: 0, total: 0, uncovered: new Map() }, 'pass')).toContain(
      'No measurable lines changed.',
    )
  })
})

/**
 * Git sets variables such as GIT_DIR and GIT_INDEX_FILE for the hooks it runs, and the pre-commit hook runs these
 * tests. Left set, they would point every git call here at this repo instead of the scratch one.
 */
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
})

const scratchRepos: string[] = []
afterAll(() => {
  for (const root of scratchRepos) rmSync(root, { recursive: true, force: true })
})

/** A scratch git repo with one commit on main, and helpers to write files and commit them. */
function scratchRepo() {
  const root = mkdtempSync(join(tmpdir(), 'folio-changed-lines-'))
  scratchRepos.push(root)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    ).trim()
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  /** Commits everything, with each of `paragraphs` as a paragraph of the message. */
  const commit = (...paragraphs: string[]) => {
    git('add', '-A')
    git('commit', '-q', '--allow-empty', ...paragraphs.flatMap((paragraph) => ['-m', paragraph]))
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  write('README.md', 'scratch\n')
  const base = commit('start')
  return { root, git, write, commit, base }
}

describe('changedLinesIn', () => {
  it("reads the lines a range adds or changes from git's diff", () => {
    const repo = scratchRepo()
    repo.write('src/a.ts', 'export const a = 1\nexport const b = 2\n')
    const head = repo.commit('add a')
    expect(changedLinesIn({ base: repo.base, head }, repo.root)).toEqual(new Map([['src/a.ts', new Set([1, 2])]]))
  })

  it('reads .tsx files as well as .ts, and no other kind', () => {
    const repo = scratchRepo()
    repo.write('src/Page.tsx', 'export const Page = () => null\n')
    repo.write('src/use-thing.ts', 'export const useThing = () => 1\n')
    repo.write('src/notes.md', '# notes\n')
    const head = repo.commit('add a page')
    expect(changedLinesIn({ base: repo.base, head }, repo.root)).toEqual(
      new Map([
        ['src/Page.tsx', new Set([1])],
        ['src/use-thing.ts', new Set([1])],
      ]),
    )
  })

  it("throws when git can't diff the range", () => {
    const repo = scratchRepo()
    expect(() => changedLinesIn({ base: '1'.repeat(40), head: 'HEAD' }, repo.root)).toThrow()
  })
})

describe('changedLinesIn, from the merge base', () => {
  it('leaves out what the base gained after the change branched from it', () => {
    const repo = scratchRepo()
    repo.git('switch', '-q', '-c', 'change')
    repo.write('src/mine.ts', 'export const mine = 1\n')
    repo.commit('mine')
    repo.git('switch', '-q', 'main')
    repo.write('src/theirs.ts', 'export const theirs = 1\n')
    repo.commit('theirs')
    expect(changedLinesIn({ base: 'main', head: 'change' }, repo.root)).toEqual(
      new Map([['src/mine.ts', new Set([1])]]),
    )
  })
})

describe('exceptionsIn', () => {
  it('reads the reason of each Coverage-exception trailer on the commits in the range, and none before it', () => {
    const repo = scratchRepo()
    repo.commit('before', 'Coverage-exception: an older reason')
    const base = repo.git('rev-parse', 'HEAD')
    repo.commit('plain')
    repo.commit(
      'redirect',
      'It leaves the page.',
      'coverage-exception: window.location.assign moves the test page away',
    )
    expect(exceptionsIn({ base, head: 'HEAD' }, repo.root)).toEqual(['window.location.assign moves the test page away'])
    expect(exceptionsIn({ base: 'HEAD~1', head: 'HEAD~1' }, repo.root)).toEqual([])
  })
})

describe('run', () => {
  const PAGE = 'export function Page() {\n  if (ready) return 1\n  return 2\n}\n'
  /** A scratch repo whose last commit adds src/Page.tsx, with an lcov report giving each of its lines `hits`. */
  function pageChange(hits: number[], ...message: string[]) {
    const repo = scratchRepo()
    repo.write('src/Page.tsx', PAGE)
    repo.commit('add the page', ...message)
    const lcov = (path: string, lineHits: number[]) =>
      repo.write(
        path,
        `SF:src/Page.tsx\n${lineHits.map((count, i) => `DA:${i + 1},${count}`).join('\n')}\nend_of_record\n`,
      )
    lcov('coverage/browser/lcov.info', hits)
    return { ...repo, lcov, range: `${repo.base}..HEAD` }
  }

  it('reports a changed .tsx line a component test ran as covered, and lists the one no test ran', () => {
    const repo = pageChange([1, 1, 1, 0])
    const { output, exitCode } = run(['--range', repo.range, 'coverage/browser/lcov.info'], repo.root)
    expect(output).toContain('**75.0%** (3 of 4 lines)')
    expect(output).toContain('- `src/Page.tsx:4`')
    expect(exitCode).toBe(1)
  })

  it('fails under 80% of changed lines, listing each uncovered range', () => {
    const repo = pageChange([1, 0, 0, 1])
    const { output, exitCode } = run(['--range', repo.range, 'coverage/browser/lcov.info'], repo.root)
    expect(exitCode).toBe(1)
    expect(output).toContain('- `src/Page.tsx:2-3`')
    expect(output).toContain('under the 80% threshold')
  })

  it('passes when the suites together run enough of the changed lines', () => {
    const repo = pageChange([1, 0, 0, 1])
    repo.lcov('coverage/unit/lcov.info', [0, 1, 1, 0])
    const { exitCode } = run(
      ['--range', repo.range, 'coverage/unit/lcov.info', 'coverage/browser/lcov.info'],
      repo.root,
    )
    expect(exitCode).toBe(0)
  })

  it('lets a change through with a warning that quotes its Coverage-exception reason', () => {
    const repo = pageChange([1, 0, 0, 1], 'Coverage-exception: the page redirects with window.location.assign')
    const { output, exitCode } = run(['--range', repo.range, 'coverage/browser/lcov.info'], repo.root)
    expect(exitCode).toBe(0)
    expect(output).toContain('Warning')
    expect(output).toContain('> the page redirects with window.location.assign')
    expect(output).toContain('- `src/Page.tsx:2-3`')
  })

  it('passes a change with no measurable changed lines, and says so', () => {
    const repo = scratchRepo()
    repo.write('README.md', 'changed\n')
    repo.commit('docs')
    repo.write('coverage/browser/lcov.info', 'SF:src/Page.tsx\nDA:1,0\nend_of_record\n')
    const { output, exitCode } = run(['--range', `${repo.base}..HEAD`, 'coverage/browser/lcov.info'], repo.root)
    expect(exitCode).toBe(0)
    expect(output).toContain('No measurable lines changed.')
  })

  it('passes, saying why, when there is no base commit or git cannot find it', () => {
    const repo = pageChange([0, 0, 0, 0])
    for (const range of [`${'0'.repeat(40)}..HEAD`, 'origin/main..HEAD']) {
      const { output, exitCode } = run(['--range', range, 'coverage/browser/lcov.info'], repo.root)
      expect(exitCode, range).toBe(0)
      expect(output, range).toMatch(/no base commit|could not diff/i)
    }
  })

  it('fails when a report it was given is missing, since its lines would look unmeasured', () => {
    const repo = pageChange([1, 1, 1, 1])
    const { output, exitCode } = run(
      ['--range', repo.range, 'coverage/browser/lcov.info', 'coverage/unit/lcov.info'],
      repo.root,
    )
    expect(exitCode).toBe(1)
    expect(output).toContain('`coverage/unit/lcov.info`')
  })

  it("never fails with --advisory, which a single suite's summary uses", () => {
    const repo = pageChange([0, 0, 0, 0])
    const advisory = ['--advisory', '--label', 'browser', '--range', repo.range]
    expect(run([...advisory, 'coverage/browser/lcov.info'], repo.root)).toMatchObject({ exitCode: 0 })
    expect(run([...advisory, 'coverage/missing/lcov.info'], repo.root).exitCode).toBe(0)
    expect(run([...advisory, 'coverage/browser/lcov.info'], repo.root).output).toContain('(browser)')
  })
})
