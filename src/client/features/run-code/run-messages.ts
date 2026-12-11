import { langLabel, type RunLang } from '~/shared/run-code/langs'
import { PYTHON_PACKAGES } from '~/shared/run-code/python-packages'
import { isSessionLang, type SessionPlace } from './run-session'
import { RUN_TIME_LIMIT } from './sandbox/protocol'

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

/** Names in a sentence: "numpy", "numpy and pandas", "numpy, pandas and sympy". */
export function listText(names: readonly string[]): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export const shortcutText = (mac: boolean): string => (mac ? '⌘+Enter' : 'Ctrl+Enter')

export function durationText(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

const engineName = (lang: RunLang) => (lang === 'sql' ? 'SQLite' : langLabel(lang))

/** What a Python or SQL session keeps between examples. */
const stateName = (lang: RunLang) => (lang === 'sql' ? 'tables' : 'variables')

/** Added when a cut-off run takes a session's frame, and its state, with it. */
const lostState = (lang: RunLang) =>
  isSessionLang(lang) ? ` ${engineName(lang)} restarted, so earlier ${stateName(lang)} are gone.` : ''

/** The line under a Python or SQL example's status: what carries over to the next example. */
export const sharedText = (lang: 'python' | 'sql', place: SessionPlace): string =>
  `${lang === 'sql' ? 'Tables' : 'Variables'} carry over between the ${langLabel(lang)} examples you run in this ${place}.`

export function statusText({ status, lang, mac, ms = 0, empty = false, line, packages = [] }: StatusFacts): string {
  switch (status) {
    case 'idle':
      return `Press Run, or ${shortcutText(mac)}.`
    case 'loading':
      if (packages.length)
        return `Loading ${listText(packages)}. The first time downloads ${packages.length === 1 ? 'it' : 'them'} once.`
      return lang === 'python'
        ? 'Getting Python ready. The first time downloads about 12 MB.'
        : `Getting ${engineName(lang)} ready.`
    case 'running':
      return 'Running…'
    case 'done':
      return empty ? `Finished in ${durationText(ms)}, with no output.` : `Finished in ${durationText(ms)}.`
    case 'error':
      return line ? `Stopped by an error on line ${line}.` : 'Stopped by an error.'
    case 'timeout':
      return `Stopped after ${RUN_TIME_LIMIT[lang] / 1000} seconds. A loop or a timer may never end.${lostState(lang)}`
    case 'stopped':
      return `Stopped.${lostState(lang)}`
    case 'capped':
      return `Stopped: the output reached its limit.${lostState(lang)}`
    case 'restarted':
      return `${engineName(lang)} restarted. ${lang === 'sql' ? 'Tables' : 'Variables'} from earlier examples are gone.`
    case 'engine_failed':
      return `Couldn’t get ${engineName(lang)} ready. Check your connection and try again.`
    case 'packages_failed':
      return `Couldn’t load ${listText(packages)}. Check your connection and try again.`
    case 'packages_timeout':
      return `Couldn’t load ${listText(packages)} in time. Check your connection and try again.${lostState(lang)}`
    case 'left':
      return `Stopped: the code runner loaded another page, so it was closed.${lostState(lang)}`
    case 'failed':
      return 'Something went wrong. Try again.'
  }
}

const NODE_ONLY = /\b(require|process) is not defined\b|Cannot find module/
const NO_PAGE = /\b(document|window) is not defined\b/
const MODULE_FAILED =
  /module specifier|dynamically imported module|bare specifier|Importing a module script failed|error loading .*module/i
const NO_NETWORK =
  /Failed to fetch|NetworkError|Failed to parse URL|is not a valid URL|Load failed|Content Security Policy|violates the following/i

export const HINTS = {
  node: 'This example is written for Node.js. Folio runs JavaScript as a browser does, without Node’s modules.',
  page: 'This example works with a web page. Code here runs without one, so it can only print.',
  module: 'Code here can’t load other files or packages. Only this example’s own code runs.',
  network: 'Code here has no network access.',
  python: `Folio runs Python with its standard library, ${listText(PYTHON_PACKAGES)}. This module isn’t one of them.`,
  input: 'input() can’t ask for text here. Put the value in the code instead.',
} as const

/** For a name an earlier example would have defined. */
export const nameHint = (place: SessionPlace) =>
  `Examples in this ${place} share their variables once run. Run the example that defines this name first.`

/** For a table an earlier example would have created. */
export const tableHint = (place: SessionPlace) =>
  `Run the example that creates this table first. Tables stay until you restart SQLite or leave the ${place}.`

export function hintFor(lang: RunLang, message: string, place: SessionPlace = 'book'): string | null {
  if (lang === 'javascript' || lang === 'typescript') {
    if (NODE_ONLY.test(message)) return HINTS.node
    if (NO_PAGE.test(message)) return HINTS.page
    if (MODULE_FAILED.test(message)) return HINTS.module
    if (NO_NETWORK.test(message)) return HINTS.network
    return null
  }
  if (lang === 'python') {
    if (/^ModuleNotFoundError\b/.test(message)) return HINTS.python
    if (/^NameError\b/.test(message)) return nameHint(place)
    if (/input\(\) isn[’']t available/.test(message)) return HINTS.input
    if (NO_NETWORK.test(message)) return HINTS.network
    return null
  }
  return /no such table/.test(message) ? tableHint(place) : null
}

export const titleText = (lang: RunLang): string => `${langLabel(lang)} example`

export const openLabel = (lang: RunLang): string => `Run ${titleText(lang)}`

export const TYPESCRIPT_NOTE = 'Types aren’t checked here. They’re removed, and the code runs as JavaScript.'
export const OUTPUT_EMPTY = 'Output appears here.'
export const SIGNED_OUT_TEXT = 'Sign in to run code.'
export const ROWS_CUT = (rows: number) => `Only the first ${rows} rows are shown.`
export const COLUMNS_CUT = (columns: number) => `Only the first ${columns} columns are shown.`
