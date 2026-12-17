import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  ABOVE_ERRORS,
  aboveErrorText,
  aboveHint,
  COLUMNS_CUT,
  figureCutText,
  figureText,
  HINTS,
  hintFor,
  nameHint,
  OUTPUT_EMPTY,
  openLabel,
  pythonHint,
  ROWS_CUT,
  RUN_ABOVE,
  runText,
  SIGNED_OUT_TEXT,
  type StatusFacts,
  sharedText,
  shortcutText,
  statusText,
  TYPESCRIPT_NOTE,
  tableHint,
  titleText,
} from '~/client/features/run-code/run-messages'
import type { AboveNote, SessionPlace } from '~/client/features/run-code/run-session'
import { RUN_LANGS, type RunLang } from '~/shared/run-code/langs'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
const said = (message: MessageDescriptor) => english._(message)
/** A status as the dialog shows it: its sentences, in `locale`'s English. */
const status = (facts: StatusFacts, locale = 'en') => statusText(facts, locale).map(said).join(' ')
const hint = (lang: RunLang, message: string, place?: SessionPlace, offersAbove?: boolean) =>
  hintFor(lang, message, place, 'en', offersAbove).map(said).join(' ') || null

const js = { lang: 'javascript', mac: false } as const

describe('statusText', () => {
  it('says each state', () => {
    expect(status({ ...js, status: 'idle' })).toBe('Press Run, or Ctrl+Enter.')
    expect(status({ ...js, status: 'idle', mac: true })).toBe('Press Run, or ⌘+Enter.')
    expect(status({ status: 'loading', lang: 'python', mac: false })).toBe(
      'Getting Python ready. The first time downloads about 12 MB.',
    )
    expect(status({ status: 'loading', lang: 'sql', mac: false })).toBe('Getting SQLite ready.')
    expect(status({ ...js, status: 'running' })).toBe('Running…')
    expect(status({ ...js, status: 'done', ms: 12 })).toBe('Finished in 12 ms.')
    expect(status({ ...js, status: 'done', ms: 1400 })).toBe('Finished in 1.4 s.')
    expect(status({ ...js, status: 'done', ms: 12, empty: true })).toBe('Finished in 12 ms, with no output.')
    expect(status({ ...js, status: 'error', line: 3 })).toBe('Stopped by an error on line 3.')
    expect(status({ ...js, status: 'error' })).toBe('Stopped by an error.')
    expect(status({ ...js, status: 'timeout' })).toBe('Stopped after 5 seconds. A loop or a timer may never end.')
    expect(status({ status: 'timeout', lang: 'typescript', mac: false })).toBe(
      'Stopped after 5 seconds. A loop or a timer may never end.',
    )
    expect(status({ ...js, status: 'stopped' })).toBe('Stopped.')
    expect(status({ ...js, status: 'capped' })).toBe('Stopped: the output reached its limit.')
    expect(status({ status: 'engine_failed', lang: 'python', mac: false })).toBe(
      'Couldn’t get Python ready. Check your connection and try again.',
    )
    expect(status({ status: 'engine_failed', lang: 'sql', mac: false })).toBe(
      'Couldn’t get SQLite ready. Check your connection and try again.',
    )
    expect(status({ ...js, status: 'failed' })).toBe('Something went wrong. Try again.')
  })

  it('says a book’s Python or SQL state is gone when a run is cut off or restarted', () => {
    const python = { lang: 'python', mac: false } as const
    const sql = { lang: 'sql', mac: false } as const
    expect(status({ ...python, status: 'restarted' })).toBe(
      'Python restarted. Variables from earlier examples are gone.',
    )
    expect(status({ ...sql, status: 'restarted' })).toBe('SQLite restarted. Tables from earlier examples are gone.')
    expect(status({ ...python, status: 'timeout' })).toBe(
      'Stopped after 20 seconds. A loop or a timer may never end. Python restarted, so earlier variables are gone.',
    )
    expect(status({ ...sql, status: 'stopped' })).toBe('Stopped. SQLite restarted, so earlier tables are gone.')
    expect(status({ ...sql, status: 'left' })).toBe(
      'Stopped: the code runner loaded another page, so it was closed. SQLite restarted, so earlier tables are gone.',
    )
    expect(status({ ...js, status: 'left' })).toBe('Stopped: the code runner loaded another page, so it was closed.')
    expect(status({ ...python, status: 'capped' })).toBe(
      'Stopped: the output reached its limit. Python restarted, so earlier variables are gone.',
    )
    expect(status({ ...js, status: 'stopped' })).toBe('Stopped.')
  })

  it('says what carries over between examples, in a book or a repository', () => {
    expect(said(sharedText('python', 'book'))).toBe(
      'Variables carry over between the Python examples you run in this book.',
    )
    expect(said(sharedText('sql', 'book'))).toBe('Tables carry over between the SQL examples you run in this book.')
    expect(said(sharedText('python', 'repository'))).toBe(
      'Variables carry over between the Python examples you run in this repository.',
    )
  })

  it('names the packages it loads, and the ones it couldn’t', () => {
    const python = { lang: 'python', mac: false } as const
    expect(status({ ...python, status: 'loading', packages: ['numpy'] })).toBe(
      'Loading numpy. The first time downloads it once.',
    )
    expect(status({ ...python, status: 'loading', packages: ['numpy', 'pandas'] })).toBe(
      'Loading numpy and pandas. The first time downloads them once.',
    )
    expect(status({ ...python, status: 'loading', packages: ['numpy', 'pandas', 'sympy'] })).toBe(
      'Loading numpy, pandas and sympy. The first time downloads them once.',
    )
    expect(status({ ...python, status: 'loading', packages: [] })).toBe(
      'Getting Python ready. The first time downloads about 12 MB.',
    )
    expect(status({ ...python, status: 'packages_failed', packages: ['numpy'] })).toBe(
      'Couldn’t load numpy. Check your connection and try again.',
    )
    expect(status({ ...python, status: 'packages_timeout', packages: ['pandas'] })).toBe(
      'Couldn’t load pandas in time. Check your connection and try again. Python restarted, so earlier variables are gone.',
    )
    expect(status({ ...python, status: 'packages_failed', packages: ['sympy', 'pandas'] })).toBe(
      'Couldn’t load sympy and pandas. Check your connection and try again.',
    )
  })

  it('writes durations in milliseconds, then seconds', () => {
    const finished = (ms: number) => status({ ...js, status: 'done', ms })
    expect([0, 0.4, 999, 1000, 1449, 12_345].map(finished)).toEqual([
      'Finished in 0 ms.',
      'Finished in 0 ms.',
      'Finished in 999 ms.',
      'Finished in 1.0 s.',
      'Finished in 1.4 s.',
      'Finished in 12.3 s.',
    ])
    expect(status({ ...js, status: 'done', ms: 1449, empty: true })).toBe('Finished in 1.4 s, with no output.')
    expect(status({ ...js, status: 'done', ms: 1449 }, 'de')).toBe('Finished in 1,4 s.')
    expect(shortcutText(false)).toBe('Ctrl+Enter')
  })
})

