import { describe, expect, it } from 'vitest'
import { DEFAULT_STYLE, HIGHLIGHT_STYLES, isHighlightStyle, knownStyle } from '~/shared/highlights/styles'

describe('highlight styles', () => {
  it('lists three styles with a fill the default, and falls back to it for unknown ones', () => {
    expect(HIGHLIGHT_STYLES).toEqual(['fill', 'underline', 'strikethrough'])
    expect(DEFAULT_STYLE).toBe('fill')
    expect(isHighlightStyle('underline')).toBe(true)
    expect(isHighlightStyle('wavy')).toBe(false)
    expect(isHighlightStyle(undefined)).toBe(false)
    expect(knownStyle('strikethrough')).toBe('strikethrough')
    expect(knownStyle('wavy')).toBe('fill')
  })
})
