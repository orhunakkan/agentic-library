import { describe, expect, it } from 'vitest'
import { forgetPageLocale, rememberedPageLocale, rememberPageLocale } from '~/client/lib/page-locale'

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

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
