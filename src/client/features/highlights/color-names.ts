import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { HighlightColor } from '~/shared/highlights/colors'
import type { HighlightStyle } from '~/shared/highlights/styles'

/** Each highlight colour's name, as a chip, a swatch's label or a screen reader says it. */
export const COLOR_MESSAGES: Record<HighlightColor, MessageDescriptor> = {
  yellow: msg`Yellow`,
  green: msg`Green`,
  blue: msg`Blue`,
  pink: msg`Pink`,
}

/** Each highlight style's name, as its choice's label or a screen reader says it. */
export const STYLE_MESSAGES: Record<HighlightStyle, MessageDescriptor> = {
  fill: msg`Fill`,
  underline: msg`Underline`,
  strikethrough: msg`Strikethrough`,
}

/**
 * What a screen reader hears before a highlight's passage: a whole phrase per style and colour, so a translation can
 * fit it.
 */
export const HIGHLIGHT_OF: Record<HighlightStyle, Record<HighlightColor, MessageDescriptor>> = {
  fill: {
    yellow: msg`Yellow highlight:`,
    green: msg`Green highlight:`,
    blue: msg`Blue highlight:`,
    pink: msg`Pink highlight:`,
  },
  underline: {
    yellow: msg`Yellow underline:`,
    green: msg`Green underline:`,
    blue: msg`Blue underline:`,
    pink: msg`Pink underline:`,
  },
  strikethrough: {
    yellow: msg`Yellow strikethrough:`,
    green: msg`Green strikethrough:`,
    blue: msg`Blue strikethrough:`,
    pink: msg`Pink strikethrough:`,
  },
}
