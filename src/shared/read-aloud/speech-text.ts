import type { PlayerBook } from '../content/book-page.ts'
import { decodeEntities, withoutReadings } from '../content/html-text.ts'
import { chapterPageHref, pagedHref, pageLabel } from '../content/navigation.ts'
import type { PagePosition } from '../content/position.ts'
import type { Block, BookContent } from '../content/schema.ts'
import { pagedBlockText } from '../highlights/page-text.ts'
import { bracketCitations, isSuperscriptCitation, type TextSpan } from './citations.ts'
import type { SpeechReplacement } from './replacements.ts'

/**
 * `skip` is text read aloud passes over: a note's marker, a citation's number and the list of notes at a page's end.
 * `math` is a formula, said as its `say`.
 */
export type SpeechBlockKind = 'text' | 'heading' | 'code' | 'skip' | 'math'

export interface SpeechBlock {
  start: number
  end: number
  kind: SpeechBlockKind
  /** The block carries on the sentence of the block just before it, in the same element, across a marker or formula. */
  joins?: true
  /** What read aloud says for a formula: the book's alt text, or "equation". */
  say?: string
}

export const MATH_SAY = 'equation'

export interface SpeechPageText {
  text: string
  blocks: SpeechBlock[]
}

export interface SpeechPage extends SpeechPageText {
  position: PagePosition
  href: string
  label: string
}

export interface SpeechChapter {
  index: number
  slug: string | null
  title: string
  number: number | null
  chapterCount: number
  pages: SpeechPage[]
}

const BLOCK_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'pre',
  'td',
  'th',
  'blockquote',
  'figcaption',
  'dt',
  'dd',
])

function kindOf(tag: string): SpeechBlockKind {
  if (tag === 'pre') return 'code'
  return /^h[1-6]$/.test(tag) ? 'heading' : 'text'
}

/** The element a skipped part opens with: a note's marker, or the list of notes paginate adds to a page. */
function skipStart(tag: string, name: string): boolean {
  if (name === 'button') return /\sdata-note[\s=>]/.test(tag)
  return name === 'aside' && /\sclass="notes"/.test(tag)
}

/** What a formula is said as: its `alttext` when the book gave one, else "equation". */
function formulaSay(tag: string): string {
  const alt = /\salttext="([^"]*)"/.exec(tag)?.[1]
  return (alt && decodeEntities(alt).replace(/\s+/g, ' ').trim()) || MATH_SAY
}

const overlaps = (a: TextSpan, b: TextSpan) => a.start < b.end && b.start < a.end

/** The citations in order, those with only spaces between them as one. */
function runsOf(text: string, citations: readonly TextSpan[]): TextSpan[] {
  const runs: TextSpan[] = []
  for (const { start, end } of citations.toSorted((a, b) => a.start - b.start)) {
    const last = runs.at(-1)
    if (last && !text.slice(last.end, start).trim()) last.end = end
    else runs.push({ start, end })
  }
  return runs
}

/**
 * A block split around the citations in it: each run of them becomes a `skip` block, and the pieces join into one
 * sentence. The space before a citation that punctuation follows is skipped with it, so "bark [2]." is said "bark."
 * and not "bark .".
 */
function splitCitations(text: string, block: SpeechBlock, citations: readonly TextSpan[]): SpeechBlock[] {
  const out: SpeechBlock[] = []
  let at = block.start
  const add = (end: number, kind: SpeechBlockKind) => {
    if (end <= at) return
    const piece: SpeechBlock = { start: at, end, kind }
    if (out.length || block.joins) piece.joins = true
    out.push(piece)
    at = end
  }
  for (const { start, end } of runsOf(text, citations)) {
    const lead = text.slice(at, start)
    add(/[.,;:!?)”’]/.test(text[end] ?? '') ? at + lead.trimEnd().length : start, block.kind)
    add(end, 'skip')
  }
  add(block.end, block.kind)
  return out
}

