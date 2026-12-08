import { describe, expect, it } from 'vitest'
import { cutAtWord } from '~/shared/lib/cut-at-word'

describe('cutAtWord', () => {
  it('leaves text that fits as it is', () => {
    expect(cutAtWord('Short enough.', 13)).toBe('Short enough.')
  })

  it('cuts at the last word that fits, dropping trailing punctuation, and adds an ellipsis', () => {
    expect(cutAtWord('One two, three four', 12)).toBe('One two…')
  })

  it('keeps a word that ends right at the cut', () => {
    expect(cutAtWord('One two three', 9)).toBe('One two…')
  })

  it('cuts a single long word mid-word, counting characters rather than UTF-16 units', () => {
    expect(cutAtWord('😀😀😀😀😀', 3)).toBe('😀😀…')
  })
})
