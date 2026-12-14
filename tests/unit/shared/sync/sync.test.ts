import { describe, expect, it } from 'vitest'
import {
  isNewer,
  itemKey,
  MIN_CUSTOM_CONTRAST,
  parseCustomColors,
  parseSyncedSettings,
  READER_THEMES,
  sameCustomColors,
} from '~/shared/sync/sync'

const settings = { theme: 'sepia', font: 'opendyslexic', leading: 'relaxed', measure: 'wide' }

describe('parseSyncedSettings', () => {
  it('accepts the four keys with their values', () => {
    expect(parseSyncedSettings(settings)).toEqual(settings)
  })

  it('accepts the high-contrast themes, so the choice syncs', () => {
    for (const theme of ['contrast-light', 'contrast-dark'])
      expect(parseSyncedSettings({ ...settings, theme }), theme).toEqual({ ...settings, theme })
  })

  it('refuses a missing key, an extra key, a wrong value and a non-object', () => {
    const { measure: _, ...missing } = settings
    expect(parseSyncedSettings(missing)).toBeNull()
    expect(parseSyncedSettings({ ...settings, fontSize: 19 })).toBeNull()
    expect(parseSyncedSettings({ ...settings, theme: 'blue' })).toBeNull()
    expect(parseSyncedSettings({ ...settings, font: 3 })).toBeNull()
    expect(parseSyncedSettings({ ...settings, leading: 'loose' })).toBeNull()
    expect(parseSyncedSettings({ ...settings, measure: null })).toBeNull()
    expect(parseSyncedSettings(null)).toBeNull()
    expect(parseSyncedSettings('light')).toBeNull()
    expect(parseSyncedSettings([])).toBeNull()
  })
})

describe('custom colours in the synced settings', () => {
  const custom = { paper: '#fdf6e3', ink: '#073642' }

  it('come after the high-contrast themes, last of the themes', () => {
    expect(READER_THEMES.at(-1)).toBe('custom')
  })

  it('still accept the four keys alone, as stored before custom colours', () => {
    expect(parseSyncedSettings({ ...settings, theme: 'custom' })).toEqual({ ...settings, theme: 'custom' })
  })

  it('accept a readable pair beside the four keys', () => {
    expect(parseSyncedSettings({ ...settings, theme: 'custom', custom })).toEqual({
      ...settings,
      theme: 'custom',
      custom,
    })
    expect(parseSyncedSettings({ ...settings, custom })).toEqual({ ...settings, custom })
  })

  it('refuse a malformed pair, a pair under the least contrast, and an unknown fifth key', () => {
    for (const bad of [
      { paper: '#fff', ink: '#000000' },
      { paper: '#FFFFFF', ink: '#000000' },
      { paper: 'white', ink: 'black' },
      { paper: '#ffffff' },
      { paper: '#ffffff', ink: '#000000', line: '#cccccc' },
      { paper: '#ffffff', ink: '#767676' },
      null,
      '#ffffff',
    ])
      expect(parseSyncedSettings({ ...settings, custom: bad }), JSON.stringify(bad)).toBeNull()
    expect(parseSyncedSettings({ ...settings, custom, accent: '#ff0000' })).toBeNull()
  })
})

describe('parseCustomColors', () => {
  it('keeps a lowercase #rrggbb pair at 7.5:1 or more', () => {
    expect(MIN_CUSTOM_CONTRAST).toBe(7.5)
    expect(parseCustomColors({ paper: '#ffffff', ink: '#545454' })).toEqual({ paper: '#ffffff', ink: '#545454' })
    expect(parseCustomColors({ paper: '#000000', ink: '#ffff00' })).toEqual({ paper: '#000000', ink: '#ffff00' })
  })

  it('refuses a pair just under 7.5:1, or anything that isn’t such a pair', () => {
    expect(parseCustomColors({ paper: '#ffffff', ink: '#555555' })).toBeNull()
    expect(parseCustomColors({ paper: '#ffffff', ink: '#767676' })).toBeNull()
    expect(parseCustomColors({ paper: '#ffffff', ink: '#ffffff' })).toBeNull()
    expect(parseCustomColors({ paper: '#ffffff', ink: 7 })).toBeNull()
    expect(parseCustomColors([])).toBeNull()
    expect(parseCustomColors(undefined)).toBeNull()
  })
})

describe('sameCustomColors', () => {
  it('compares paper and ink, and treats no colours on both sides as the same', () => {
    const custom = { paper: '#ffffff', ink: '#000000' }
    expect(sameCustomColors(custom, { ...custom })).toBe(true)
    expect(sameCustomColors(custom, { ...custom, ink: '#111111' })).toBe(false)
    expect(sameCustomColors(custom, { ...custom, paper: '#eeeeee' })).toBe(false)
    expect(sameCustomColors(custom, null)).toBe(false)
    expect(sameCustomColors(null, undefined)).toBe(true)
  })
})

describe('itemKey', () => {
  it('names each kind of item', () => {
    expect(itemKey({ book: 'emma', position: { chapter: 'chapter-1', page: 2 } })).toBe('r:emma')
    expect(itemKey({ book: 'emma', kind: 'episode', episode: 'ep:1' })).toBe('e:emma:ep:1')
    expect(itemKey({ book: 'emma', kind: 'voice' })).toBe('v:emma')
    expect(itemKey('settings')).toBe('settings')
    expect(itemKey({ id: 'a1b2', seconds: 30 })).toBe('t:a1b2')
  })
})

describe('isNewer', () => {
  it('is strictly newer, so a tie keeps what is there', () => {
    expect(isNewer(2, 1)).toBe(true)
    expect(isNewer(1, 1)).toBe(false)
    expect(isNewer(1, 2)).toBe(false)
  })
})
