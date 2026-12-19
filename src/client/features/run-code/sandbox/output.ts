import { MAX_ALL_FIGURE_BYTES, MAX_FIGURES } from './figure'
import type { FigureCut, OutputEntry, OutputLevel } from './protocol'

export const MAX_OUTPUT_ENTRIES = 1_000
export const MAX_OUTPUT_CHARS = 100_000
export const MAX_LINE_CHARS = 10_000
export const MAX_TABLE_ROWS = 200
export const MAX_TABLE_COLUMNS = 50

export type ShownEntry =
  | { t: 'line'; level: OutputLevel; text: string; indent: number }
  | { t: 'table'; columns: string[]; rows: string[][]; hiddenRows: number; hiddenColumns: number }
  /** `number` is the figure's place among the run's figures, from 1. */
  | { t: 'figure'; png: Uint8Array<ArrayBuffer>; width: number; labels: string[]; number: number }
  | { t: 'figure_cut'; reason: FigureCut }

export interface Output {
  shown: ShownEntry[]
  count: number
  chars: number
  /** The run's figures so far, and their bytes, those a clear took away included. */
  figures: number
  figureBytes: number
  capped: boolean
}

export const EMPTY_OUTPUT: Output = { shown: [], count: 0, chars: 0, figures: 0, figureBytes: 0, capped: false }

export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

const lengthOf = (texts: readonly string[]): number => texts.reduce((total, text) => total + text.length, 0)

function charsOf(entry: ShownEntry): number {
  switch (entry.t) {
    case 'line':
      return entry.text.length
    case 'table':
      return lengthOf(entry.columns) + entry.rows.reduce((total, row) => total + lengthOf(row), 0)
    case 'figure':
      return lengthOf(entry.labels)
    case 'figure_cut':
      return 0
  }
}

/** An entry as it is shown, `figures` being how many the run has with it. */
function shownOf(entry: Exclude<OutputEntry, { t: 'clear' }>, figures: number): ShownEntry {
  if (entry.t === 'line') return { ...entry, text: cut(entry.text, MAX_LINE_CHARS) }
  if (entry.t === 'figure') return { ...entry, number: figures }
  if (entry.t === 'figure_cut') return entry
  const width = Math.max(entry.columns.length, ...entry.rows.map((r) => r.length))
  const cells = (row: string[]) => row.slice(0, MAX_TABLE_COLUMNS).map((c) => cut(c, MAX_LINE_CHARS))
  return {
    t: 'table',
    columns: cells(entry.columns),
    rows: entry.rows.slice(0, MAX_TABLE_ROWS).map(cells),
    hiddenRows: Math.max(0, entry.rows.length - MAX_TABLE_ROWS),
    hiddenColumns: Math.max(0, width - MAX_TABLE_COLUMNS),
  }
}

export function appendOutput(state: Output, entries: readonly OutputEntry[]): Output {
  if (state.capped || entries.length === 0) return state
  let { count, chars, figures, figureBytes } = state
  let shown = [...state.shown]
  const cap = (): Output => ({ shown, count, chars, figures, figureBytes, capped: true })
  for (const entry of entries) {
    if (count >= MAX_OUTPUT_ENTRIES) return cap()
    count++
    if (entry.t === 'clear') {
      shown = []
      continue
    }
    if (entry.t === 'figure') {
      /** The worker stops before either limit, so only code posting figures of its own gets here. */
      if (figures >= MAX_FIGURES || figureBytes + entry.png.byteLength > MAX_ALL_FIGURE_BYTES) return cap()
      figures++
      figureBytes += entry.png.byteLength
    }
    const next = shownOf(entry, figures)
    const size = charsOf(next)
    const room = MAX_OUTPUT_CHARS - chars
    if (size > room) {
      if (next.t === 'line' && room > 0) shown.push({ ...next, text: cut(next.text, room) })
      chars = MAX_OUTPUT_CHARS
      return cap()
    }
    chars += size
    shown.push(next)
  }
  return { shown, count, chars, figures, figureBytes, capped: false }
}
