import { describe, expect, it } from 'vitest'
import {
  LOOKUP_PREFS_KEY,
  readEngine,
  readTarget,
  writeEngine,
  writeTarget,
} from '~/client/features/lookup/lookup-prefs'

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
}

const blocked = new Proxy({} as Storage, {
  get() {
    throw new DOMException('blocked', 'SecurityError')
  },
})

describe('lookup prefs', () => {
  it('round-trips the target language as { to }', () => {
    const storage = memoryStorage()
    expect(readTarget(storage)).toBeNull()
    writeTarget('tr', storage)
    expect(storage.getItem(LOOKUP_PREFS_KEY)).toBe('{"to":"tr"}')
    expect(readTarget(storage)).toBe('tr')
    writeTarget('zh-Hant', storage)
    expect(readTarget(storage)).toBe('zh-Hant')
  })

  it('reads an unknown code, a wrong shape or broken JSON as nothing', () => {
    for (const value of ['{"to":"tlh"}', '{"to":1}', '"tr"', 'null', '[1]', '{broken']) {
      expect(readTarget(memoryStorage({ [LOOKUP_PREFS_KEY]: value })), value).toBeNull()
    }
  })

  it('round-trips the way to translate beside the target language, each keeping the other', () => {
    const storage = memoryStorage()
    expect(readEngine(storage)).toBeNull()
    writeEngine('device', storage)
    expect(storage.getItem(LOOKUP_PREFS_KEY)).toBe('{"engine":"device"}')
    writeTarget('tr', storage)
    expect(readEngine(storage)).toBe('device')
    writeEngine('key', storage)
    expect(readEngine(storage)).toBe('key')
    expect(readTarget(storage)).toBe('tr')
  })

  it('reads an unknown way to translate, or a broken store, as no choice, and drops it when writing', () => {
    for (const value of ['{"engine":"cloud"}', '{"engine":true}', '"device"', '{broken']) {
      const storage = memoryStorage({ [LOOKUP_PREFS_KEY]: value })
      expect(readEngine(storage), value).toBeNull()
    }
    const storage = memoryStorage({ [LOOKUP_PREFS_KEY]: '{"engine":"cloud","to":"tlh"}' })
    writeTarget('de', storage)
    expect(storage.getItem(LOOKUP_PREFS_KEY)).toBe('{"to":"de"}')
  })

  it('never throws when storage is blocked or missing', () => {
    expect(readTarget(blocked)).toBeNull()
    expect(() => writeTarget('tr', blocked)).not.toThrow()
    expect(readTarget(null)).toBeNull()
    expect(() => writeTarget('tr', null)).not.toThrow()
    expect(readEngine(blocked)).toBeNull()
    expect(() => writeEngine('device', blocked)).not.toThrow()
    expect(readEngine(null)).toBeNull()
    expect(() => writeEngine('device', null)).not.toThrow()
  })
})
