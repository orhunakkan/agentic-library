import type { BookPage } from '../highlights/page-text.ts'
import { MAX_CLIP_TEXT, MB } from '../import/limits.ts'
import type { ChapterMap } from './chapter-map.ts'
import { MAX_FILE_MS } from './limits.ts'

/** The most clips one audiobook keeps: a long book narrated sentence by sentence. */
export const MAX_OVERLAY_CLIPS = 50_000
/** The most clips the importer sends in one request. */
export const CLIP_BATCH = 2_000
/** The characters, not counting whitespace, searched past the last match for the next clip. */
export const MATCH_WINDOW = 5_000
/**
 * A clip at least this long, not counting whitespace, that isn't within the window is looked for in the rest of the
 * book, so a long passage the narration skips doesn't lose every clip after it. A shorter one ("Yes.") could be
 * anywhere, so it is only looked for in the window.
 */
export const RESYNC_MIN = 30
/**
 * After this many full-book searches in a row find nothing, as when the audiobook is paired with another edition or
 * translation, clips are looked for only in the window until one is found there again. It bounds the work to a few
 * passes over the book, not one for each of 50,000 clips.
 */
export const RESYNC_MISSES = 20

/** The largest request `POST /account/books/<id>/overlay` takes. */
export const OVERLAY_REQUEST_BYTES = 1 * MB

/** A clip as the importer sends it: its text, and the audiobook file (numbered from 1) and stretch that narrate it. */
export interface OverlayClipInput {
  text: string
  file: number
  beginMs: number
  endMs: number
}

/**
 * The body of `POST /account/books/<audiobook id>/overlay`: a batch of clips, `from` being the first one's number in
 * the narration, or the ebook to find them in (pairing the two if they aren't).
 */
export type OverlayRequest =
  | { intent: 'clips'; from: number; clips: OverlayClipInput[] }
  | { intent: 'match'; ebook: string }

/** A clip's text as it can be stored: one to `MAX_CLIP_TEXT` characters, well-formed, with no NUL, which Postgres refuses. */
export const isClipText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length >= 1 &&
  value.length <= MAX_CLIP_TEXT &&
  value.isWellFormed() &&
  !value.includes('\u0000')

/** A clip's end as it can be stored: within the longest audio file an audiobook takes. */
export const isClipEnd = (endMs: number) => endMs <= MAX_FILE_MS

/** A matched clip of one ebook chapter, as the reader marks it while the paired audiobook plays. */
export interface OverlayClip {
  /** The episode id: the audio chapter's position. */
  episode: string
  /** Within the episode, as the transport's positionMs counts. */
  fromMs: number
  toMs: number
  pageHref: string
  start: number
  end: number
  /** Only on an episode's clips, for a highlight of the sentence; none when the page is gone. */
  passage?: ClipPassage
}

/** Where a clip's text is on its page, and the page's text there, which a highlight of it must match. */
export interface ClipPassage {
  chapter: string | null
  page: number
  chapterIndex: number
  chapterTitle: string
  label: string
  pageIndex: number
  text: string
}

export type OverlayState = { state: 'ready'; clips: OverlayClip[] } | { state: 'none' | 'signed_out' | 'unavailable' }

/** Where a clip's text is: the page's index in the book's pages, and its offsets in that page's text. */
export interface ClipPlace {
  pageIndex: number
  start: number
  end: number
}

const SPACE = /\s/

/** The book's pages joined without whitespace, alongside each kept character's page index and offset on that page. */
function foldPages(pages: readonly BookPage[]): { folded: string; pageAt: Int32Array; offsetAt: Int32Array } {
  const size = pages.reduce((total, page) => total + page.text.length, 0)
  const pageAt = new Int32Array(size)
  const offsetAt = new Int32Array(size)
  const parts: string[] = []
  let length = 0
  for (const [pageIndex, { text }] of pages.entries()) {
    let kept = ''
    for (let i = 0; i < text.length; i++) {
      const char = text[i] as string
      if (SPACE.test(char)) continue
      kept += char
      pageAt[length] = pageIndex
      offsetAt[length] = i
      length++
    }
    parts.push(kept)
  }
  return { folded: parts.join(''), pageAt, offsetAt }
}

/**
 * Finds each clip's text on the book's pages, in order. Whitespace is folded away on both sides, so a line break, a
 * run of spaces, or two paragraphs whose page text joins them with none all match. A cursor walks forward: each clip
 * is looked for within `MATCH_WINDOW` past the last one found (or past the window, if it is `RESYNC_MIN` long and the
 * last `RESYNC_MISSES` such searches didn't all fail), and
 * one found moves the cursor past it. One not found answers null and leaves the cursor, so a chapter left out at
 * import, or a heading the narration skips, doesn't derail the rest. A clip that runs over a page's end is marked to
 * the end of the page it starts on.
 */
export function matchClips(pages: readonly BookPage[], clips: readonly { text: string }[]): (ClipPlace | null)[] {
  const { folded, pageAt, offsetAt } = foldPages(pages)

  let cursor = 0
  let misses = 0
  return clips.map((clip) => {
    const needle = clip.text.replace(/\s+/g, '')
    if (!needle) return null
    const near = folded.slice(cursor, cursor + MATCH_WINDOW + needle.length).indexOf(needle)
    let at = near < 0 ? -1 : cursor + near
    if (at < 0 && needle.length >= RESYNC_MIN && misses < RESYNC_MISSES) {
      at = folded.indexOf(needle, cursor)
      if (at < 0) misses++
    }
    if (at < 0) return null
    misses = 0
    cursor = at + needle.length
    const pageIndex = pageAt[at] as number
    let last = at + needle.length - 1
    while (pageAt[last] !== pageIndex) last--
    return { pageIndex, start: offsetAt[at] as number, end: (offsetAt[last] as number) + 1 }
  })
}

/** An audio chapter: its position (from 1), its file, and its window in that file. */
export interface AudioWindow {
  position: number
  fileN: number
  startMs: number
  durationMs: number
}

/** The audio chapter whose window in a file holds a time, or undefined. */
export function chapterHolding<C extends AudioWindow>(
  chapters: readonly C[],
  fileN: number,
  ms: number,
): C | undefined {
  return chapters.find((c) => c.fileN === fileN && c.startMs <= ms && ms < c.startMs + c.durationMs)
}

/**
 * The chapter map the clips give: each audio chapter, by position, mapped to the ebook chapter where most of its
 * matched clips are (the earlier on a tie), or null when none of its clips was matched. A clip belongs to the audio
 * chapter whose window holds its start.
 */
export function chapterMapFrom(
  chapters: readonly AudioWindow[],
  clips: readonly { fileN: number; startMs: number; ebookChapter: number | null }[],
): ChapterMap {
  const sorted = [...chapters].sort((a, b) => a.position - b.position)
  const counts = sorted.map(() => new Map<number, number>())
  for (const clip of clips) {
    if (clip.ebookChapter === null) continue
    const chapter = chapterHolding(sorted, clip.fileN, clip.startMs)
    const tally = chapter && counts[sorted.indexOf(chapter)]
    tally?.set(clip.ebookChapter, (tally.get(clip.ebookChapter) ?? 0) + 1)
  }
  return counts.map((tally) => {
    let best: number | null = null
    for (const [ebookChapter, count] of tally) {
      const bestCount = best === null ? 0 : (tally.get(best) as number)
      if (count > bestCount || (count === bestCount && best !== null && ebookChapter < best)) best = ebookChapter
    }
    return best
  })
}
