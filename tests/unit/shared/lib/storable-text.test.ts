import { describe, expect, it } from 'vitest'
import { storableText } from '~/shared/lib/storable-text'

describe('storableText', () => {
  it('takes out NUL characters and replaces half of a character cut in two', () => {
    expect(storableText('A\u0000b \ud83d')).toBe('Ab �')
  })

  it('leaves any other text as it is', () => {
    expect(storableText('Line one\n\tदो 😀')).toBe('Line one\n\tदो 😀')
  })
})
