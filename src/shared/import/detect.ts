import { type BookBlock, type DraftChapter, LANGUAGE_TAG, type Run } from './blocks.ts'
import type { HtmlItem } from './html.ts'
import { renderBlock } from './render.ts'

export const MIN_CHAPTERS = 3
export const MIN_MEDIAN_WORDS = 100

export type ChapterLevel = 1 | 2 | 3

/** Where a source file starts among a book's items: just before item `at`, in the order the files were read. */
export interface FileStart {
  at: number
  key: string
}

/**
 * Which chapter a source file belongs to. `chapter`: the first chapter that starts after it begins, so a link to the
 * file leads to its heading (Markdown). `text`: the chapter its first text is in, so a file that begins mid-chapter
 * belongs to that chapter (an EPUB's spine, as KOReader names a place by spine file).
 */
export type FileAnchor = 'chapter' | 'text'

/** Whether the file at `starts[index]` begins with text that continues the chapter before it, not a chapter heading. */
function fileContinuesChapter(
  items: readonly HtmlItem[],
  starts: readonly FileStart[],
  index: number,
  level: ChapterLevel,
): boolean {
  const end = starts[index + 1]?.at ?? items.length
  for (let i = starts[index]?.at ?? end; i < end; i++) {
    const item = items[i]
    if (item?.kind === 'block' || (item?.kind === 'heading' && item.level > level)) return true
    if (item?.kind === 'heading' && item.level === level) return false
  }
  return false
}

function pushHeading(blocks: BookBlock[], level: 3 | 4, runs: Run[]): void {
  const heading: BookBlock = { type: 'heading', level, runs }
  if (renderBlock(heading)) blocks.push(heading)
}

/**
 * A file belongs to the first chapter that starts after it begins, or with `text`, to the chapter already open when its
 * first text continues it. A file that starts no chapter before the next file begins belongs to the chapter its text
 * joined.
 */
function splitChapters(
  items: readonly HtmlItem[],
  level: ChapterLevel,
  starts: readonly FileStart[] = [],
  anchor: FileAnchor = 'chapter',
): DraftChapter[] {
  const chapters: DraftChapter[] = []
  let waiting: string[] = []
  let next = 0
  const settle = () => {
    const chapter = chapters.at(-1)
    if (!chapter || !waiting.length) return
    chapter.anchors = [...(chapter.anchors ?? []), ...waiting]
    waiting = []
  }
  const arrive = (upTo: number) => {
    if ((starts[next]?.at ?? Infinity) > upTo) return
    settle()
    for (let start = starts[next]; start && start.at <= upTo; start = starts[++next]) {
      const open = chapters.at(-1)
      if (anchor === 'text' && open && fileContinuesChapter(items, starts, next, level))
        open.anchors = [...(open.anchors ?? []), start.key]
      else waiting.push(start.key)
    }
  }
  for (const [i, item] of items.entries()) {
    arrive(i)
    const current = chapters.at(-1)
    if (item.kind === 'block') {
      current?.blocks.push(item.block)
      continue
    }
    if (item.level === level) {
      chapters.push({ title: item.title, blocks: [] })
      settle()
    } else if (item.level > level && current) {
      pushHeading(current.blocks, item.level === level + 1 ? 3 : 4, item.runs)
    }
  }
  arrive(Infinity)
  settle()
  return withText(chapters)
}

/** Drops chapters with no text, passing their files to the next chapter kept, or the last one at the end. */
function withText(chapters: readonly DraftChapter[]): DraftChapter[] {
  const kept: DraftChapter[] = []
  let carried: string[] = []
  for (const chapter of chapters) {
    const anchors = [...carried, ...(chapter.anchors ?? [])]
    carried = chapter.blocks.length ? [] : anchors
    if (chapter.blocks.length) kept.push(anchors.length ? { ...chapter, anchors } : chapter)
  }
  const last = kept.at(-1)
  if (last && carried.length) last.anchors = [...(last.anchors ?? []), ...carried]
  return kept
}

/** Every item as one chapter, its headings kept as headings inside it. */
export function singleChapter(
  items: readonly HtmlItem[],
  title: string,
  starts: readonly FileStart[] = [],
): DraftChapter[] {
  const top = items.reduce((least, item) => (item.kind === 'heading' && item.level < least ? item.level : least), 7)
  const blocks: BookBlock[] = []
  for (const item of items) {
    if (item.kind === 'block') blocks.push(item.block)
    else pushHeading(blocks, item.level === top ? 3 : 4, item.runs)
  }
  if (!blocks.length) return []
  return starts.length ? [{ title, blocks, anchors: starts.map((s) => s.key) }] : [{ title, blocks }]
}

export function chapterWords(chapter: DraftChapter): number {
  return chapter.blocks.reduce((n, b) => n + (renderBlock(b)?.words ?? 0), 0)
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

export function detectChapterLevel(items: readonly HtmlItem[]): ChapterLevel | null {
  for (const level of [1, 2, 3] as const) {
    const chapters = splitChapters(items, level)
    if (chapters.length >= MIN_CHAPTERS && median(chapters.map(chapterWords)) >= MIN_MEDIAN_WORDS) return level
  }
  return null
}

export function chaptersOf(
  items: readonly HtmlItem[],
  title: string,
  level?: ChapterLevel,
  starts: readonly FileStart[] = [],
  anchor: FileAnchor = 'chapter',
): { chapters: DraftChapter[]; level: ChapterLevel | null } {
  const chosen = level ?? detectChapterLevel(items)
  return chosen
    ? { chapters: splitChapters(items, chosen, starts, anchor), level: chosen }
    : { chapters: singleChapter(items, title, starts), level: null }
}

export function frontMatter(markdown: string): { fields: Record<string, string>; body: string } {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\r?\n?/.exec(markdown)
  if (!match) return { fields: {}, body: markdown }
  const fields: Record<string, string> = {}
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const pair = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (pair?.[1] && pair[2]) fields[pair[1].toLowerCase()] = unquote(pair[2].trim())
  }
  return { fields, body: markdown.slice(match[0].length) }
}

function unquote(value: string): string {
  return /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value
}

export function bookToml(toml: string): Record<string, string> {
  const fields: Record<string, string> = {}
  let section = ''
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim()
    const header = /^\[([^\]]+)\]$/.exec(line)
    if (header) {
      section = (header[1] ?? '').trim()
      continue
    }
    if (section !== 'book') continue
    const pair = /^(title|authors|language|description|isbn|publisher|date|year|series|series_index)\s*=\s*(.+)$/.exec(
      line,
    )
    if (!pair?.[1] || !pair[2]) continue
    const value = pair[2].trim()
    if (pair[1] === 'authors') {
      const names = [...value.matchAll(/"([^"]*)"/g)].map((m) => m[1]).filter(Boolean)
      if (names.length) fields.author = names.join(', ')
    } else fields[pair[1]] = unquote(value)
  }
  return fields
}

export function languageTag(value: string | null | undefined): string | null {
  const tag = value?.trim().replace(/_/g, '-')
  return tag && LANGUAGE_TAG.test(tag) ? tag : null
}

/** The title of a book's only top-level heading, or null when it has none or several. */
export function onlyH1(items: readonly HtmlItem[]): string | null {
  const h1 = items.filter((i) => i.kind === 'heading' && i.level === 1)
  return h1.length === 1 && h1[0]?.kind === 'heading' && h1[0].title ? h1[0].title : null
}

export function titleFromFileName(name: string): string {
  const base = name.split('/').pop() ?? name
  return (
    base
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Untitled'
  )
}
