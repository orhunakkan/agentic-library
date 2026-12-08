import type { DraftChapter } from '../import/blocks.ts'
import { chapterTargets } from '../import/draft.ts'

/**
 * Which saved chapter each spine item of an EPUB starts in, so a KOReader place, which names a spine item
 * (`DocFragment[k + 1]`), can be read as a chapter. Entry `k` is the 0-based position of that chapter among
 * `chapters`, the chapters as saved, or null when the item's text was dropped.
 */
export function fragmentMap(spine: readonly string[], chapters: readonly DraftChapter[]): (number | null)[] {
  const targets = chapterTargets(chapters)
  return spine.map((path) => {
    const chapterNumber = targets.get(path)
    return chapterNumber === undefined ? null : chapterNumber - 1
  })
}