/** The page's prose and heading blocks split around their citations: the superscript ones given, and the bracketed. */
function withoutCitations(
  page: SpeechPageText,
  superscripts: readonly TextSpan[] = [],
  code: readonly TextSpan[] = [],
): SpeechPageText {
  const blocks = page.blocks.flatMap((block) => {
    if (block.kind !== 'text' && block.kind !== 'heading') return block
    const bracketed = bracketCitations(page.text.slice(block.start, block.end))
      .map(({ start, end }) => ({ start: block.start + start, end: block.start + end }))
      .filter((citation) => !superscripts.some((superscript) => overlaps(citation, superscript)))
    const citations = [...superscripts.filter((superscript) => overlaps(superscript, block)), ...bracketed].filter(
      (citation) => !code.some((span) => overlaps(citation, span)),
    )
    return citations.length ? splitCitations(page.text, block, citations) : block
  })
  return { text: page.text, blocks }
}

/** How much of the line before a superscript is looked at: more than a word and the citations after it take. */
const BEFORE_MAX = 200

/** The text without the bracketed citations that end it, nor the space before them. */
function uncited(text: string): string {
  let end = text.length
  for (const citation of bracketCitations(text).reverse()) if (citation.end === end) end = citation.start
  return end < text.length ? text.slice(0, end).trimEnd() : text
}

/** Finds a page's superscript citations and its code while its tags are walked. */
function inlineSpans() {
  const superscripts: (TextSpan & { before: string })[] = []
  const code: TextSpan[] = []
  const opened = new Map<string, number[]>()
  return {
    superscripts,
    code,
    /** Takes a `sup` or `code` tag met at the end of `text`, whose line of prose began at `lineStart`. */
    tag(name: string, closing: boolean, text: string, lineStart: number) {
      if (name !== 'sup' && name !== 'code') return
      const starts = opened.get(name) ?? []
      opened.set(name, starts)
      if (!closing) {
        starts.push(text.length)
        return
      }
      const start = starts.pop()
      if (start === undefined) return
      const span = { start, end: text.length }
      if (name === 'code') {
        code.push(span)
        return
      }
      /** A superscript right after a citation belongs to the same word. */
      const beside = superscripts.at(-1)
      const before =
        beside?.end === start
          ? beside.before
          : uncited(text.slice(Math.max(Math.min(lineStart, start), start - BEFORE_MAX), start))
      if (isSuperscriptCitation(text.slice(start), before)) superscripts.push({ ...span, before })
    },
  }
}

const isInlineKind = (kind: SpeechBlockKind | undefined) => kind === 'skip' || kind === 'math'

function resolveBlockKind(
  skipping: readonly string[],
  formula: string | null,
  ownerTag: string | undefined,
): SpeechBlockKind {
  if (skipping.length) return 'skip'
  if (formula !== null) return 'math'
  return kindOf(ownerTag ?? 'p')
}

function updateBlockStack(open: { tag: string; id: number }[], name: string, closing: boolean, nextId: number): number {
  if (closing) {
    const index = open.findLastIndex((entry) => entry.tag === name)
    if (index >= 0) open.length = index
    return nextId
  }
  open.push({ tag: name, id: nextId })
  return nextId + 1
}

interface PageWalkState {
  text: string
  blocks: SpeechBlock[]
  inline: ReturnType<typeof inlineSpans>
  open: { tag: string; id: number }[]
  skipping: string[]
  formula: string | null
  nextId: number
  current: { block: SpeechBlock; id: number } | null
  /** The element the last text was in, and whether a line break came after it. */
  last: { id: number; broken: boolean }
  /** Where the text in one element since its last line break or formula began: what a superscript can follow. */
  lineStart: number
}

function appendPageText(state: PageWalkState, raw: string): void {
  const chunk = decodeEntities(raw.replace(/&nbsp;/gi, ' '))
  if (!chunk) return
  const owner = state.open.at(-1)
  const start = state.text.length
  state.text += chunk
  const id = owner?.id ?? -1
  if (state.last.id !== id || state.last.broken) state.lineStart = start
  if (state.current && state.current.id === id && state.current.block.end === start) {
    state.current.block.end = state.text.length
  } else {
    const kind = resolveBlockKind(state.skipping, state.formula, owner?.tag)
    const block: SpeechBlock = { start, end: state.text.length, kind }
    if (kind === 'math') block.say = state.formula ?? MATH_SAY
    const before = state.blocks.at(-1)
    const marker = isInlineKind(kind) || isInlineKind(before?.kind)
    if (marker && before && state.last.id === id && !state.last.broken && before.end === start) block.joins = true
    state.blocks.push(block)
    state.current = { block, id }
  }
  state.last.id = id
  state.last.broken = false
}

