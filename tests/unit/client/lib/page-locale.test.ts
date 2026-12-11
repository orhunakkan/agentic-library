import { describe, expect, it } from 'vitest'
import { forgetPageLocale, rememberedPageLocale, rememberPageLocale } from '~/client/lib/page-locale'
import { memoryStorage } from '../../../fixtures/cache-storage'

describe('the remembered page locale', () => {
  it('keeps the last page’s locale for a page opened offline, until it is forgotten', () => {
    const storage = memoryStorage()
    expect(rememberedPageLocale(storage)).toBeUndefined()
    rememberPageLocale(storage, 'en-XA')
    expect(rememberedPageLocale(storage)).toBe('en-XA')
    forgetPageLocale(storage)
    expect(rememberedPageLocale(storage)).toBeUndefined()
  })

  it('does nothing without storage', () => {
    rememberPageLocale(null, 'en-XA')
    forgetPageLocale(null)
    expect(rememberedPageLocale(null)).toBeUndefined()
  })
})
