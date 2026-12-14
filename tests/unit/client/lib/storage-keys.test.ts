import { describe, expect, it } from 'vitest'
import { removeItem, removeKeys } from '~/client/lib/storage-keys'
import { memoryStorage } from '../../../fixtures/cache-storage'

describe('removeKeys', () => {
  it('removes every matching key, including neighbours that renumber as others go', () => {
    const storage = memoryStorage({ 'ask:u-1': 'a', 'ask:u-2': 'b', 'ask:pride': 'c', 'ask:u-3': 'd' })
    removeKeys(storage, (key) => key.startsWith('ask:u-'))
    expect(storage.length).toBe(1)
    expect(storage.key(0)).toBe('ask:pride')
  })

  it('leaves the store alone when nothing matches', () => {
    const storage = memoryStorage({ theme: 'dark' })
    removeKeys(storage, () => false)
    expect(storage.getItem('theme')).toBe('dark')
  })

  it('does nothing without a store', () => {
    expect(() => removeKeys(null, () => true)).not.toThrow()
  })

  it('ignores a store that throws', () => {
    const blocked = {
      get length(): number {
        throw new Error('SecurityError')
      },
    } as unknown as Storage
    expect(() => removeKeys(blocked, () => true)).not.toThrow()
  })
})

describe('removeItem', () => {
  it('removes the one key, and leaves the rest', () => {
    const storage = memoryStorage({ 'reader-custom-tokens': '{}', 'reader-prefs': '{}' })
    removeItem(storage, 'reader-custom-tokens')
    expect(storage.getItem('reader-custom-tokens')).toBeNull()
    expect(storage.getItem('reader-prefs')).toBe('{}')
  })

  it('does nothing without a store, or with one that throws', () => {
    expect(() => removeItem(null, 'x')).not.toThrow()
    const blocked = {
      removeItem: () => {
        throw new Error('SecurityError')
      },
    } as unknown as Storage
    expect(() => removeItem(blocked, 'x')).not.toThrow()
  })
})
