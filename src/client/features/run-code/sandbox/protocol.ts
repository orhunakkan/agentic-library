import { isInt, isObject } from '~/shared/lib/json-shape'
import type { RunLang } from '~/shared/run-code/langs'
import { isFigurePng } from './figure'

export const MAX_RUN_CODE = 100_000

export const RUN_TIME_LIMIT: Record<RunLang, number> = {
  javascript: 5_000,
  typescript: 5_000,
  python: 20_000,
  sql: 5_000,
}

export const ENGINE_LOAD_LIMIT = 60_000

export type Engine = 'python' | 'sqlite'
export type OutputLevel = 'log' | 'info' | 'warn' | 'error'

/** Why a run's figures were left out: it drew too many, or one was too large. */
export type FigureCut = 'count' | 'size'

export type OutputEntry =
  | { t: 'line'; level: OutputLevel; text: string; indent: number }
  | { t: 'table'; columns: string[]; rows: string[][] }
  /** A picture the code drew: `width` is how wide it is shown, and `labels` are the titles written in it. */
  | { t: 'figure'; png: Uint8Array<ArrayBuffer>; width: number; labels: string[] }
  | { t: 'figure_cut'; reason: FigureCut }
  | { t: 'clear' }

export interface RunError {
  message: string
  line?: number
}

export type FrameLang = 'javascript' | 'python' | 'sql'

export interface RunRequest {
  kind: 'run'
  id: string
  lang: FrameLang
  code: string
  engineBase: string
  /** Each import name of the Python packages Folio serves, to its package: `PYTHON_IMPORTS`, which the worker can't import. */
  imports: Record<string, string>
}

export type FrameMessage =
  | { kind: 'ready' }
  | { kind: 'loading'; id: string; engine: Engine; packages?: string[] }
  | { kind: 'started'; id: string }
  | { kind: 'output'; id: string; entries: OutputEntry[] }
  | { kind: 'done'; id: string; ms: number; error?: RunError }
  | { kind: 'failed'; id: string; reason: 'engine' | 'worker' | 'packages' }

const MAX_ENTRIES = 1_000
const MAX_TEXT = 20_000
const MAX_ROWS = 1_000
const MAX_COLUMNS = 100
const MAX_INDENT = 100
const MAX_ID = 64
const MAX_LABELS = 10
const MAX_LABEL = 200
const FIGURE_CUTS: readonly unknown[] = ['count', 'size'] satisfies FigureCut[]
const LEVELS: readonly string[] = ['log', 'info', 'warn', 'error']
const MAX_PACKAGES = 20
const PACKAGE_NAME = /^[A-Za-z0-9_.-]{1,50}$/
const FAILURES: readonly string[] = ['engine', 'worker', 'packages']

type Fields = Record<string, unknown>

function hasKeys(value: Fields, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value)
  return required.every((k) => keys.includes(k)) && keys.every((k) => required.includes(k) || optional.includes(k))
}

const isText = (value: unknown, max = MAX_TEXT): value is string => typeof value === 'string' && value.length <= max
const isId = (value: unknown): value is string => isText(value, MAX_ID) && value.length > 0
const isTextRow = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) && value.length <= max && value.every((cell) => isText(cell))

const isPackages = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= MAX_PACKAGES &&
  value.every((name) => typeof name === 'string' && PACKAGE_NAME.test(name))

function isEntry(value: unknown): value is OutputEntry {
  if (!isObject(value)) return false
  switch (value.t) {
    case 'line':
      return (
        hasKeys(value, ['t', 'level', 'text', 'indent']) &&
        LEVELS.includes(value.level as string) &&
        isText(value.text) &&
        isInt(value.indent, 0, MAX_INDENT)
      )
    case 'table':
      return (
        hasKeys(value, ['t', 'columns', 'rows']) &&
        isTextRow(value.columns, MAX_COLUMNS) &&
        Array.isArray(value.rows) &&
        value.rows.length <= MAX_ROWS &&
        value.rows.every((row) => isTextRow(row, MAX_COLUMNS))
      )
    case 'figure':
      return (
        hasKeys(value, ['t', 'png', 'width', 'labels']) &&
        isFigurePng(value.png) &&
        typeof value.width === 'number' &&
        Number.isFinite(value.width) &&
        value.width > 0 &&
        Array.isArray(value.labels) &&
        value.labels.length <= MAX_LABELS &&
        value.labels.every((label) => isText(label, MAX_LABEL))
      )
    case 'figure_cut':
      return hasKeys(value, ['t', 'reason']) && FIGURE_CUTS.includes(value.reason)
    case 'clear':
      return hasKeys(value, ['t'])
    default:
      return false
  }
}

function isRunError(value: unknown): value is RunError {
  if (!isObject(value) || !hasKeys(value, ['message'], ['line']) || !isText(value.message)) return false
  return value.line === undefined || isInt(value.line, 1, 10_000_000)
}

export function parseFrameMessage(value: unknown): FrameMessage | null {
  if (!isObject(value)) return null
  const { kind, id } = value
  if (kind === 'ready') return hasKeys(value, ['kind']) ? { kind } : null
  if (!isId(id)) return null
  switch (kind) {
    case 'loading': {
      const { engine, packages } = value
      if (!hasKeys(value, ['kind', 'id', 'engine'], ['packages'])) return null
      if (engine !== 'python' && engine !== 'sqlite') return null
      if (packages === undefined) return { kind, id, engine }
      return engine === 'python' && isPackages(packages) ? { kind, id, engine, packages } : null
    }
    case 'started':
      return hasKeys(value, ['kind', 'id']) ? { kind, id } : null
    case 'output': {
      const { entries } = value
      if (!hasKeys(value, ['kind', 'id', 'entries']) || !Array.isArray(entries) || entries.length > MAX_ENTRIES)
        return null
      return entries.every(isEntry) ? { kind, id, entries } : null
    }
    case 'done': {
      const { ms, error } = value
      if (!hasKeys(value, ['kind', 'id', 'ms'], ['error'])) return null
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
      if (error === undefined) return { kind, id, ms }
      if (!isRunError(error)) return null
      return {
        kind,
        id,
        ms,
        error: error.line ? { message: error.message, line: error.line } : { message: error.message },
      }
    }
    case 'failed':
      return hasKeys(value, ['kind', 'id', 'reason']) && FAILURES.includes(value.reason as string)
        ? { kind, id, reason: value.reason as 'engine' | 'worker' | 'packages' }
        : null
    default:
      return null
  }
}
