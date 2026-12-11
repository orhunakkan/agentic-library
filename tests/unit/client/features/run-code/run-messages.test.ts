import { describe, expect, it } from 'vitest'
import {
  COLUMNS_CUT,
  durationText,
  HINTS,
  hintFor,
  OUTPUT_EMPTY,
  openLabel,
  ROWS_CUT,
  SIGNED_OUT_TEXT,
  sharedText,
  shortcutText,
  statusText,
  TYPESCRIPT_NOTE,
  titleText,
} from '~/client/features/run-code/run-messages'
import { RUN_LANGS } from '~/shared/run-code/langs'

const js = { lang: 'javascript', mac: false } as const

describe('statusText', () => {
  it('says each state', () => {
    expect(statusText({ ...js, status: 'idle' })).toBe('Press Run, or Ctrl+Enter.')
    expect(statusText({ ...js, status: 'idle', mac: true })).toBe('Press Run, or ⌘+Enter.')
    expect(statusText({ status: 'loading', lang: 'python', mac: false })).toBe(
      'Getting Python ready. The first time downloads about 12 MB.',
    )
    expect(statusText({ status: 'loading', lang: 'sql', mac: false })).toBe('Getting SQLite ready.')
    expect(statusText({ ...js, status: 'running' })).toBe('Running…')
    expect(statusText({ ...js, status: 'done', ms: 12 })).toBe('Finished in 12 ms.')
    expect(statusText({ ...js, status: 'done', ms: 1400 })).toBe('Finished in 1.4 s.')
    expect(statusText({ ...js, status: 'done', ms: 12, empty: true })).toBe('Finished in 12 ms, with no output.')
    expect(statusText({ ...js, status: 'error', line: 3 })).toBe('Stopped by an error on line 3.')
    expect(statusText({ ...js, status: 'error' })).toBe('Stopped by an error.')
    expect(statusText({ ...js, status: 'timeout' })).toBe('Stopped after 5 seconds. A loop or a timer may never end.')
    expect(statusText({ status: 'timeout', lang: 'typescript', mac: false })).toBe(
      'Stopped after 5 seconds. A loop or a timer may never end.',
    )
    expect(statusText({ ...js, status: 'stopped' })).toBe('Stopped.')
    expect(statusText({ ...js, status: 'capped' })).toBe('Stopped: the output reached its limit.')
    expect(statusText({ status: 'engine_failed', lang: 'python', mac: false })).toBe(
      'Couldn’t get Python ready. Check your connection and try again.',
    )
    expect(statusText({ status: 'engine_failed', lang: 'sql', mac: false })).toBe(
      'Couldn’t get SQLite ready. Check your connection and try again.',
    )
    expect(statusText({ ...js, status: 'failed' })).toBe('Something went wrong. Try again.')
  })

  it('says a book’s Python or SQL state is gone when a run is cut off or restarted', () => {
    const python = { lang: 'python', mac: false } as const
    const sql = { lang: 'sql', mac: false } as const
    expect(statusText({ ...python, status: 'restarted' })).toBe(
      'Python restarted. Variables from earlier examples are gone.',
    )
    expect(statusText({ ...sql, status: 'restarted' })).toBe('SQLite restarted. Tables from earlier examples are gone.')
    expect(statusText({ ...python, status: 'timeout' })).toBe(
      'Stopped after 20 seconds. A loop or a timer may never end. Python restarted, so earlier variables are gone.',
    )
    expect(statusText({ ...sql, status: 'stopped' })).toBe('Stopped. SQLite restarted, so earlier tables are gone.')
    expect(statusText({ ...sql, status: 'left' })).toBe(
      'Stopped: the code runner loaded another page, so it was closed. SQLite restarted, so earlier tables are gone.',
    )
    expect(statusText({ ...js, status: 'left' })).toBe(
      'Stopped: the code runner loaded another page, so it was closed.',
    )
    expect(statusText({ ...python, status: 'capped' })).toBe(
      'Stopped: the output reached its limit. Python restarted, so earlier variables are gone.',
    )
    expect(statusText({ ...js, status: 'stopped' })).toBe('Stopped.')
  })

  it('says what carries over between examples, in a book or a repository', () => {
    expect(sharedText('python', 'book')).toBe('Variables carry over between the Python examples you run in this book.')
    expect(sharedText('sql', 'book')).toBe('Tables carry over between the SQL examples you run in this book.')
    expect(sharedText('python', 'repository')).toBe(
      'Variables carry over between the Python examples you run in this repository.',
    )
  })

  it('names the packages it loads, and the ones it couldn’t', () => {
    const python = { lang: 'python', mac: false } as const
    expect(statusText({ ...python, status: 'loading', packages: ['numpy'] })).toBe(
      'Loading numpy. The first time downloads it once.',
    )
    expect(statusText({ ...python, status: 'loading', packages: ['numpy', 'pandas'] })).toBe(
      'Loading numpy and pandas. The first time downloads them once.',
    )
    expect(statusText({ ...python, status: 'loading', packages: ['numpy', 'pandas', 'sympy'] })).toBe(
      'Loading numpy, pandas and sympy. The first time downloads them once.',
    )
    expect(statusText({ ...python, status: 'loading', packages: [] })).toBe(
      'Getting Python ready. The first time downloads about 12 MB.',
    )
    expect(statusText({ ...python, status: 'packages_failed', packages: ['numpy'] })).toBe(
      'Couldn’t load numpy. Check your connection and try again.',
    )
    expect(statusText({ ...python, status: 'packages_timeout', packages: ['pandas'] })).toBe(
      'Couldn’t load pandas in time. Check your connection and try again. Python restarted, so earlier variables are gone.',
    )
    expect(statusText({ ...python, status: 'packages_failed', packages: ['sympy', 'pandas'] })).toBe(
      'Couldn’t load sympy and pandas. Check your connection and try again.',
    )
  })

  it('writes durations in milliseconds, then seconds', () => {
    expect([0, 0.4, 999, 1000, 1449, 12_345].map(durationText)).toEqual([
      '0 ms',
      '0 ms',
      '999 ms',
      '1.0 s',
      '1.4 s',
      '12.3 s',
    ])
    expect(shortcutText(false)).toBe('Ctrl+Enter')
  })
})

