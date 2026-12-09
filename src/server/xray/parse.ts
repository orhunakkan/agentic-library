import '@tanstack/react-start/server-only'
import { codePointCount } from '~/shared/lib/code-point-count'
import { isObject, isOneOf } from '~/shared/lib/json-shape'
import { foldText } from '~/shared/lib/search'
import { XRAY_KINDS, type XrayChapterEntry } from '~/shared/xray/contract'
import { ALIASES_MAX, ENTRIES_PER_CHAPTER_MAX, NAME_MAX, NOTE_MAX } from '~/shared/xray/limits'
import { cut } from '../ask/context.ts'

const isText = (value: unknown): value is string => typeof value === 'string'

/** A name as it is kept: trimmed, with one space for any run of whitespace; null when empty or over NAME_MAX. */
function nameOf(value: string): string | null {
  const name = value.replace(/\s+/g, ' ').trim()
  return name && codePointCount(name) <= NAME_MAX ? name : null
}

/** One entry as the model wrote it, trimmed; null when a field is missing or the wrong type, or the name too long. */
function entryOf(item: unknown): XrayChapterEntry | null {
  if (!isObject(item) || !isText(item.name) || !isText(item.note) || !isOneOf(item.kind, XRAY_KINDS)) return null
  if (!Array.isArray(item.aliases) || !item.aliases.every(isText)) return null
  const name = nameOf(item.name)
  if (!name) return null
  const note = item.note.trim()
  return {
    name,
    kind: item.kind,
    aliases: item.aliases.map(nameOf).filter((a) => a !== null),
    note: codePointCount(note) <= NOTE_MAX ? note : cut(note, NOTE_MAX - 1),
  }
}

/** The aliases to keep: each once, case folded, none the same as the name, at most ALIASES_MAX. */
function keptAliases(name: string, aliases: readonly string[]): string[] {
  const seen = new Set([foldText(name)])
  const kept: string[] = []
  for (const alias of aliases) {
    const folded = foldText(alias)
    if (seen.has(folded) || kept.length >= ALIASES_MAX) continue
    seen.add(folded)
    kept.push(alias)
  }
  return kept
}

/**
 * A chapter's entries from the model's answer to XRAY_SCHEMA: each checked, trimmed and within the limits, an
 * over-long note cut at a word, and each name once, case and accents folded, the first kept with every alias. At most
 * ENTRIES_PER_CHAPTER_MAX are kept, and no more than four times that are read. Null when the answer isn't
 * `{ entries: [...] }`.
 */
export function parseChapterEntries(value: unknown): XrayChapterEntry[] | null {
  if (!isObject(value) || !Array.isArray(value.entries)) return null
  const byName = new Map<string, XrayChapterEntry>()
  const items = value.entries.slice(0, ENTRIES_PER_CHAPTER_MAX * 4)
  for (const item of items) {
    const entry = entryOf(item)
    if (!entry) continue
    const key = foldText(entry.name)
    const kept = byName.get(key)
    if (kept) kept.aliases.push(...entry.aliases)
    else if (byName.size < ENTRIES_PER_CHAPTER_MAX) byName.set(key, entry)
  }
  return [...byName.values()].map((entry) => ({ ...entry, aliases: keptAliases(entry.name, entry.aliases) }))
}