describe('hintFor', () => {
  it('explains what the page causes, by language', () => {
    for (const lang of ['javascript', 'typescript'] as const) {
      expect(hintFor(lang, 'ReferenceError: require is not defined')).toEqual([HINTS.node])
      expect(hintFor(lang, 'ReferenceError: process is not defined')).toEqual([HINTS.node])
      expect(hintFor(lang, "Error: Cannot find module 'fs'")).toEqual([HINTS.node])
      expect(hintFor(lang, 'ReferenceError: document is not defined')).toEqual([HINTS.page])
      expect(hintFor(lang, 'ReferenceError: window is not defined')).toEqual([HINTS.page])
      expect(hintFor(lang, 'TypeError: Failed to resolve module specifier "lodash".')).toEqual([HINTS.module])
      expect(hintFor(lang, 'TypeError: Failed to fetch dynamically imported module: blob:null/1')).toEqual([
        HINTS.module,
      ])
      expect(hintFor(lang, 'TypeError: The specifier “x” was a bare specifier')).toEqual([HINTS.module])
      expect(hintFor(lang, 'TypeError: Importing a module script failed.')).toEqual([HINTS.module])
      expect(hintFor(lang, 'TypeError: Failed to fetch')).toEqual([HINTS.network])
      expect(hintFor(lang, 'TypeError: NetworkError when attempting to fetch resource.')).toEqual([HINTS.network])
      expect(hintFor(lang, "TypeError: Failed to execute 'fetch': Failed to parse URL from /account")).toEqual([
        HINTS.network,
      ])
      expect(hintFor(lang, 'TypeError: Load failed')).toEqual([HINTS.network])
      expect(hintFor(lang, 'TypeError: ten is not a function')).toEqual([])
    }
  })

  it('explains Python’s missing modules, input() and the network', () => {
    const missing = hintFor('python', "ModuleNotFoundError: No module named 'scipy'")
    expect(missing.map(said)).toEqual([
      'Folio runs Python with its standard library, numpy, pandas, sympy and matplotlib. This module isn’t one of them.',
    ])
    expect(hintFor('python', "RuntimeError: input() isn't available here")).toEqual([HINTS.input])
    expect(hintFor('python', 'JsException: TypeError: Failed to fetch')).toEqual([HINTS.network])
    expect(hintFor('python', 'ZeroDivisionError: division by zero')).toEqual([])
    expect(hintFor('python', 'require is not defined')).toEqual([])
  })

  it('points to the example that defines a name or creates a table', () => {
    expect(hint('python', "NameError: name 'df' is not defined")).toBe(
      'Examples in this book share their variables once run. Run the example that defines this name first.',
    )
    expect(hint('python', "NameError: name 'df' is not defined", 'repository')).toBe(
      'Examples in this repository share their variables once run. Run the example that defines this name first.',
    )
    expect(hint('sql', 'Error in statement 2: no such table: employees')).toBe(
      'Run the example that creates this table first. Tables stay until you restart SQLite or leave the book.',
    )
    expect(hint('sql', 'Error in statement 2: no such table: employees', 'repository')).toBe(
      'Run the example that creates this table first. Tables stay until you restart SQLite or leave the repository.',
    )
    expect(hintFor('sql', 'Error in statement 1: near "selec": syntax error')).toEqual([])
  })

  it('has a full sentence for every hint', () => {
    for (const hint of [...Object.values(HINTS), pythonHint()]) expect(said(hint)).toMatch(/^[A-Zi].*\.$/)
    expect(Object.keys(HINTS)).not.toContain('table')
  })
})

