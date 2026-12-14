import { describe, expect, it } from 'vitest'
import { pageText } from '~/server/library-search/index'

describe('pageText', () => {
  it('gives a page’s text blocks, without tags or entities, joined by a blank line', () => {
    expect(pageText('<h3>Title</h3><p>A <em>café</em> &amp; tea.</p><p>Second.</p>')).toBe(
      'Title\n\nA café & tea.\n\nSecond.',
    )
  })

  it('is empty for a page with no text', () => {
    expect(pageText('<figure></figure>')).toBe('')
  })
})
