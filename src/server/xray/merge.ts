import '@tanstack/react-start/server-only'
import { foldText } from '~/shared/lib/search'
import { XRAY_KINDS, type XrayChapterEntry, type XrayEntry } from '~/shared/xray/contract'
import { KNOWN_NAMES_MAX } from '~/shared/xray/limits'

/** One built chapter's entries, as stored. */
export interface ChapterEntries {
  chapterIndex: number
  chapterTitle: string
  entries: readonly XrayChapterEntry[]
}

/**
 * The index as the reader sees it: the chapters' entries merged, in reading order. Two entries are the same when
 * their names, or a name and an alias, match with case and accents folded. The first chapter's name and kind are
 * kept, and every other name and alias becomes an alias. Each chapter adds at most one note to an entry. Sorted by
 * kind, people first, then by name.
 */
export function mergeChapters(rows: readonly ChapterEntries[]): XrayEntry[] {
  const entries: XrayEntry[] = []
  const byKey = new Map<string, XrayEntry>()
  const known = (merged: XrayEntry, name: string) => {
    const key = foldText(name)
    if (!byKey.has(key)) byKey.set(key, merged)
    if (key !== foldText(merged.name) && !merged.aliases.some((a) => foldText(a) === key)) merged.aliases.push(name)
  }
  for (const row of rows.toSorted((a, b) => a.chapterIndex - b.chapterIndex)) {
    for (const entry of row.entries) {
      const names = [entry.name, ...entry.aliases]
      let merged = names.map((n) => byKey.get(foldText(n))).find((found) => found !== undefined)
      if (!merged) {
        merged = { name: entry.name, kind: entry.kind, aliases: [], firstChapter: row.chapterIndex, notes: [] }
        entries.push(merged)
      }
      for (const name of names) known(merged, name)
      if (merged.notes.at(-1)?.chapter !== row.chapterIndex)
        merged.notes.push({ chapter: row.chapterIndex, chapterTitle: row.chapterTitle, note: entry.note })
    }
  }
  const kindOrder = (entry: XrayEntry) => XRAY_KINDS.indexOf(entry.kind)
  return entries.sort(
    (a, b) => kindOrder(a) - kindOrder(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  )
}

/** The names and aliases sent with the next chapter, so the model reuses them: the most-noted entries' first. */
export function knownNames(entries: readonly XrayEntry[]): string[] {
  return entries
    .toSorted((a, b) => b.notes.length - a.notes.length)
    .flatMap((entry) => [entry.name, ...entry.aliases])
    .slice(0, KNOWN_NAMES_MAX)
}

/** The first names that fit in `maxChars`, each counted with the line break it is sent with. */
export function namesWithin(names: readonly string[], maxChars: number): string[] {
  const kept: string[] = []
  let chars = 0
  for (const name of names) {
    chars += name.length + 1
    if (chars > maxChars) break
    kept.push(name)
  }
  return kept
}