describe('the dialog’s other copy', () => {
  it('names each language’s example', () => {
    expect(RUN_LANGS.map((lang) => said(titleText(lang)))).toEqual([
      'JavaScript example',
      'TypeScript example',
      'Python example',
      'SQL example',
    ])
    expect(said(openLabel('sql'))).toBe('Run SQL example')
    expect(said(TYPESCRIPT_NOTE)).toBe('Types aren’t checked here. They’re removed, and the code runs as JavaScript.')
    expect(said(OUTPUT_EMPTY)).toBe('Output appears here.')
    expect(said(SIGNED_OUT_TEXT)).toBe('Sign in to run code.')
    expect([ROWS_CUT(200), COLUMNS_CUT(50), ROWS_CUT(1), COLUMNS_CUT(1)].map(said)).toEqual([
      'Only the first 200 rows are shown.',
      'Only the first 50 columns are shown.',
      'Only the first row is shown.',
      'Only the first column is shown.',
    ])
  })

  it('names a figure by its title and labels, and says why one was left out', () => {
    expect(said(figureText(1, ['Sales by month', 'Month', 'Sales']))).toBe('Figure 1: Sales by month, Month, Sales')
    expect(said(figureText(2, []))).toBe('Figure 2, with no title or labels')
    expect(said(figureCutText('count'))).toBe('Only the first 20 figures are shown.')
    expect(said(figureCutText('size'))).toBe('A figure was too large to show.')
  })
})

describe('“Run all above, then this”', () => {
  const told = (above: AboveNote | null, facts: Partial<StatusFacts> = {}, place: SessionPlace = 'book') =>
    runText({ status: 'done', lang: 'python', mac: false, ms: 12, ...facts }, above, place)
      .map(said)
      .join(' ')
  const example = { page: 2, number: 3 }

  it('says where it has got to, and what Python is loading meanwhile', () => {
    expect(told({ t: 'fetching' }, { status: 'running' })).toBe('Getting the examples above…')
    expect(told({ t: 'running', index: 2, count: 5 }, { status: 'running' })).toBe('Running example 2 of 5 above…')
    expect(told({ t: 'running', index: 1, count: 5 }, { status: 'loading', packages: ['numpy'] })).toBe(
      'Running example 1 of 5 above… Loading numpy. The first time downloads it once.',
    )
    expect(told({ t: 'fetch_failed' }, { status: 'idle' })).toBe(
      'Couldn’t load the examples above. Check your connection and try again.',
    )
  })

  it('says what it ran before this example’s own status', () => {
    expect(told({ t: 'ran', count: 5, errors: [] })).toBe('Ran the 5 examples above. Finished in 12 ms.')
    expect(told({ t: 'ran', count: 1, errors: [] }, { status: 'error', line: 2 })).toBe(
      'Ran the example above. Stopped by an error on line 2.',
    )
    expect(told({ t: 'already_ran' })).toBe('The examples above have already run. Finished in 12 ms.')
    expect(told({ t: 'none' })).toBe('There is no Python example above this one in this chapter. Finished in 12 ms.')
    expect(told({ t: 'none' }, { lang: 'sql' }, 'repository')).toBe(
      'There is no SQL example above this one in this file. Finished in 12 ms.',
    )
    expect(told(null)).toBe('Finished in 12 ms.')
  })

  it('names the example that didn’t finish, and says why', () => {
    expect(told({ t: 'unfinished', example }, { status: 'timeout' })).toBe(
      'Page 2, example 3 didn’t finish. Stopped after 20 seconds. A loop or a timer may never end. ' +
        'Python restarted, so earlier variables are gone.',
    )
    expect(told({ t: 'unfinished', example: { page: null, number: 3 } }, { status: 'stopped', lang: 'sql' })).toBe(
      'Example 3 didn’t finish. Stopped. SQLite restarted, so earlier tables are gone.',
    )
  })

  it('lists an example’s error by its place', () => {
    const message = 'NameError: name ʼdfʼ is not defined'
    expect(said(aboveErrorText({ ...example, message }))).toBe(`Page 2, example 3: ${message}`)
    expect(said(aboveErrorText({ page: null, number: 3, message }))).toBe(`Example 3: ${message}`)
  })

  it('is offered by the hints an earlier example would help with, only when the button is there', () => {
    const name = 'NameError: name ʼdfʼ is not defined'
    const offer = (place: string) => `“Run all above, then this” runs the earlier ones in this ${place}.`
    expect(hint('python', name, 'book', true)).toBe(`${hint('python', name, 'book')} ${offer('chapter')}`)
    expect(hint('sql', 'no such table: t', 'repository', true)).toBe(
      `${hint('sql', 'no such table: t', 'repository')} ${offer('file')}`,
    )
    expect(hint('python', 'ModuleNotFoundError: x', 'book', true)).toBe(hint('python', 'ModuleNotFoundError: x'))
  })
})

