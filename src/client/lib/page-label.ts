import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'

/**
 * The two labels `pageLabel` (`~/shared/content/navigation`) writes, which places keep and the server sends, and the
 * one Ask gives a time in an audiobook's transcript (`transcriptText`).
 */
const CHAPTER_PAGE = /^Ch\. (?<chapter>\d+) · p\. (?<page>\d+)$/
const CHAPTER_TIME = /^Ch\. (?<chapter>\d+) · (?<time>\d+(?::\d\d){1,2})$/
const PRINTED_PAGE = /^p\. (?<page>\d+)$/

/**
 * A place's page label in the page's language. Labels are written in English where a place is made, on the server
 * too, and kept with bookmarks and highlights, so they're translated where they're shown. A label of another form,
 * such as a section's own name, is shown as it is.
 */
export function pageLabelText(i18n: I18n, label: string): string {
  const inChapter = CHAPTER_PAGE.exec(label)?.groups
  if (inChapter) {
    const { chapter = '', page = '' } = inChapter
    return i18n._(msg`Ch. ${chapter} · p. ${page}`)
  }
  const heard = CHAPTER_TIME.exec(label)?.groups
  if (heard) {
    const { chapter = '', time = '' } = heard
    return i18n._(msg`Ch. ${chapter} · ${time}`)
  }
  const printed = PRINTED_PAGE.exec(label)?.groups
  if (printed) {
    const { page = '' } = printed
    return i18n._(msg`p. ${page}`)
  }
  return label
}
