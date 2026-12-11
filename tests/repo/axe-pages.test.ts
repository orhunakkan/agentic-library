import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Keeps an axe check on every page (#152). A page is a `.tsx` route file under src/routes/, outside `api/`; its tests
 * are the component tests that import its route module, and, for a page whose screen is tested as a feature
 * component, that component's test. At least one of them must call `expectNoAxeViolations`. And no axe check skips a
 * rule without naming, in its reason, the issue that will bring it back.
 */

const ROUTES = 'src/routes'
const COMPONENT_TESTS = 'tests/component'
const AXE_CALL = /\bexpectNoAxeViolations\(/

/**
 * Pages whose screen is tested as a feature component rather than through the route: the component the route renders,
 * and the test that mounts it. The check below also makes sure the route still renders that component.
 */
const SCREEN_TESTS: Record<string, { screen: string; test: string }> = {
  'account/articles/index.tsx': {
    screen: 'ArticlesPage',
    test: 'tests/component/client/features/articles/ArticlesPage.browser.test.tsx',
  },
  'account/feed/index.tsx': {
    screen: 'FeedPage',
    test: 'tests/component/client/features/feeds/FeedPage.browser.test.tsx',
  },
  'account/flashcards/index.tsx': {
    screen: 'FlashcardBooksPage',
    test: 'tests/component/client/features/flashcards/FlashcardsPage.browser.test.tsx',
  },
  'account/prompts/index.tsx': {
    screen: 'PromptsPage',
    test: 'tests/component/client/features/ask-prompts/PromptsPage.browser.test.tsx',
  },
  'account/review/index.tsx': {
    screen: 'DailyReviewPage',
    test: 'tests/component/client/features/daily-review/DailyReviewPage.browser.test.tsx',
  },
  'account/stats/index.tsx': {
    screen: 'StatsPage',
    test: 'tests/component/client/features/reading-stats/StatsPage.browser.test.tsx',
  },
  'account/stats/year/$year/index.tsx': {
    screen: 'YearReviewPage',
    test: 'tests/component/client/features/reading-stats/YearReviewPage.browser.test.tsx',
  },
  'index.tsx': { screen: 'HomePage', test: 'tests/component/client/features/home/HomePage.browser.test.tsx' },
  'read/$book/$part/{-$n}.tsx': {
    screen: 'Reader',
    test: 'tests/component/client/features/reader/Reader.browser.test.tsx',
  },
}

/** Pages no test can check with axe, each with why. Keep it short: a page that renders can be mounted. */
const NO_AXE_CHECK: Record<string, string> = {}

/** Every file under `dir`, as a path from the repo's root. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative('.', join(entry.parentPath, entry.name)))
}

/** The route files that render a page, from src/routes/: `.tsx` only, and nothing under `api/`. */
function pageFiles(files: readonly string[]): string[] {
  return files
    .map((file) => relative(ROUTES, file))
    .filter((file) => file.endsWith('.tsx') && !file.startsWith('api/'))
    .sort()
}

/** The tests that import a page's route module, by its `~/routes/…` name, from the given test sources. */
function routeTests(page: string, tests: ReadonlyMap<string, string>): string[] {
  const module = `'~/routes/${page.replace(/\.tsx$/, '')}'`
  return [...tests].filter(([, source]) => source.includes(module)).map(([file]) => file)
}

/** The pages none of whose tests calls the axe check, and which the allowlist doesn't excuse. */
function uncheckedPages(
  pages: readonly string[],
  tests: ReadonlyMap<string, string>,
  screens: Readonly<Record<string, { test: string }>>,
  excused: Readonly<Record<string, string>>,
): string[] {
  return pages.filter((page) => {
    if (page in excused) return false
    const own = [...routeTests(page, tests), ...(screens[page] ? [screens[page].test] : [])]
    return !own.some((file) => AXE_CALL.test(tests.get(file) ?? ''))
  })
}

/**
 * Each rule an axe check skips with a reason that names no issue, as `file: rule`. A reason is a string in the call,
 * or a constant the file declares; one the check can't resolve counts as naming none.
 */
function unexplainedSkips(file: string, source: string): string[] {
  const calls = [...source.matchAll(/expectNoAxeViolations\([^;]*?\bskip:\s*\{([^}]*)\}/g)]
  return calls.flatMap(([, entries]) =>
    [...(entries ?? '').matchAll(/(['"]?)([\w-]+)\1\s*:\s*([^,]+)/g)].flatMap(([, , rule, value]) => {
      const reason = reasonText((value ?? '').trim(), source)
      return reason !== null && /#\d+/.test(reason) ? [] : [`${file}: ${rule}`]
    }),
  )
}

/** A skip's reason as text: a string literal as written, or the string a same-file constant of that name holds. */
function reasonText(value: string, source: string): string | null {
  const literal = /^(['"`])([\s\S]*)\1$/.exec(value)
  if (literal) return literal[2] ?? ''
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return null
  const constant = new RegExp(`const ${value}\\s*=\\s*(['"\`])([\\s\\S]*?)\\1`).exec(source)
  return constant ? (constant[2] ?? '') : null
}

const componentTests = () =>
  new Map(
    filesUnder(COMPONENT_TESTS)
      .filter((file) => file.endsWith('.browser.test.tsx'))
      .map((file) => [file, readFileSync(file, 'utf8')]),
  )

describe('the axe checks', () => {
  it('cover every page', () => {
    const pages = pageFiles(filesUnder(ROUTES))
    expect(pages.length).toBeGreaterThan(30)
    expect(uncheckedPages(pages, componentTests(), SCREEN_TESTS, NO_AXE_CHECK)).toEqual([])
  })

  it('map each screen-tested page to a page that renders that screen, and a test that exists', () => {
    const tests = componentTests()
    const problems = Object.entries(SCREEN_TESTS).flatMap(([page, { screen, test }]) => [
      ...(new RegExp(`\\b${screen}\\b`).test(readFileSync(join(ROUTES, page), 'utf8'))
        ? []
        : [`${page} no longer renders ${screen}`]),
      ...(tests.has(test) ? [] : [`${test} doesn't exist`]),
    ])
    expect(problems).toEqual([])
  })

  it('excuse only pages that exist and have no check, each with a reason', () => {
    const pages = new Set(pageFiles(filesUnder(ROUTES)))
    const tests = componentTests()
    for (const [page, reason] of Object.entries(NO_AXE_CHECK)) {
      expect([page, pages.has(page)]).toEqual([page, true])
      expect(reason.length).toBeGreaterThan(20)
      expect(uncheckedPages([page], tests, SCREEN_TESTS, {})).toEqual([page])
    }
  })

  it('skip a rule only with a reason that names an issue', () => {
    expect([...componentTests()].flatMap(([file, source]) => unexplainedSkips(file, source))).toEqual([])
  })
})

describe('the axe page check fails on drift', () => {
  const tests = new Map([
    ['tests/component/routes/a.browser.test.tsx', "import { Route } from '~/routes/a'\nexpectNoAxeViolations()"],
    ['tests/component/routes/b.browser.test.tsx', "import { Route } from '~/routes/b/index'\nit('shows b')"],
    ['tests/component/client/features/C.browser.test.tsx', 'await expectNoAxeViolations(document.body)'],
  ])

  it('finds the pages under src/routes, leaving out api/ and server-only .ts files', () => {
    expect(
      pageFiles(['src/routes/a.tsx', 'src/routes/b/index.tsx', 'src/routes/api/v1/x.tsx', 'src/routes/c.ts']),
    ).toEqual(['a.tsx', 'b/index.tsx'])
  })

  it('names a page whose tests make no axe check, and takes a screen test or an excuse in its place', () => {
    const pages = ['a.tsx', 'b/index.tsx', 'c.tsx', 'd.tsx']
    expect(uncheckedPages(pages, tests, {}, {})).toEqual(['b/index.tsx', 'c.tsx', 'd.tsx'])
    const screens = { 'c.tsx': { test: 'tests/component/client/features/C.browser.test.tsx' } }
    expect(uncheckedPages(pages, tests, screens, { 'd.tsx': 'a redirect, with nothing to render' })).toEqual([
      'b/index.tsx',
    ])
  })

  it('names a skip whose reason, written out or in a constant, names no issue', () => {
    const source = [
      "const TRACKED = 'the dots are small, until #12 lands'",
      "const UNTRACKED = 'the dots are small'",
      "await expectNoAxeViolations(document.body, { skip: { 'target-size': TRACKED, label: 'see #7' } })",
      "await expectNoAxeViolations(document.body, { skip: { 'target-size': UNTRACKED, 'button-name': 'later' } })",
      'await expectNoAxeViolations(document.body, { skip: { region: reasonFor() } })',
    ].join('\n')
    expect(unexplainedSkips('x.browser.test.tsx', source)).toEqual([
      'x.browser.test.tsx: target-size',
      'x.browser.test.tsx: button-name',
      'x.browser.test.tsx: region',
    ])
  })
})
