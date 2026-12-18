import { describe, expect, it } from 'vitest'
import { deviceText } from '~/client/lib/device-text'
import { testI18n, untranslatedWords } from '../../../support/client/i18n'

describe('deviceText', () => {
  const english = testI18n('en')
  const pseudo = testI18n('en-XA')

  it('shows a stored device as the server wrote it, in English', () => {
    expect(deviceText(english, 'Safari on iPhone')).toBe('Safari on iPhone')
    expect(deviceText(english, 'Unknown device')).toBe('Unknown device')
    expect(deviceText(english, 'Firefox')).toBe('Firefox')
  })

  it('translates the words around the names in another locale, keeping the names', () => {
    const device = deviceText(pseudo, 'Safari on iPhone')
    expect(untranslatedWords([device], ['Safari', 'iPhone'])).toEqual([])
    expect(device).toMatch(/Safari.*iPhone/)
    expect(untranslatedWords([deviceText(pseudo, 'Unknown device')])).toEqual([])
  })

  it('leaves a name alone', () => {
    expect(deviceText(pseudo, 'Android')).toBe('Android')
  })
})
