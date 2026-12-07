import { describe, expect, it } from 'vitest'
import { escapeInline } from '~/shared/highlights/escape.ts'

describe('escapeInline', () => {
  it('puts a backslash before each character Markdown or Obsidian could read, the backslash first', () => {
    for (const c of '`*_[]<>&#$%=~|^') expect(escapeInline(c)).toBe(`\\${c}`)
    expect(escapeInline('\\')).toBe('\\\\')
    expect(escapeInline('\\#')).toBe('\\\\\\#')
    expect(escapeInline('Plain words, a full stop. (And brackets!)')).toBe('Plain words, a full stop. (And brackets!)')
  })
})
