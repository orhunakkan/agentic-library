/** What an X-Ray entry is: a person, a place, or a term the book uses. */
export type XrayKind = 'person' | 'place' | 'term'

export const XRAY_KINDS = ['person', 'place', 'term'] as const satisfies readonly XrayKind[]

/** What one chapter says about one entry, as the model answers it. */
export interface XrayChapterEntry {
  name: string
  kind: XrayKind
  aliases: string[]
  /** About this chapter only, at most NOTE_MAX characters. */
  note: string
}

/** One chapter's note on an entry. `chapter` is the chapter's index, from 0. */
export interface XrayNote {
  chapter: number
  chapterTitle: string
  note: string
}

/** An entry as the X-Ray tab shows it: every chapter's note on it, merged, in reading order. */
export interface XrayEntry {
  name: string
  kind: XrayKind
  aliases: string[]
  /** The index of the first chapter that notes it. */
  firstChapter: number
  notes: XrayNote[]
}
