import {
  type BookBlock,
  type DraftChapter,
  type InlineStyle,
  LIST_DEPTH_MAX,
  type ListBlock,
  type ListItem,
  type TextRun,
} from '../blocks.ts'
import { readingOrder } from './columns.ts'
import { pageLines, removeFurniture } from './lines.ts'
import { pageRegions } from './regions.ts'
import { type BodyStyle, bodyStyle, styleKinds, styleTable } from './styles.ts'
import type {
  LineRun,
  PdfLayoutReport,
  PdfLine,
  PdfOutlineEntry,
  PdfOverrides,
  PdfPage,
  PdfStyle,
  Region,
  StyleKind,
} from './types.ts'

export const PARAGRAPH_GAP = 1.4
export const INDENT = 0.8
export const SHORT_LINE = 0.75
export const HANGING_SLACK = 2
export const FRONT_MATTER = 'Front matter'
export const NOTES = 'Notes'

export interface PdfLayout {
  chapters: DraftChapter[]
  regions: Region[]
  styles: PdfStyle[]
  report: PdfLayoutReport
}

interface Frame {
  left: number
  width: number
  gap: number
}

interface Entry {
  line: PdfLine
  kind: StyleKind
  frame: Frame
}

type Item = { entry: Entry } | { region: Region; index: number }

type Element =
  | { type: 'title'; text: string; page: number; y: number }
  | { type: 'block'; block: BookBlock; page: number; y: number }
  | { type: 'note'; runs: TextRun[]; page: number; y: number }

const BULLET = /^\s*([•◦▪‣∙●○■□–*])(\s+|$)/u
const NUMBERED = /^\s*(\d{1,3}[.)]|[a-z][.)]|\((?:[ivxlc]{1,6}|\d{1,3}|[a-z])\))(\s+|$)/
const ENDS_SENTENCE = /([.?!:]|["”’»])\s*$/u
const NOTE_MARKER = /^\s*(\d{1,3}|[*†‡§¶]{1,3}|[a-z])(?=\s|$)/u

const isHeading = (kind: StyleKind): kind is 'chapter' | 'h3' | 'h4' =>
  kind === 'chapter' || kind === 'h3' || kind === 'h4'

function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] as number
}

