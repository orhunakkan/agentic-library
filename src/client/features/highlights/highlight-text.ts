import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { HighlightColor } from '~/shared/highlights/colors'

/** Each highlight colour's name, as a chip, a swatch's label or a screen reader says it. */
export const COLOR_MESSAGES: Record<HighlightColor, MessageDescriptor> = {
  yellow: msg`Yellow`,
  green: msg`Green`,
  blue: msg`Blue`,
  pink: msg`Pink`,
}

/** Said when tags were refused, here as the server's check says it. */
export const TAG_ERROR_MESSAGE = msg`Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.`

/** The labels `pageLabel` gives a place: a printed page, or a chapter and its page. */
const PRINTED = /^p\. (\d+)$/
const CHAPTER = /^Ch\. (\d+) · p\. (\d+)$/

/**
 * A place's label, which the server sends as `pageLabel` wrote it in English, in the page's language. A label of any
 * other shape is shown as it is.
 */
export function placeLabel(i18n: I18n, label: string): string {
  const printed = PRINTED.exec(label)
  if (printed) {
    const page = printed[1] ?? ''
    return i18n._(msg`p. ${page}`)
  }
  const inChapter = CHAPTER.exec(label)
  if (inChapter) {
    const [, chapter = '', page = ''] = inChapter
    return i18n._(msg`Ch. ${chapter} · p. ${page}`)
  }
  return label
}