describe('in the pseudo-locale', () => {
  const STATUSES = [
    'idle',
    'loading',
    'running',
    'done',
    'error',
    'timeout',
    'stopped',
    'capped',
    'engine_failed',
    'packages_failed',
    'packages_timeout',
    'restarted',
    'left',
    'failed',
  ] as const

  it('leaves no English in any status, hint or line of the dialog', () => {
    const messages: MessageDescriptor[] = [
      ...RUN_LANGS.flatMap((lang) =>
        STATUSES.flatMap((status) => [
          ...statusText({ status, lang, mac: false, ms: 12, packages: ['ńũḿƥý'] }, 'en-XA'),
          ...statusText({ status, lang, mac: true, ms: 1200, empty: true, line: 3 }, 'en-XA'),
        ]),
      ),
      ...RUN_LANGS.flatMap((lang) => [titleText(lang), openLabel(lang)]),
      ...(['book', 'repository'] as const).flatMap((place) => [
        sharedText('python', place),
        sharedText('sql', place),
        nameHint(place),
        tableHint(place),
        aboveHint(place),
        ...(
          [
            { t: 'fetching' },
            { t: 'fetch_failed' },
            { t: 'running', index: 1, count: 2 },
            { t: 'unfinished', example: { page: 2, number: 3 } },
            { t: 'unfinished', example: { page: null, number: 3 } },
            { t: 'ran', count: 1, errors: [] },
            { t: 'ran', count: 5, errors: [] },
            { t: 'already_ran' },
            { t: 'none' },
          ] satisfies AboveNote[]
        ).flatMap((above) => runText({ status: 'done', lang: 'sql', mac: false }, above, place, 'en-XA')),
      ]),
      aboveErrorText({ page: 2, number: 3, message: 'Ńàḿé' }),
      aboveErrorText({ page: null, number: 3, message: 'Ńàḿé' }),
      RUN_ABOVE,
      ABOVE_ERRORS,
      ...Object.values(HINTS),
      pythonHint('en-XA'),
      TYPESCRIPT_NOTE,
      OUTPUT_EMPTY,
      SIGNED_OUT_TEXT,
      ROWS_CUT(200),
      COLUMNS_CUT(50),
      ROWS_CUT(1),
      COLUMNS_CUT(1),
      figureText(1, ['Śàĺéś']),
      figureText(2, []),
      figureCutText('count'),
      figureCutText('size'),
    ]
    const names = ['JavaScript', 'TypeScript', 'Python', 'SQL', 'SQLite', 'Ctrl', 'Enter', 'Folio', 'Node', 'js', 'MB']
    const packages = ['numpy', 'pandas', 'sympy', 'matplotlib']
    /** Intl has no data for the pseudo-locale, so it joins a list of packages with English "and". */
    const intl = ['and']
    expect(
      untranslatedWords(
        messages.map((message) => pseudo._(message)),
        [...names, ...packages, ...intl],
      ),
    ).toEqual([])
  })
})
