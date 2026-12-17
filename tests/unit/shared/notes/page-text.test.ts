import { describe, expect, it } from 'vitest'
import { PAGE_TEXT_MAX } from '~/shared/notes/limits'
import { cleanPageText, isPageTextTooLong } from '~/shared/notes/page-text'

describe('cleanPageText', () => {
  it('keeps line breaks and tabs, and drops other control characters and the space around the text', () => {
    expect(cleanPageText('  one\r\ntwo\rthree\u0000\u0007\n\tfour \n')).toBe('one\ntwo\nthree\n\tfour')
    expect(cleanPageText(' \u0000\n ')).toBe('')
  })

  it('never cuts a text', () => {
    const long = 'x'.repeat(PAGE_TEXT_MAX + 1)
    expect(cleanPageText(long)).toBe(long)
  })
})

describe('isPageTextTooLong', () => {
  it('counts characters as the database does, an emoji once', () => {
    expect(isPageTextTooLong('😀'.repeat(PAGE_TEXT_MAX))).toBe(false)
    expect(isPageTextTooLong('😀'.repeat(PAGE_TEXT_MAX + 1))).toBe(true)
  })
})
