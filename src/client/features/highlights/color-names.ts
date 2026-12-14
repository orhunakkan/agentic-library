import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { HighlightColor } from '~/shared/highlights/colors'

/** Each highlight colour's name, as a chip, a swatch's label or a screen reader says it. */
export const COLOR_MESSAGES: Record<HighlightColor, MessageDescriptor> = {
  yellow: msg`Yellow`,
  green: msg`Green`,
  blue: msg`Blue`,
  pink: msg`Pink`,
}

/** What a screen reader hears before a highlight's passage: a whole phrase per colour, so a translation can fit it. */
export const HIGHLIGHT_OF: Record<HighlightColor, MessageDescriptor> = {
  yellow: msg`Yellow highlight:`,
  green: msg`Green highlight:`,
  blue: msg`Blue highlight:`,
  pink: msg`Pink highlight:`,
}
