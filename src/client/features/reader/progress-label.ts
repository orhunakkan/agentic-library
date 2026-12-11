import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ReaderView } from '~/shared/content/reader-view'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { PROGRESS_OPTIONS, type ProgressMode } from './prefs'

/** The progress line's text, and the book's time left that wider screens add after it, or null for none. */
export interface ProgressLabel {
  text: string
  wide: string | null
}

/**
 * The time `words` take at this speed, in minutes rounded up, or "under a minute". Hours and minutes are written as
 * the reading stats write them, as in "1 h 31 min".
 */
function timeFor(i18n: I18n, words: number, wordsPerMinute: number): string {
  const total = words / wordsPerMinute
  if (total < 1) return i18n._(msg`under a minute`)
  const hours = Math.floor(Math.ceil(total) / 60)
  const minutes = Math.ceil(total) % 60
  if (hours === 0) return i18n._(msg`${minutes} min`)
  return minutes === 0 ? i18n._(msg`${hours} h`) : i18n._(msg`${hours} h ${minutes} min`)
}

/**
 * What the progress line says in this mode, in `i18n`'s locale. The percentage is the progress bar's, by pages, rounded
 * down. Time left needs the reader's speed, so until it is known (before mount) the line shows the page.
 */
export function progressLabel(
  i18n: I18n,
  view: ReaderView,
  mode: ProgressMode,
  wordsPerMinute: number | null,
): ProgressLabel {
  const { chapterNumber } = view.nav.status
  if (mode === 'percent') {
    const { position, total } = view.nav.progress
    const percent = new Intl.NumberFormat(intlLocale(i18n.locale), { style: 'percent' }).format(
      Math.floor((position * 100) / total) / 100,
    )
    return { text: i18n._(msg`Chapter ${chapterNumber} · ${percent}`), wide: null }
  }
  if (mode === 'time' && wordsPerMinute !== null) {
    const bookTime = timeFor(i18n, view.words.book, wordsPerMinute)
    if (view.chapterIndex === view.toc.length - 1)
      return { text: i18n._(msg`Chapter ${chapterNumber} · ${bookTime} left in book`), wide: null }
    const chapterTime = timeFor(i18n, view.words.chapter, wordsPerMinute)
    return {
      text: i18n._(msg`Chapter ${chapterNumber} · ${chapterTime} left in chapter`),
      wide: i18n._(msg`${bookTime} left in book`),
    }
  }
  const { page, pageCount } = view.nav.status
  return { text: i18n._(msg`Chapter ${chapterNumber} · Page ${page} of ${pageCount}`), wide: null }
}

const MODES = PROGRESS_OPTIONS.map((o) => o.value)

/** The mode a tap on the progress line moves to: page, then percent, then time left, then page again. */
export function nextProgress(mode: ProgressMode): ProgressMode {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? 'page'
}
