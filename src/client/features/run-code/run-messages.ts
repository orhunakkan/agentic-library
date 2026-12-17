import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { langLabel, type RunLang } from '~/shared/run-code/langs'
import { PYTHON_PACKAGES } from '~/shared/run-code/python-packages'
import { isSessionLang, type SessionPlace } from './run-session'
import { MAX_FIGURES } from './sandbox/figure'
import { type FigureCut, RUN_TIME_LIMIT } from './sandbox/protocol'

export type RunStatus =
  | 'idle'
  | 'loading'
  | 'running'
  | 'done'
  | 'error'
  | 'timeout'
  | 'stopped'
  | 'capped'
  | 'engine_failed'
  | 'packages_failed'
  | 'packages_timeout'
  | 'restarted'
  | 'left'
  | 'failed'

export interface StatusFacts {
  status: RunStatus
  lang: RunLang
  mac: boolean
  ms?: number
  empty?: boolean
  line?: number
  /** The packages being loaded, or that couldn't be. */
  packages?: readonly string[]
}

/** Names in a sentence, joined as `locale` joins a list: "numpy", "numpy and pandas", "numpy, pandas and sympy". */
export function listText(names: readonly string[], locale = 'en'): string {
  return new Intl.ListFormat(intlLocale(locale), { type: 'conjunction' }).format(names)
}

export const shortcutText = (mac: boolean): string => (mac ? '⌘+Enter' : 'Ctrl+Enter')

/** A run's length: whole milliseconds under a second, else seconds to one decimal, written as `locale` writes them. */
function finishedText(ms: number, empty: boolean, locale: string): MessageDescriptor {
  if (ms < 1000) {
    const shown = Math.max(0, Math.round(ms))
    return empty ? msg`Finished in ${shown} ms, with no output.` : msg`Finished in ${shown} ms.`
  }
  const seconds = new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(ms / 1000)
  return empty ? msg`Finished in ${seconds} s, with no output.` : msg`Finished in ${seconds} s.`
}

const engineName = (lang: RunLang) => (lang === 'sql' ? 'SQLite' : langLabel(lang))

/** The sentence added when a cut-off run takes a session's frame, and its state, with it. */
function lostState(lang: RunLang): MessageDescriptor[] {
  if (!isSessionLang(lang)) return []
  return [
    lang === 'sql'
      ? msg`SQLite restarted, so earlier tables are gone.`
      : msg`Python restarted, so earlier variables are gone.`,
  ]
}

/** The line under a Python or SQL example's status: what carries over to the next example. */
export function sharedText(lang: 'python' | 'sql', place: SessionPlace): MessageDescriptor {
  if (lang === 'sql')
    return place === 'book'
      ? msg`Tables carry over between the SQL examples you run in this book.`
      : msg`Tables carry over between the SQL examples you run in this repository.`
  return place === 'book'
    ? msg`Variables carry over between the Python examples you run in this book.`
    : msg`Variables carry over between the Python examples you run in this repository.`
}

/** The run's status, as one or two sentences, for a page in `locale`. */
export function statusText(
  { status, lang, mac, ms = 0, empty = false, line, packages = [] }: StatusFacts,
  locale = 'en',
): MessageDescriptor[] {
  const engine = engineName(lang)
  const list = listText(packages, locale)
  switch (status) {
    case 'idle': {
      const shortcut = shortcutText(mac)
      return [msg`Press Run, or ${shortcut}.`]
    }
    case 'loading':
      if (packages.length)
        return [
          msg`${plural(packages.length, {
            one: `Loading ${list}. The first time downloads it once.`,
            other: `Loading ${list}. The first time downloads them once.`,
          })}`,
        ]
      return [
        lang === 'python'
          ? msg`Getting Python ready. The first time downloads about 12 MB.`
          : msg`Getting ${engine} ready.`,
      ]
    case 'running':
      return [msg`Running…`]
    case 'done':
      return [finishedText(ms, empty, locale)]
    case 'error':
      return [line ? msg`Stopped by an error on line ${line}.` : msg`Stopped by an error.`]
    case 'timeout': {
      const seconds = RUN_TIME_LIMIT[lang] / 1000
      return [
        msg`${plural(seconds, {
          one: 'Stopped after # second. A loop or a timer may never end.',
          other: 'Stopped after # seconds. A loop or a timer may never end.',
        })}`,
        ...lostState(lang),
      ]
    }
    case 'stopped':
      return [msg`Stopped.`, ...lostState(lang)]
    case 'capped':
      return [msg`Stopped: the output reached its limit.`, ...lostState(lang)]
    case 'restarted':
      return [
        lang === 'sql'
          ? msg`SQLite restarted. Tables from earlier examples are gone.`
          : msg`${engine} restarted. Variables from earlier examples are gone.`,
      ]
    case 'engine_failed':
      return [msg`Couldn’t get ${engine} ready. Check your connection and try again.`]
    case 'packages_failed':
      return [msg`Couldn’t load ${list}. Check your connection and try again.`]
    case 'packages_timeout':
      return [msg`Couldn’t load ${list} in time. Check your connection and try again.`, ...lostState(lang)]
    case 'left':
      return [msg`Stopped: the code runner loaded another page, so it was closed.`, ...lostState(lang)]
    case 'failed':
      return [msg`Something went wrong. Try again.`]
  }
}