function handlePageTag(state: PageWalkState, rawTag: string): void {
  const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(rawTag)
  const name = tag?.[2]?.toLowerCase() ?? ''
  const closing = Boolean(tag?.[1])
  state.inline.tag(name, closing, state.text, state.lineStart)
  if (name === 'br') {
    state.current = null
    state.last.broken = true
    return
  }
  if (name === 'math') {
    state.formula = closing ? null : formulaSay(rawTag)
    state.current = null
    state.lineStart = state.text.length
  }
  if (closing && state.skipping.at(-1) === name) {
    state.skipping.pop()
    state.current = null
  } else if (!closing && skipStart(rawTag, name)) {
    state.skipping.push(name)
    state.current = null
  }
  if (!BLOCK_TAGS.has(name)) return
  state.nextId = updateBlockStack(state.open, name, closing, state.nextId)
  state.current = null
}

export function chapterPageBlocks(pageHtml: string): SpeechPageText {
  const html = withoutReadings(pageHtml)
  const state: PageWalkState = {
    text: '',
    blocks: [],
    inline: inlineSpans(),
    open: [],
    skipping: [],
    formula: null,
    nextId: 0,
    current: null,
    last: { id: Number.NaN, broken: true },
    lineStart: 0,
  }
  let at = 0
  for (const match of html.matchAll(/<[^>]*>/g)) {
    appendPageText(state, html.slice(at, match.index))
    at = match.index + match[0].length
    handlePageTag(state, match[0])
  }
  appendPageText(state, html.slice(at))
  return withoutCitations({ text: state.text, blocks: state.blocks }, state.inline.superscripts, state.inline.code)
}

export function pagedPageBlocks(blocks: readonly Block[]): SpeechPageText {
  let text = ''
  const spans: SpeechBlock[] = []
  for (const block of blocks) {
    const start = text.length
    text += pagedBlockText(block)
    if (text.length > start)
      spans.push({ start, end: text.length, kind: block.type === 'heading' ? 'heading' : 'text' })
  }
  return withoutCitations({ text, blocks: spans })
}

export function speechChapter(content: BookContent, chapterIndex: number): SpeechChapter | null {
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0) return null
  if (content.kind === 'chapter') {
    const chapter = content.chapters[chapterIndex]
    return chapter ? chapterBookChapter(content.slug, chapter, chapterIndex, content.chapters.length) : null
  }
  const chapter = content.chapters[chapterIndex]
  if (!chapter) return null
  return {
    index: chapterIndex,
    slug: null,
    title: chapter.title,
    number: null,
    chapterCount: content.chapters.length,
    pages: content.pages
      .filter((p) => p.pageNumber >= chapter.startPage && p.pageNumber <= chapter.endPage)
      .map((page) => ({
        position: { printedPage: page.pageNumber },
        href: pagedHref(content.slug, page.pageNumber),
        label: pageLabel({ printedPage: page.pageNumber }),
        ...pagedPageBlocks(page.blocks),
      })),
  }
}

export function chapterBookChapter(
  bookSlug: string,
  chapter: { slug: string; title: string; pages: readonly string[] },
  chapterIndex: number,
  chapterCount: number,
): SpeechChapter {
  return {
    index: chapterIndex,
    slug: chapter.slug,
    title: chapter.title,
    number: chapterIndex + 1,
    chapterCount,
    pages: chapter.pages.map((html, i) => ({
      position: { chapter: chapter.slug, page: i + 1 },
      href: chapterPageHref(bookSlug, chapter.slug, i + 1),
      label: pageLabel({ chapterIndex, page: i + 1 }),
      ...chapterPageBlocks(html),
    })),
  }
}

export interface SpeechBook extends PlayerBook {
  language: string
  chapterTitles: string[]
}

export interface SpeechChapterData {
  book: SpeechBook
  chapter: SpeechChapter
  /** The signed-in reader's pronunciation list, as the server has it now. Left out when signed out or offline. */
  replacements?: SpeechReplacement[]
}