describe('hintFor', () => {
  it('explains what the page causes, by language', () => {
    for (const lang of ['javascript', 'typescript'] as const) {
      expect(hintFor(lang, 'ReferenceError: require is not defined')).toBe(HINTS.node)
      expect(hintFor(lang, 'ReferenceError: process is not defined')).toBe(HINTS.node)
      expect(hintFor(lang, "Error: Cannot find module 'fs'")).toBe(HINTS.node)
      expect(hintFor(lang, 'ReferenceError: document is not defined')).toBe(HINTS.page)
      expect(hintFor(lang, 'ReferenceError: window is not defined')).toBe(HINTS.page)
      expect(hintFor(lang, 'TypeError: Failed to resolve module specifier "lodash".')).toBe(HINTS.module)
      expect(hintFor(lang, 'TypeError: Failed to fetch dynamically imported module: blob:null/1')).toBe(HINTS.module)
      expect(hintFor(lang, 'TypeError: The specifier “x” was a bare specifier')).toBe(HINTS.module)
      expect(hintFor(lang, 'TypeError: Importing a module script failed.')).toBe(HINTS.module)
      expect(hintFor(lang, 'TypeError: Failed to fetch')).toBe(HINTS.network)
      expect(hintFor(lang, 'TypeError: NetworkError when attempting to fetch resource.')).toBe(HINTS.network)
      expect(hintFor(lang, "TypeError: Failed to execute 'fetch': Failed to parse URL from /account")).toBe(
        HINTS.network,
      )
      expect(hintFor(lang, 'TypeError: Load failed')).toBe(HINTS.network)
      expect(hintFor(lang, 'TypeError: ten is not a function')).toBeNull()
    }
  })

  it('explains Python’s missing modules, input() and the network', () => {
    expect(hintFor('python', "ModuleNotFoundError: No module named 'scipy'")).toBe(HINTS.python)
    expect(HINTS.python).toBe(
      'Folio runs Python with its standard library, numpy, pandas and sympy. This module isn’t one of them.',
    )
    expect(hintFor('python', "RuntimeError: input() isn't available here")).toBe(HINTS.input)
    expect(hintFor('python', 'JsException: TypeError: Failed to fetch')).toBe(HINTS.network)
    expect(hintFor('python', 'ZeroDivisionError: division by zero')).toBeNull()
    expect(hintFor('python', 'require is not defined')).toBeNull()
  })

  it('points to the example that defines a name or creates a table', () => {
    expect(hintFor('python', "NameError: name 'df' is not defined")).toBe(
      'Examples in this book share their variables once run. Run the example that defines this name first.',
    )
    expect(hintFor('python', "NameError: name 'df' is not defined", 'repository')).toBe(
      'Examples in this repository share their variables once run. Run the example that defines this name first.',
    )
    expect(hintFor('sql', 'Error in statement 2: no such table: employees')).toBe(
      'Run the example that creates this table first. Tables stay until you restart SQLite or leave the book.',
    )
    expect(hintFor('sql', 'Error in statement 2: no such table: employees', 'repository')).toBe(
      'Run the example that creates this table first. Tables stay until you restart SQLite or leave the repository.',
    )
    expect(hintFor('sql', 'Error in statement 1: near "selec": syntax error')).toBeNull()
  })

  it('has a full sentence for every hint', () => {
    for (const hint of Object.values(HINTS)) expect(hint).toMatch(/^[A-Zi].*\.$/)
    expect(Object.keys(HINTS)).not.toContain('table')
  })
})

describe('the dialog’s other copy', () => {
  it('names each language’s example', () => {
    expect(RUN_LANGS.map(titleText)).toEqual([
      'JavaScript example',
      'TypeScript example',
      'Python example',
      'SQL example',
    ])
    expect(openLabel('sql')).toBe('Run SQL example')
    expect(TYPESCRIPT_NOTE).toBe('Types aren’t checked here. They’re removed, and the code runs as JavaScript.')
    expect(OUTPUT_EMPTY).toBe('Output appears here.')
    expect(SIGNED_OUT_TEXT).toBe('Sign in to run code.')
    expect([ROWS_CUT(200), COLUMNS_CUT(50)]).toEqual([
      'Only the first 200 rows are shown.',
      'Only the first 50 columns are shown.',
    ])
  })
})
