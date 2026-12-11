import { describe, expect, it } from 'vitest'
import { byteSize } from '~/client/lib/byte-size'
import { GB } from '~/shared/audiobooks/limits'
import { KB, MB } from '~/shared/import/limits'
import { formatBytes } from '~/shared/lib/format-bytes'
import { testI18n, untranslatedWords } from '../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('byteSize', () => {
  it('says a size in English just as formatBytes does', () => {
    for (const bytes of [0, -5, 1, 512 * KB, 1023 * KB, 100 * MB, 1.55 * MB, 1.5 * GB, 12 * GB])
      expect(byteSize(english, bytes)).toBe(formatBytes(bytes))
  })

  it('translates the unit, and writes the number in the page’s language', () => {
    expect(untranslatedWords([byteSize(pseudo, 0), byteSize(pseudo, 3 * MB), byteSize(pseudo, 2 * GB)])).toEqual([])
    expect(byteSize(pseudo, 1.5 * GB)).toContain('1.5')
  })
})