function mode(values: readonly number[]): number | null {
  const counts = new Map<number, number>()
  for (const v of values) {
    const rounded = Math.round(v * 2) / 2
    counts.set(rounded, (counts.get(rounded) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null
}

function pageFrames(
  lines: readonly PdfLine[],
  page: PdfPage,
  columns: number,
  body: BodyStyle,
): (line: PdfLine) => Frame {
  const middle = page.width / 2
  const side = (line: PdfLine) => {
    if (columns < 2) return 0
    if (line.x < middle && line.x + line.width > middle) return 2
    return line.x + line.width / 2 > middle ? 1 : 0
  }
  const frames = [0, 1, 2].map((s): Frame => {
    const own = lines.filter((l) => side(l) === s && (s === 2 || l.style === body.style))
    const left = mode(own.map((l) => l.x)) ?? Math.min(...lines.map((l) => l.x), page.width)
    const right = Math.max(...own.map((l) => l.x + l.width), left + body.size)
    const gaps = own.slice(1).flatMap((l, i) => {
      const gap = l.y - (own[i] as PdfLine).y
      return gap > 0 && gap < body.size * 3 ? [gap] : []
    })
    return { left, width: right - left, gap: median(gaps) ?? body.size * 1.2 }
  })
  return (line) => frames[side(line)] as Frame
}

function lineRuns(line: PdfLine): TextRun[] {
  const baseFont = line.runs.find((r) => r.style === line.style)?.font
  return line.runs.map((r) => {
    const style = runStyle(r, baseFont)
    return style ? { text: r.text, style } : { text: r.text }
  })
}

function runStyle(run: LineRun, baseFont: string | undefined): InlineStyle | undefined {
  if (run.sup) return 'sup'
  if (run.mono && run.font !== baseFont) return 'code'
  if (run.font === baseFont) return undefined
  if (run.bold) return 'strong'
  if (run.italic) return 'em'
  return undefined
}

function joinRuns(into: TextRun[], next: readonly TextRun[]): void {
  const last = into.at(-1)
  const first = next[0]
  if (last && first) {
    if (last.style !== 'code' && /\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(first.text))
      last.text = last.text.slice(0, -1)
    else into.push({ text: ' ' })
  }
  into.push(...next)
}

function detachStyledSpaces(runs: readonly TextRun[]): TextRun[] {
  const split: TextRun[] = []
  for (const run of runs) {
    const text = run.style === 'code' ? run.text : run.text.replace(/\s+/g, ' ')
    if (!run.style) {
      split.push({ text })
      continue
    }
    const [, lead = '', inner = '', trail = ''] = /^(\s*)(.*?)(\s*)$/su.exec(text) ?? []
    if (lead) split.push({ text: ' ' })
    if (inner) split.push({ text: inner, style: run.style })
    if (trail) split.push({ text: ' ' })
  }
  return split
}

function mergeAdjacentRuns(runs: readonly TextRun[]): TextRun[] {
  const merged: TextRun[] = []
  for (const run of runs) {
    const last = merged.at(-1)
    if (last && last.style === run.style) {
      last.text = run.style ? last.text + run.text : (last.text + run.text).replace(/ {2,}/g, ' ')
    } else merged.push({ ...run })
  }
  return merged
}

function tidy(runs: readonly TextRun[]): TextRun[] {
  const merged = mergeAdjacentRuns(detachStyledSpaces(runs))
  const first = merged[0]
  if (first && !first.style) first.text = first.text.trimStart()
  const end = merged.at(-1)
  if (end && !end.style) end.text = end.text.trimEnd()
  return merged.filter((r) => r.text)
}

const runsText = (runs: readonly TextRun[]) =>
  runs
    .map((r) => r.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()

function dropLeading(runs: readonly TextRun[], count: number): TextRun[] {
  let left = count
  const out: TextRun[] = []
  for (const run of runs) {
    if (left > 0) {
      const take = Math.min(left, run.text.length)
      left -= take
      const rest = run.text.slice(take)
      if (rest) out.push({ ...run, text: rest })
    } else out.push(run)
  }
  return out
}

function blankLinesBetween(previous: PdfLine | undefined, line: PdfLine, leading: number): number {
  if (!previous || !leading || line.page !== previous.page) return 0
  return Math.max(0, Math.min(Math.round((line.y - previous.y) / leading) - 1, 3))
}

function codeLineText(line: PdfLine, left: number, charWidth: number): string {
  let text = ''
  for (const run of line.runs) {
    const column = Math.max(0, Math.round((run.x - left) / charWidth))
    if (column > text.length) text += ' '.repeat(column - text.length)
    else if (text && !/\s$/.test(text) && !/^\s/.test(run.text)) text += ' '
    text += run.text
  }
  return text.trimEnd()
}

function codeText(entries: readonly Entry[]): string {
  const runs = entries.flatMap((entry) => entry.line.runs).filter((run) => run.text.trim().length > 1)
  const charWidth = median(runs.map((run) => run.width / run.text.length)) ?? 5
  const left = entries.reduce((least, entry) => Math.min(least, entry.line.x), Number.POSITIVE_INFINITY)
  const gaps = entries.slice(1).flatMap((entry, i) => {
    const before = (entries[i] as Entry).line
    return entry.line.page === before.page && entry.line.y > before.y ? [entry.line.y - before.y] : []
  })
  const leading = median(gaps) ?? 0
  const lines: string[] = []
  let previous: PdfLine | undefined
  for (const { line } of entries) {
    for (let i = blankLinesBetween(previous, line, leading); i > 0; i--) lines.push('')
    lines.push(codeLineText(line, left, charWidth))
    previous = line
  }
  return lines.join('\n')
}

interface ItemStart {
  ordered: boolean
  length: number
  markerX: number
  textX: number
}

function itemStart(line: PdfLine): ItemStart | null {
  const match = BULLET.exec(line.text) ?? NUMBERED.exec(line.text)
  if (!match) return null
  const ordered = !BULLET.test(line.text)
  const length = match[0].length
  const first = line.runs[0] as LineRun
  const after = first.text.trim().length <= match[0].trim().length ? line.runs[1] : undefined
  const textX = after ? after.x : first.x + (first.width * length) / Math.max(first.text.length, 1)
  if (!line.text.slice(length).trim()) return null
  return { ordered, length, markerX: line.x, textX }
}

interface OpenList {
  block: ListBlock
  markerX: number
  textX: number
}

interface Walk {
  elements: Element[]
  notes: Element[]
}

function footnoteLines(entries: readonly Entry[], body: BodyStyle): Set<PdfLine> {
  const notes = new Set<PdfLine>()
  const bodyBottom = Math.max(...entries.filter((e) => e.line.style === body.style).map((e) => e.line.y), 0)
  const markers = new Set(
    entries.flatMap((e) => e.line.runs.filter((r) => r.sup).map((r) => r.text.trim())).filter(Boolean),
  )
  if (!markers.size) return notes
  let open: PdfLine | null = null
  for (const { line, kind } of entries) {
    const below = line.y > bodyBottom && line.size < body.size - 0.25 && kind !== 'drop'
    const marker = NOTE_MARKER.exec(line.text)?.[1]
    if (below && marker && markers.has(marker)) {
      notes.add(line)
      open = line
    } else if (below && open && line.style === open.style) notes.add(line)
    else open = null
  }
  return notes
}

const entryAt = (entry: Entry) => ({ page: entry.line.page, y: entry.line.y })

function regionElement(region: Region, index: number): Element {
  const block: BookBlock = {
    type: 'image',
    image: index + 1,
    alt: region.alt,
    ...(region.caption ? { caption: [{ text: region.caption }] } : {}),
  }
  return { type: 'block', block, page: region.page, y: region.box.y }
}

function noteRuns(line: PdfLine, marker: RegExpExecArray): TextRun[] {
  return [
    { text: (marker[1] as string).trim(), style: 'sup' },
    { text: ' ' },
    ...dropLeading(lineRuns(line), marker[0].length),
  ]
}

function continuesHeading(heading: { entry: Entry; text: string[] }, entry: Entry): boolean {
  const last = heading.entry.line
  const { line } = entry
  return (
    heading.entry.kind === entry.kind &&
    last.style === line.style &&
    last.page === line.page &&
    line.y - last.y < line.size * 1.8
  )
}

function opensListItem(
  items: readonly Item[],
  lists: readonly OpenList[],
  start: ItemStart,
  index: number,
  page: number,
): boolean {
  if (lists.some((list) => Math.abs(list.markerX - start.markerX) <= HANGING_SLACK)) return true
  const next = items.slice(index + 1).find((later): later is { entry: Entry } => 'entry' in later)
  if (!next) return false
  const { line } = next.entry
  if (next.entry.kind !== 'body' || line.page !== page) return false
  return Math.abs(line.x - start.textX) <= HANGING_SLACK || itemStart(line) !== null
}

function addListItem(lists: OpenList[], entry: Entry, start: ItemStart, elements: Element[]): void {
  while (lists.length && (lists.at(-1) as OpenList).markerX > start.markerX + HANGING_SLACK) lists.pop()
  const current = lists.at(-1)
  const runs = tidy(dropLeading(lineRuns(entry.line), start.length))
  const listItem: ListItem = { runs }
  if (
    current &&
    Math.abs(current.markerX - start.markerX) <= HANGING_SLACK &&
    current.block.ordered === start.ordered
  ) {
    current.block.items.push(listItem)
    current.textX = start.textX
  } else if (current && start.markerX > current.markerX + HANGING_SLACK && lists.length < LIST_DEPTH_MAX) {
    const nested: ListBlock = { type: 'list', ordered: start.ordered, items: [listItem] }
    const parent = current.block.items.at(-1) as ListItem
    parent.lists = [...(parent.lists ?? []), nested]
    lists.push({ block: nested, markerX: start.markerX, textX: start.textX })
  } else {
    lists.length = 0
    const block: ListBlock = { type: 'list', ordered: start.ordered, items: [listItem] }
    lists.push({ block, markerX: start.markerX, textX: start.textX })
    elements.push({ type: 'block', block, ...entryAt(entry) })
  }
}

function appendToListItem(openList: OpenList, line: PdfLine): void {
  const last = openList.block.items.at(-1) as ListItem
  const joined = [...(last.runs as TextRun[])]
  joinRuns(joined, lineRuns(line))
  last.runs = tidy(joined)
}

interface WalkState {
  elements: Element[]
  notes: Element[]
  paragraph: { entries: Entry[]; runs: TextRun[] } | null
  code: Entry[]
  lists: OpenList[]
  heading: { entry: Entry; text: string[] } | null
  note: { entry: Entry; runs: TextRun[] } | null
  waiting: Element[]
}

function flushParagraph(state: WalkState): void {
  if (state.paragraph) {
    const runs = tidy(state.paragraph.runs)
    const first = state.paragraph.entries[0] as Entry
    if (runsText(runs)) state.elements.push({ type: 'block', block: { type: 'paragraph', runs }, ...entryAt(first) })
    state.paragraph = null
  }
  state.elements.push(...state.waiting)
  state.waiting = []
}

function flushCode(state: WalkState): void {
  const first = state.code[0]
  if (first) {
    const text = codeText(state.code)
    if (text.trim()) state.elements.push({ type: 'block', block: { type: 'code', text }, ...entryAt(first) })
  }
  state.code = []
}

function flushHeading(state: WalkState): void {
  if (!state.heading) return
  const text = state.heading.text.join(' ').replace(/\s+/g, ' ').trim()
  const { entry } = state.heading
  state.heading = null
  if (!text) return
  if (entry.kind === 'chapter') {
    state.elements.push({ type: 'title', text, ...entryAt(entry) })
    return
  }
  state.elements.push({
    type: 'block',
    block: { type: 'heading', level: entry.kind === 'h3' ? 3 : 4, runs: [{ text }] },
    ...entryAt(entry),
  })
}

function flushNote(state: WalkState): void {
  if (!state.note) return
  state.notes.push({ type: 'note', runs: tidy(state.note.runs), ...entryAt(state.note.entry) })
  state.note = null
}

function flushAll(state: WalkState): void {
  flushHeading(state)
  flushParagraph(state)
  flushCode(state)
  state.lists = []
}

function walkRegion(state: WalkState, region: Region, index: number): void {
  const element = regionElement(region, index)
  flushHeading(state)
  flushCode(state)
  state.lists = []
  if (state.paragraph) state.waiting.push(element)
  else state.elements.push(element)
}

function appendFootnote(state: WalkState, entry: Entry): void {
  const { line } = entry
  const marker = NOTE_MARKER.exec(line.text)
  if (marker) {
    flushNote(state)
    state.note = { entry, runs: noteRuns(line, marker) }
  } else if (state.note) joinRuns(state.note.runs, lineRuns(line))
}

function appendHeading(state: WalkState, entry: Entry): void {
  if (state.heading && continuesHeading(state.heading, entry)) {
    state.heading.text.push(entry.line.text)
    return
  }
  flushAll(state)
  state.heading = { entry, text: [entry.line.text] }
}

function tryAppendList(state: WalkState, items: readonly Item[], index: number, entry: Entry): boolean {
  const { line } = entry
  const start = itemStart(line)
  if (start && opensListItem(items, state.lists, start, index, line.page)) {
    flushParagraph(state)
    addListItem(state.lists, entry, start, state.elements)
    return true
  }
  const openList = state.lists.at(-1)
  if (openList && Math.abs(line.x - openList.textX) <= HANGING_SLACK) {
    appendToListItem(openList, line)
    return true
  }
  return false
}

function appendParagraph(state: WalkState, entry: Entry): void {
  if (state.paragraph && continuesParagraph(state.paragraph.entries.at(-1) as Entry, entry)) {
    joinRuns(state.paragraph.runs, lineRuns(entry.line))
    state.paragraph.entries.push(entry)
    return
  }
  flushParagraph(state)
  state.paragraph = { entries: [entry], runs: lineRuns(entry.line) }
}

function walkEntry(
  state: WalkState,
  items: readonly Item[],
  index: number,
  entry: Entry,
  notesOf: ReadonlySet<PdfLine>,
): void {
  const { line, kind } = entry
  if (kind === 'drop') return

  if (notesOf.has(line)) {
    appendFootnote(state, entry)
    return
  }
  flushNote(state)

  if (isHeading(kind)) {
    appendHeading(state, entry)
    return
  }
  flushHeading(state)

  if (kind === 'code') {
    flushParagraph(state)
    state.lists = []
    state.code.push(entry)
    return
  }
  flushCode(state)

  if (tryAppendList(state, items, index, entry)) return
  state.lists = []

  appendParagraph(state, entry)
}

function walk(items: readonly Item[], notesOf: ReadonlySet<PdfLine>): Walk {
  const state: WalkState = {
    elements: [],
    notes: [],
    paragraph: null,
    code: [],
    lists: [],
    heading: null,
    note: null,
    waiting: [],
  }
  for (let index = 0; index < items.length; index++) {
    const item = items[index] as Item
    if ('region' in item) walkRegion(state, item.region, item.index)
    else walkEntry(state, items, index, item.entry, notesOf)
  }
  flushNote(state)
  flushHeading(state)
  flushParagraph(state)
  flushCode(state)
  return { elements: state.elements, notes: state.notes }
}

function continuesParagraph(previous: Entry, next: Entry): boolean {
  const previousLine = previous.line
  const nextLine = next.line
  if (previousLine.style !== nextLine.style) return false
  const { frame } = next
  if (nextLine.x - frame.left > INDENT * nextLine.size) return false
  const short = previousLine.x + previousLine.width - previous.frame.left < SHORT_LINE * previous.frame.width
  if (short && ENDS_SENTENCE.test(previousLine.text)) return false
  const sameFrame = previousLine.page === nextLine.page && previous.frame === frame && nextLine.y > previousLine.y
  return !sameFrame || nextLine.y - previousLine.y <= PARAGRAPH_GAP * frame.gap
}

const normal = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

function usableOutline(outline: readonly PdfOutlineEntry[], pages: readonly PdfPage[]): PdfOutlineEntry[] {
  const numbers = new Set(pages.map((p) => p.number))
  const entries = outline
    .filter((e) => numbers.has(e.page) && e.title.trim())
    .sort((a, b) => a.page - b.page || a.y - b.y)
  return entries.length >= 2 ? entries : []
}

function withNotes(blocks: BookBlock[], notes: readonly Element[]): BookBlock[] {
  if (!notes.length) return blocks
  return [
    ...blocks,
    { type: 'heading', level: 4, runs: [{ text: NOTES }] },
    ...notes.flatMap((n): BookBlock[] => (n.type === 'note' ? [{ type: 'paragraph', runs: n.runs }] : [])),
  ]
}

const before = (a: { page: number; y: number }, b: { page: number; y: number }) =>
  a.page < b.page || (a.page === b.page && a.y < b.y)

interface ChapterBucket {
  title: string
  blocks: BookBlock[]
  notes: Element[]
}

function chapterIndexAt(at: { page: number; y: number }, starts: readonly { page: number; y: number }[]): number {
  let index = 0
  for (let i = 0; i < starts.length; i++) if (!before(at, starts[i] as { page: number; y: number })) index = i + 1
  return index
}

function finalizeChapters(chapters: readonly ChapterBucket[]): DraftChapter[] {
  return chapters.map((c) => ({ title: c.title, blocks: withNotes(c.blocks, c.notes) })).filter((c) => c.blocks.length)
}

function byOutline(
  elements: readonly Element[],
  notes: readonly Element[],
  entries: readonly PdfOutlineEntry[],
): DraftChapter[] {
  const starts = entries.map((e) => ({ title: e.title.trim(), page: e.page, y: e.y - 2 }))
  const chapters: ChapterBucket[] = [
    { title: FRONT_MATTER, blocks: [], notes: [] },
    ...starts.map((s) => ({ title: s.title, blocks: [], notes: [] })),
  ]
  for (const element of elements) {
    const chapter = chapters[chapterIndexAt(element, starts)] as ChapterBucket
    if (element.type === 'title') {
      if (!chapter.blocks.length && normal(element.text) === normal(chapter.title)) continue
      chapter.blocks.push({ type: 'heading', level: 3, runs: [{ text: element.text }] })
    } else if (element.type === 'block') chapter.blocks.push(element.block)
  }
  for (const note of notes) chapters[chapterIndexAt(note, starts)]?.notes.push(note)
  return finalizeChapters(chapters)
}

function byHeadings(elements: readonly Element[], notes: readonly Element[], title: string): DraftChapter[] {
  const titles = elements.filter((e) => e.type === 'title')
  if (!titles.length) {
    const blocks = elements.flatMap((e) => (e.type === 'block' ? [e.block] : []))
    return blocks.length ? [{ title, blocks: withNotes(blocks, notes) }] : []
  }
  const chapters: ChapterBucket[] = [{ title: FRONT_MATTER, blocks: [], notes: [] }]
  for (const element of elements) {
    if (element.type === 'title') chapters.push({ title: element.text, blocks: [], notes: [] })
    else if (element.type === 'block') (chapters.at(-1) as ChapterBucket).blocks.push(element.block)
  }
  for (const note of notes) chapters[chapterIndexAt(note, titles)]?.notes.push(note)
  return finalizeChapters(chapters)
}

function chapterMode(
  entries: readonly PdfOutlineEntry[],
  elements: readonly Element[],
  overrides: PdfOverrides,
): PdfLayoutReport['chapters'] {
  if (entries.length && overrides.chapters !== 'headings') return 'outline'
  return elements.some((e) => e.type === 'title') ? 'headings' : 'single'
}

function collectPageItems(
  pages: readonly PdfPage[],
  ordered: readonly { lines: PdfLine[]; columns: number }[],
  kinds: ReadonlyMap<string, StyleKind>,
  body: BodyStyle,
): { items: Item[]; regions: Region[]; notes: Set<PdfLine> } {
  const regions: Region[] = []
  const items: Item[] = []
  const notes = new Set<PdfLine>()
  pages.forEach((page, i) => {
    const { lines, columns } = ordered[i] as { lines: PdfLine[]; columns: number }
    const found = pageRegions(page, lines, kinds, body)
    const frameOf = pageFrames(lines, page, columns, body)
    const entries: Entry[] = []
    for (const pageItem of found.items) {
      if ('region' in pageItem) {
        items.push({ region: pageItem.region, index: regions.length })
        regions.push(pageItem.region)
      } else {
        const { line } = pageItem
        const entry: Entry = { line, kind: kinds.get(line.style) ?? 'body', frame: frameOf(line) }
        entries.push(entry)
        items.push({ entry })
      }
    }
    for (const note of footnoteLines(entries, body)) notes.add(note)
  })
  return { items, regions, notes }
}

export function layoutPdf(
  allPages: readonly PdfPage[],
  outline: readonly PdfOutlineEntry[],
  overrides: PdfOverrides = {},
  title = 'Untitled',
): PdfLayout {
  const range = overrides.pages
  const pages = range ? allPages.filter((p) => p.number >= range.first && p.number <= range.last) : [...allPages]

  const built = pages.map(pageLines)
  const furniture = removeFurniture(built, pages)
  const body = bodyStyle(furniture.pages)
  const ordered = furniture.pages.map((lines) => readingOrder(lines, body))
  const styles = styleTable(
    ordered.map((o) => o.lines),
    body,
  )
  const kinds = styleKinds(styles, overrides.styles)

  const { items, regions, notes } = collectPageItems(pages, ordered, kinds, body)

  const { elements, notes: footnotes } = walk(items, notes)
  const entries = usableOutline(outline, pages)
  const mode = chapterMode(entries, elements, overrides)
  const chapters = mode === 'outline' ? byOutline(elements, footnotes, entries) : byHeadings(elements, footnotes, title)

  return {
    chapters,
    regions,
    styles,
    report: {
      pages: pages.length,
      chapters: mode,
      hasOutline: entries.length > 0,
      twoColumnPages: ordered.filter((o) => o.columns > 1).length,
      furniturePages: furniture.furniturePages,
      pictures: regions.length,
    },
  }
}
