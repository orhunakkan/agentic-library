import { describe, expect, it } from 'vitest'
import { UNSPACED } from '~/shared/audiobooks/transcript'

describe('UNSPACED', () => {
  it('finds the scripts written without spaces between words, and no other', () => {
    for (const char of ['猫', 'ね', 'ネ', 'ก', 'ກ', 'ក', 'က', '𠮷']) expect(UNSPACED.test(char), char).toBe(true)
    for (const char of ['a', 'é', 'я', 'ع', '고', 'अ', '7', '。', ' ']) expect(UNSPACED.test(char), char).toBe(false)
  })
})
