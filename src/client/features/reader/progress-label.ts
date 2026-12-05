import { formatDuration } from '~/client/features/reading-stats/stats-copy'
import type { ReaderView } from '~/shared/content/reader-view'
import { PROGRESS_OPTIONS, type ProgressMode } from './prefs'

/** The progress line's text, and the book's time left that wider screens add after it, or null for none. */
export interface ProgressLabel {
  text: string
  wide: string | null
}

/** The time `words` take at this speed, in minutes rounded up, or "under a minute". */
function timeFor(words: number, wordsPerMinute: number): string {
  const minutes = words / wordsPerMinute
  return minutes < 1 ? 'under a minute' : formatDuration(Math.ceil(minutes) * 60)
}

/**
 * What the progress line says in this mode. The percentage is the progress bar's, by pages, rounded down. Time left
 * needs the reader's speed, so until it is known (before mount) the line shows the page.
 */
export function progressLabel(view: ReaderView, mode: ProgressMode, wordsPerMinute: number | null): ProgressLabel {
  const chapter = `Chapter ${view.nav.status.chapterNumber}`
  if (mode === 'percent') {
    const { position, total } = view.nav.progress
    return { text: `${chapter} · ${Math.floor((position * 100) / total)}%`, wide: null }
  }
  if (mode === 'time' && wordsPerMinute !== null) {
    const book = `${timeFor(view.words.book, wordsPerMinute)} left in book`
    if (view.chapterIndex === view.toc.length - 1) return { text: `${chapter} · ${book}`, wide: null }
    return { text: `${chapter} · ${timeFor(view.words.chapter, wordsPerMinute)} left in chapter`, wide: book }
  }
  const { page, pageCount } = view.nav.status
  return { text: `${chapter} · Page ${page} of ${pageCount}`, wide: null }
}

const MODES = PROGRESS_OPTIONS.map((o) => o.value)

/** The mode a tap on the progress line moves to: page, then percent, then time left, then page again. */
export function nextProgress(mode: ProgressMode): ProgressMode {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? 'page'
}