const NODE_ONLY = /\b(require|process) is not defined\b|Cannot find module/
const NO_PAGE = /\b(document|window) is not defined\b/
const MODULE_FAILED =
  /module specifier|dynamically imported module|bare specifier|Importing a module script failed|error loading .*module/i
const NO_NETWORK =
  /Failed to fetch|NetworkError|Failed to parse URL|is not a valid URL|Load failed|Content Security Policy|violates the following/i

export const HINTS = {
  node: msg`This example is written for Node.js. Folio runs JavaScript as a browser does, without Node’s modules.`,
  page: msg`This example works with a web page. Code here runs without one, so it can only print.`,
  module: msg`Code here can’t load other files or packages. Only this example’s own code runs.`,
  network: msg`Code here has no network access.`,
  input: msg`input() can’t ask for text here. Put the value in the code instead.`,
} as const satisfies Record<string, MessageDescriptor>

/** For a module Python doesn't have: the packages it does, listed as `locale` lists them. */
export function pythonHint(locale = 'en'): MessageDescriptor {
  const packages = listText(PYTHON_PACKAGES, locale)
  return msg`Folio runs Python with its standard library, ${packages}. This module isn’t one of them.`
}

/** For a name an earlier example would have defined. */
export const nameHint = (place: SessionPlace): MessageDescriptor =>
  place === 'book'
    ? msg`Examples in this book share their variables once run. Run the example that defines this name first.`
    : msg`Examples in this repository share their variables once run. Run the example that defines this name first.`

/** For a table an earlier example would have created. */
export const tableHint = (place: SessionPlace): MessageDescriptor =>
  place === 'book'
    ? msg`Run the example that creates this table first. Tables stay until you restart SQLite or leave the book.`
    : msg`Run the example that creates this table first. Tables stay until you restart SQLite or leave the repository.`

/** What may help with a run that stopped on `message`, in the examples of a `place`, for a page in `locale`. */
export function hintFor(
  lang: RunLang,
  message: string,
  place: SessionPlace = 'book',
  locale = 'en',
): MessageDescriptor | null {
  if (lang === 'javascript' || lang === 'typescript') {
    if (NODE_ONLY.test(message)) return HINTS.node
    if (NO_PAGE.test(message)) return HINTS.page
    if (MODULE_FAILED.test(message)) return HINTS.module
    if (NO_NETWORK.test(message)) return HINTS.network
    return null
  }
  if (lang === 'python') {
    if (/^ModuleNotFoundError\b/.test(message)) return pythonHint(locale)
    if (/^NameError\b/.test(message)) return nameHint(place)
    if (/input\(\) isn[’']t available/.test(message)) return HINTS.input
    if (NO_NETWORK.test(message)) return HINTS.network
    return null
  }
  return /no such table/.test(message) ? tableHint(place) : null
}

/** The run dialog's title. */
export function titleText(lang: RunLang): MessageDescriptor {
  const language = langLabel(lang)
  return msg`${language} example`
}

/** The name of an example's Run button, which opens the dialog. */
export function openLabel(lang: RunLang): MessageDescriptor {
  const language = langLabel(lang)
  return msg`Run ${language} example`
}

export const TYPESCRIPT_NOTE: MessageDescriptor = msg`Types aren’t checked here. They’re removed, and the code runs as JavaScript.`
export const OUTPUT_EMPTY: MessageDescriptor = msg`Output appears here.`
export const SIGNED_OUT_TEXT: MessageDescriptor = msg`Sign in to run code.`

/** Under a table cut to its first `rows`. */
export const ROWS_CUT = (rows: number): MessageDescriptor =>
  msg`${plural(rows, { one: 'Only the first row is shown.', other: 'Only the first # rows are shown.' })}`

/** Under a table cut to its first `columns`. */
export const COLUMNS_CUT = (columns: number): MessageDescriptor =>
  msg`${plural(columns, { one: 'Only the first column is shown.', other: 'Only the first # columns are shown.' })}`

/** A figure's alt text: its titles and labels, the only words the code gives for the picture. */
export function figureText(number: number, labels: readonly string[]): MessageDescriptor {
  const words = labels.join(', ')
  return words ? msg`Figure ${number}: ${words}` : msg`Figure ${number}, with no title or labels`
}

/** In place of the figures that were left out. */
export const figureCutText = (reason: FigureCut): MessageDescriptor =>
  reason === 'count'
    ? msg`${plural(MAX_FIGURES, {
        one: 'Only the first figure is shown.',
        other: 'Only the first # figures are shown.',
      })}`
    : msg`A figure was too large to show.`
