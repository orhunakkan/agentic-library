import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Keeps an axe check on every page (#152) and every popup (#173). A page is a `.tsx` route file under src/routes/,
 * outside `api/`. Its tests are its route test, at the page's path under tests/component/routes/, and, for a page whose
 * screen is tested elsewhere, the test `SCREEN_TESTS` names. One of them must load the app's CSS, without which axe
 * checks neither real contrast nor target sizes, and call `expectNoAxeViolations`. A popup is a file under src/client/
 * that renders a Base UI popup, a `<dialog>`, or an element with a dialog or menu role: a closed popup isn't in the
 * DOM, so a page's check misses it. Its own test, at its path under tests/component/, must call
 * `expectNoAxeViolations`, or the test `POPUP_TESTS` names must do so in the body of the test it names, which opens the
 * popup. And no axe check skips a rule without naming, in its reason, the issue that will bring it back.
 */

const ROUTES = 'src/routes'
const COMPONENT_TESTS = 'tests/component'
const AXE_CALL = /\bexpectNoAxeViolations\(/
const APP_CSS = "import '~/client/styles/app.css'"

/**
 * Pages whose screen is tested somewhere other than their route test: the component the route renders, and the test
 * that mounts it. The check below also makes sure the route still renders that component.
 */
/** The legal pages and the one on deleting an account, mounted through their routes in one file. */
const LEGAL_TEST = 'tests/component/client/features/legal/legal-pages.browser.test.tsx'

const SCREEN_TESTS: Record<string, { screen: string; test: string }> = {
  'account/books/$id/index.tsx': {
    screen: 'PrivateBookPage',
    test: 'tests/component/client/features/book-details/PrivateBookPage.browser.test.tsx',
  },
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
  'account/pronunciation.tsx': {
    screen: 'PronunciationPage',
    test: 'tests/component/client/features/read-aloud/PronunciationPage.browser.test.tsx',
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
  'copyright.tsx': { screen: 'CopyrightPage', test: LEGAL_TEST },
  'credits.tsx': { screen: 'CreditsPage', test: LEGAL_TEST },
  'delete-account.tsx': { screen: 'DeleteAccountPage', test: LEGAL_TEST },
  'privacy.tsx': { screen: 'PrivacyPage', test: LEGAL_TEST },
  'terms.tsx': { screen: 'TermsPage', test: LEGAL_TEST },
  /**
   * The Reader's own test checks it with axe, settings open too, but without the app's CSS, which its layout tests
   * predate; this one checks its page and bar with the CSS, in every theme and tone.
   */
  'read/$book/$part/{-$n}.tsx': {
    screen: 'Reader',
    test: 'tests/component/client/styles/reader-themes.browser.test.tsx',
  },
}

const CLIENT = 'src/client'
/**
 * What a file renders when it has a popup: any Base UI part's popup (a dialog, popover, menu, drawer or preview card,
 * among others), a `<dialog>`, or an element given a dialog or menu role as a JSX attribute, not in a selector.
 */
const POPUP = /\b\w+\.Popup\b|<dialog\b|\srole="(?:dialog|alertdialog|menu)"/

/** Where a popup's check is when its own test doesn't have it: a test file, and the title of the test that opens it. */
interface PopupCheck {
  test: string
  title: string
}

const ASK_PANEL_TEST = 'tests/component/client/features/ask/AskPanel.browser.test.tsx'
const READER_TEST = 'tests/component/client/features/reader/Reader.browser.test.tsx'
const USERS_TEST = 'tests/component/routes/account/users/index.browser.test.tsx'
/** One test per menu, with the expanded player's Now playing sheet open beneath it. */
const PLAYER_MENUS: PopupCheck = {
  test: 'tests/component/client/features/player/PlayerDock.browser.test.tsx',
  title: 'has no accessibility problems with the %s menu open',
}

/**
 * Popups whose axe check, with the popup open, is in a test other than their own: in the screen that opens them. Keys
 * are paths under src/client/.
 */
const POPUP_TESTS: Record<string, PopupCheck> = {
  'components/CommandPaletteDialog.tsx': {
    test: 'tests/component/client/components/CommandPalette.browser.test.tsx',
    title: 'has no accessibility problems open with results',
  },
  'components/NavDrawer.tsx': {
    test: 'tests/component/client/components/TopBar.browser.test.tsx',
    title: 'has no accessibility problems with the menu open',
  },
  'features/admin/ConfirmDialog.tsx': {
    test: USERS_TEST,
    title: 'has no accessibility problems with a change to confirm open',
  },
  'features/admin/UserActionsMenu.tsx': {
    test: USERS_TEST,
    title: 'has no accessibility problems with a row’s menu open',
  },
  'features/ask/AnswerText.tsx': {
    test: ASK_PANEL_TEST,
    title: 'has no accessibility problems with a source’s preview open',
  },
  'features/ask/PromptsMenu.tsx': {
    test: ASK_PANEL_TEST,
    title: 'has no accessibility problems with the prompts menu open',
  },
  'features/github-repos/RepoViewer.tsx': {
    test: 'tests/component/routes/account/repos/$id/index.browser.test.tsx',
    title: 'has no accessibility problems with the files open on a phone',
  },
  'features/import/PdfReading.tsx': {
    test: 'tests/component/client/features/import/BookImporter-text.browser.test.tsx',
    title: 'has no accessibility problems with the question before reading a PDF again open',
  },
  'features/notes/OpenStrip.tsx': {
    test: 'tests/component/client/features/notes/InkStrips.browser.test.tsx',
    title: 'has no accessibility problems open, nor with its menu open, and no English in the pseudo-locale',
  },
  'features/notes/PageMenu.tsx': {
    test: 'tests/component/client/features/notes/NoteEditor.browser.test.tsx',
    title: 'has no accessibility problems with the template menu open',
  },
  'features/player/ChaptersMenu.tsx': PLAYER_MENUS,
  'features/player/PlayerAskSheet.tsx': {
    test: 'tests/component/client/features/player/PlayerAsk.browser.test.tsx',
    title: 'has no accessibility problems with an answer',
  },
  'features/player/PlayerFrames.tsx': PLAYER_MENUS,
  'features/player/SleepMenu.tsx': PLAYER_MENUS,
  'features/player/SpeedMenu.tsx': PLAYER_MENUS,
  'features/reader/Contents.tsx': {
    test: READER_TEST,
    title: 'has no accessibility problems with the Contents drawer open',
  },
  'features/reader/PictureViewer.tsx': {
    test: READER_TEST,
    title: 'has no accessibility problems with a picture open',
  },
  'features/reader/Sheets.tsx': { test: READER_TEST, title: 'has no accessibility problems with a footnote open' },
  'features/reader/SpeedReader.tsx': {
    test: READER_TEST,
    title: 'has no accessibility problems with speed reading open',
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

/** A page's route test: its path under src/routes/, under tests/component/routes/ instead. */
const routeTest = (page: string) => `${COMPONENT_TESTS}/routes/${page.replace(/\.tsx$/, '')}.browser.test.tsx`

/** Whether a test's source loads the app's CSS and runs the axe check. */
const checksWithAxe = (source: string | undefined) => source?.includes(APP_CSS) === true && AXE_CALL.test(source)

/** The pages none of whose tests loads the CSS and runs the axe check, and which the allowlist doesn't excuse. */
function uncheckedPages(
  pages: readonly string[],
  tests: ReadonlyMap<string, string>,
  screens: Readonly<Record<string, { test: string }>>,
  excused: Readonly<Record<string, string>>,
): string[] {
  return pages.filter((page) => {
    if (page in excused) return false
    const own = [routeTest(page), ...(screens[page] ? [screens[page].test] : [])]
    return !own.some((file) => checksWithAxe(tests.get(file)))
  })
}

/**
 * Each rule an axe check skips with a reason that names no issue, as `file: rule`, in a file that calls the check. A
 * reason is a string, or a constant the file declares; one the check can't resolve counts as naming none. A `skip:`
 * that isn't an object written out in place can't be read, so it counts as one with no reason.
 */
function unexplainedSkips(file: string, source: string): string[] {
  if (!AXE_CALL.test(source)) return []
  return [...source.matchAll(/\bskip:\s*(\{[^{}]*\})?/g)].flatMap(([, entries]) => {
    if (entries === undefined) return [`${file}: a skip not written out`]
    return [...entries.matchAll(/(['"]?)([\w-]+)\1\s*:\s*([^,}]+)/g)].flatMap(([, , rule, value]) => {
      const reason = reasonText((value ?? '').trim(), source)
      return reason !== null && /#\d+/.test(reason) ? [] : [`${file}: ${rule}`]
    })
  })
}

/** A skip's reason as text: a string literal as written, or the string a same-file constant of that name holds. */
function reasonText(value: string, source: string): string | null {
  const literal = /^(['"`])([\s\S]*)\1$/.exec(value)
  if (literal) return literal[2] ?? ''
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return null
  const constant = new RegExp(`const ${value}\\s*=\\s*(['"\`])([\\s\\S]*?)\\1`).exec(source)
  return constant ? (constant[2] ?? '') : null
}

/** The files under src/client/ that render a popup, as paths under src/client/. */
function popupFiles(sources: ReadonlyMap<string, string>): string[] {
  return [...sources]
    .filter(([file, source]) => file.endsWith('.tsx') && POPUP.test(source))
    .map(([file]) => relative(CLIENT, file))
    .sort()
}

/** A popup's own component test: its path under src/, under tests/component/ instead. */
const popupTest = (popup: string) => `${COMPONENT_TESTS}/client/${popup.replace(/\.tsx$/, '')}.browser.test.tsx`

/** Where the next test or group starts in a test's source: an `it`, `test` or `describe` at the start of a line. */
const NEXT_TEST = /\n\s*(?:it|test|describe)\b/g

/** Whether the test titled `title` in `source` runs the axe check in its body, up to the next test or group. */
function checksInTest(source: string, title: string): boolean {
  const start = source.indexOf(`'${title}'`)
  if (start < 0) return false
  NEXT_TEST.lastIndex = start
  const end = NEXT_TEST.exec(source)?.index ?? source.length
  return AXE_CALL.test(source.slice(start, end))
}

/** The popups whose own test runs no axe check, and for which the test `POPUP_TESTS` names doesn't either. */
function uncheckedPopups(
  popups: readonly string[],
  tests: ReadonlyMap<string, string>,
  named: Readonly<Record<string, PopupCheck>>,
): string[] {
  return popups.filter((popup) => {
    if (AXE_CALL.test(tests.get(popupTest(popup)) ?? '')) return false
    const check = named[popup]
    return !check || !checksInTest(tests.get(check.test) ?? '', check.title)
  })
}

const clientSources = () => new Map(filesUnder(CLIENT).map((file) => [file, readFileSync(file, 'utf8')] as const))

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

  it('cover every popup', () => {
    const popups = popupFiles(clientSources())
    expect(popups.length).toBeGreaterThan(20)
    expect(uncheckedPopups(popups, componentTests(), POPUP_TESTS)).toEqual([])
  })

  it('map each popup checked elsewhere to a file that still renders a popup, and a test that exists', () => {
    const popups = new Set(popupFiles(clientSources()))
    const tests = componentTests()
    const problems = Object.entries(POPUP_TESTS).flatMap(([popup, { test }]) => [
      ...(popups.has(popup) ? [] : [`${popup} renders no popup`]),
      ...(tests.has(test) ? [] : [`${test} doesn't exist`]),
    ])
    expect(problems).toEqual([])
  })

  it('skip a rule only with a reason that names an issue', () => {
    expect([...componentTests()].flatMap(([file, source]) => unexplainedSkips(file, source))).toEqual([])
  })
})

describe('the axe page check fails on drift', () => {
  const tests = new Map([
    ['tests/component/routes/a.browser.test.tsx', `${APP_CSS}\nexpectNoAxeViolations()`],
    ['tests/component/routes/b/index.browser.test.tsx', `${APP_CSS}\nit('shows b')`],
    ['tests/component/routes/e.browser.test.tsx', 'expectNoAxeViolations()'],
    [
      'tests/component/routes/f.browser.test.tsx',
      `import { Route } from '~/routes/a'\n${APP_CSS}\nexpectNoAxeViolations()`,
    ],
    ['tests/component/client/features/C.browser.test.tsx', `${APP_CSS}\nawait expectNoAxeViolations(document.body)`],
  ])

  it('finds the pages under src/routes, leaving out api/ and server-only .ts files', () => {
    expect(
      pageFiles(['src/routes/a.tsx', 'src/routes/b/index.tsx', 'src/routes/api/v1/x.tsx', 'src/routes/c.ts']),
    ).toEqual(['a.tsx', 'b/index.tsx'])
  })

  it('names a page whose own tests make no axe check with the CSS, and takes a screen test or an excuse instead', () => {
    const pages = ['a.tsx', 'b/index.tsx', 'c.tsx', 'd.tsx', 'e.tsx']
    expect(uncheckedPages(pages, tests, {}, {})).toEqual(['b/index.tsx', 'c.tsx', 'd.tsx', 'e.tsx'])
    const screens = { 'c.tsx': { test: 'tests/component/client/features/C.browser.test.tsx' } }
    expect(uncheckedPages(pages, tests, screens, { 'd.tsx': 'a redirect, with nothing to render' })).toEqual([
      'b/index.tsx',
      'e.tsx',
    ])
  })

  it('doesn’t count a check in another page’s test that imports the route', () => {
    expect(
      uncheckedPages(['g.tsx'], new Map([['tests/component/routes/f.browser.test.tsx', "'~/routes/g'"]]), {}, {}),
    ).toEqual(['g.tsx'])
  })

  it('finds the popups: Base UI popups, <dialog>s and dialog or menu roles in .tsx files under src/client', () => {
    const sources = new Map([
      ['src/client/a/Menu.tsx', '<Menu.Popup className="x">'],
      ['src/client/a/Sheet.tsx', '<Drawer.Popup>'],
      ['src/client/b/Box.tsx', '<AlertDialog.Popup>'],
      ['src/client/b/Card.tsx', '<PreviewCard.Popup>'],
      ['src/client/b/Context.tsx', '<ContextMenu.Popup>'],
      ['src/client/c/Native.tsx', '<dialog ref={ref}>'],
      ['src/client/c/Picker.tsx', '<div\n  role="dialog"\n  aria-labelledby={id}>'],
      ['src/client/c/Plain.tsx', '<div>no popup, though it imports Menu</div>'],
      ['src/client/c/Query.tsx', 'el.closest(\'[role="dialog"]\')'],
      ['src/client/c/helpers.ts', '<Dialog.Popup>'],
    ])
    expect(popupFiles(sources)).toEqual([
      'a/Menu.tsx',
      'a/Sheet.tsx',
      'b/Box.tsx',
      'b/Card.tsx',
      'b/Context.tsx',
      'c/Native.tsx',
      'c/Picker.tsx',
    ])
  })

  it('names a popup whose own test makes no axe check, unless the test POPUP_TESTS names checks in its body', () => {
    const screen = [
      "it('has no accessibility problems empty', async () => {",
      '  await expectNoAxeViolations()',
      '})',
      "it('has no accessibility problems with the box open', async () => {",
      '  await openBox()',
      '  await expectNoAxeViolations(document.body)',
      '})',
      "it('opens the native dialog', async () => {",
      '  await openNative()',
      '})',
      "it.each(['a', 'b'])('has no accessibility problems with the %s menu open', async () => {",
      '  await expectNoAxeViolations(document.body)',
      '})',
    ].join('\n')
    const popupTests = new Map([
      ['tests/component/client/a/Menu.browser.test.tsx', 'await expectNoAxeViolations(document.body)'],
      ['tests/component/client/a/Sheet.browser.test.tsx', "it('opens the sheet')"],
      ['tests/component/client/b/Screen.browser.test.tsx', screen],
    ])
    const popups = ['a/Menu.tsx', 'a/Sheet.tsx', 'b/Box.tsx', 'b/Card.tsx', 'c/Native.tsx', 'c/Picker.tsx']
    expect(uncheckedPopups(popups, popupTests, {})).toEqual(popups.slice(1))
    const inScreen = (title: string) => ({ test: 'tests/component/client/b/Screen.browser.test.tsx', title })
    expect(
      uncheckedPopups(popups, popupTests, {
        'b/Box.tsx': inScreen('has no accessibility problems with the box open'),
        'b/Card.tsx': inScreen('has no accessibility problems with the card open'),
        'c/Native.tsx': inScreen('opens the native dialog'),
        'c/Picker.tsx': inScreen('has no accessibility problems with the %s menu open'),
      }),
    ).toEqual(['a/Sheet.tsx', 'b/Card.tsx', 'c/Native.tsx'])
  })

  it('names a skip whose reason, written out or in a constant, names no issue, and one it can’t read', () => {
    const source = [
      "const TRACKED = 'the dots are small, until #12 lands'",
      "const UNTRACKED = 'the dots are small'",
      "await expectNoAxeViolations(document.body, { skip: { 'target-size': TRACKED, label: 'see #7' } })",
      "await expectNoAxeViolations(document.body, { skip: { 'target-size': UNTRACKED, 'button-name': 'later' } })",
      'await expectNoAxeViolations(document.body, { skip: { region: reasonFor() } })',
      'const options = { skip: SKIPS }',
      'await expectNoAxeViolations(document.body, options)',
    ].join('\n')
    expect(unexplainedSkips('x.browser.test.tsx', source)).toEqual([
      'x.browser.test.tsx: target-size',
      'x.browser.test.tsx: button-name',
      'x.browser.test.tsx: region',
      'x.browser.test.tsx: a skip not written out',
    ])
    expect(unexplainedSkips('y.browser.test.tsx', "it.skip('has no axe check here', () => {})")).toEqual([])
  })
})
