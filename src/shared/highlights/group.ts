import type { HighlightColor } from './colors.ts'
import type { HighlightStyle } from './styles.ts'

export interface HighlightPlace {
  chapterIndex: number
  chapterTitle: string
  chapter: string | null
  page: number
  pageHref: string
  href: string
  label: string
  position: number
  start: number
  end: number
}

export interface HighlightView {
  id: string
  color: HighlightColor
  style: HighlightStyle
  note: string | null
  /** Its tags, as `normaliseTag` keeps them, in the order the reader gave them. */
  tags: string[]
  text: string
  status: 'ok' | 'moved' | 'missing'
  place: HighlightPlace | null
  createdAt: string
  updatedAt: string
}

export interface ChapterGroup<T extends HighlightView> {
  chapterIndex: number
  chapterTitle: string
  highlights: T[]
}

const byAge = (a: HighlightView, b: HighlightView) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function inReadingOrder<T extends HighlightView>(highlights: readonly T[]): T[] {
  return [...highlights].sort((a, b) => {
    if (a.place && b.place) return a.place.position - b.place.position || a.place.start - b.place.start || byAge(a, b)
    if (a.place || b.place) return a.place ? -1 : 1
    return byAge(a, b)
  })
}

export function groupByChapter<T extends HighlightView>(
  highlights: readonly T[],
): {
  chapters: ChapterGroup<T>[]
  missing: T[]
} {
  const chapters: ChapterGroup<T>[] = []
  const missing: T[] = []
  for (const highlight of inReadingOrder(highlights)) {
    if (!highlight.place) {
      missing.push(highlight)
      continue
    }
    const last = chapters.at(-1)
    if (last?.chapterIndex === highlight.place.chapterIndex) last.highlights.push(highlight)
    else
      chapters.push({
        chapterIndex: highlight.place.chapterIndex,
        chapterTitle: highlight.place.chapterTitle,
        highlights: [highlight],
      })
  }
  return { chapters, missing }
}
