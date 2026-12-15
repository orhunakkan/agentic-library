import { describe, expect, it } from 'vitest'
import { episodeKey } from '~/client/features/player/position-store'
import { positionKey, readReplacements, writeReplacements } from '~/client/features/read-aloud/position-store'
import { customTokens } from '~/client/features/reader/custom-theme'
import { CUSTOM_TOKENS_KEY, DEFAULT_PREFS, type SiteLook } from '~/client/features/reader/prefs'
import { ACCOUNT_KEY, readLocal, writeLocal } from '~/client/features/sync/local'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const blocked = new Proxy({} as Storage, {
  get() {
    throw new DOMException('blocked', 'SecurityError')
  },
})

const entry = {
  bookSlug: 'emma',
  bookTitle: 'Emma',
  chapterTitle: 'Chapter 2',
  href: '/read/emma/chapter-2',
  at: 5,
  position: { chapter: 'chapter-2', page: 1 },
  label: 'Ch. 2 · p. 1',
}
const LIGHT: SiteLook = { dark: false, moreContrast: false, slowScreen: false }
const DARK: SiteLook = { dark: true, moreContrast: false, slowScreen: false }
const synced = { theme: 'sepia', font: 'opendyslexic', leading: 'relaxed', measure: 'wide' } as const

describe('readLocal', () => {
  it('reads every kind from this browser’s keys', () => {
    const storage = memoryStorage({
      [ACCOUNT_KEY]: 'ada',
      'recent-reading': JSON.stringify([entry]),
      [episodeKey('the-prophet', 'ep_1')]: '{"v":1,"ms":15000,"at":7}',
      [positionKey('emma')]: '{"v":1,"chapter":1,"position":{"chapter":"chapter-2","page":1},"offset":9,"at":8}',
      [positionKey('persuasion')]: '{"v":1,"done":true,"at":3}',
      'reader-prefs': JSON.stringify({ ...DEFAULT_PREFS, ...synced, fontSize: 23 }),
      'reader-prefs-at': '42',
    })
    const local = readLocal(storage, LIGHT)
    expect(local.account).toBe('ada')
    expect(local.reading).toEqual([entry])
    expect(local.listening).toEqual(
      expect.arrayContaining([
        { kind: 'episode', book: 'the-prophet', episode: 'ep_1', ms: 15_000, at: 7 },
        {
          kind: 'voice',
          book: 'emma',
          saved: { v: 1, chapter: 1, position: { chapter: 'chapter-2', page: 1 }, offset: 9, at: 8 },
          at: 8,
        },
        { kind: 'voice', book: 'persuasion', saved: null, at: 3 },
      ]),
    )
    expect(local.listening).toHaveLength(3)
    expect(local.settings).toEqual({ values: synced, at: 42 })
  })

  it('has no settings when no prefs were ever saved, and at 0 for prefs saved before sync', () => {
    expect(readLocal(memoryStorage(), DARK).settings).toBeNull()
    const old = memoryStorage({ 'reader-prefs': JSON.stringify(DEFAULT_PREFS) })
    expect(readLocal(old, LIGHT).settings).toEqual({
      values: { theme: 'light', font: 'literata', leading: 'normal', measure: 'normal' },
      at: 0,
    })
  })

  it('reads a blocked store as empty', () => {
    expect(readLocal(blocked, LIGHT)).toEqual({ account: null, reading: [], listening: [], settings: null })
    expect(readLocal(null, LIGHT)).toEqual({ account: null, reading: [], listening: [], settings: null })
  })
})

describe('writeLocal', () => {
  it('forgets another account’s pronunciation list, and keeps this account’s', () => {
    const list = [{ phrase: 'Nguyen', say: 'win' }]
    const storage = memoryStorage({ [ACCOUNT_KEY]: 'ada' })
    writeReplacements(storage, list)
    writeLocal(storage, { account: 'ada' }, LIGHT)
    expect(readReplacements(storage)).toEqual(list)
    writeLocal(storage, { account: 'bob' }, LIGHT)
    expect(readReplacements(storage)).toEqual([])
    storage.removeItem(ACCOUNT_KEY)
    writeReplacements(storage, list)
    writeLocal(storage, { account: 'bob' }, LIGHT)
    expect(readReplacements(storage)).toEqual(list)
  })

  it('writes reading places, listening of both kinds and the account', () => {
    const storage = memoryStorage()
    writeLocal(
      storage,
      {
        account: 'ada',
        reading: [entry],
        listening: {
          replace: false,
          items: [
            { book: 'the-prophet', kind: 'episode', episode: 'ep_1', positionMs: 15_000, at: 7, device: 'x' },
            { book: 'the-prophet', kind: 'episode', episode: 'ep_2', positionMs: null, at: 8, device: 'x' },
            {
              book: 'emma',
              kind: 'voice',
              chapter: 1,
              position: { chapter: 'chapter-2', page: 1 },
              offset: 9,
              at: 8,
              device: 'x',
            },
            { book: 'persuasion', kind: 'voice', chapter: 0, position: null, offset: 0, at: 3, device: 'x' },
          ],
        },
      },
      LIGHT,
    )
    const local = readLocal(storage, LIGHT)
    expect(local.account).toBe('ada')
    expect(local.reading).toEqual([entry])
    expect(local.listening).toEqual(
      expect.arrayContaining([
        { kind: 'episode', book: 'the-prophet', episode: 'ep_1', ms: 15_000, at: 7 },
        { kind: 'episode', book: 'the-prophet', episode: 'ep_2', ms: null, at: 8 },
        expect.objectContaining({ kind: 'voice', book: 'emma', at: 8 }),
        { kind: 'voice', book: 'persuasion', saved: null, at: 3 },
      ]),
    )
  })

  it('forgets this browser’s listening positions when replacing them', () => {
    const storage = memoryStorage({
      [episodeKey('the-prophet', 'ep_9')]: '{"v":1,"ms":1,"at":1}',
      [positionKey('emma')]: '{"v":1,"done":true,"at":3}',
      'player-pos:https://a/b.mp3': '5000',
      'read-aloud-speed': '1.5',
    })
    writeLocal(
      storage,
      {
        listening: {
          replace: true,
          items: [{ book: 'the-prophet', kind: 'episode', episode: 'ep_1', positionMs: 2, at: 2, device: 'x' }],
        },
      },
      LIGHT,
    )
    expect(readLocal(storage, LIGHT).listening).toEqual([
      { kind: 'episode', book: 'the-prophet', episode: 'ep_1', ms: 2, at: 2 },
    ])
    expect(storage.getItem('player-pos:https://a/b.mp3')).toBeNull()
    expect(storage.getItem('read-aloud-speed')).toBe('1.5')
  })

  it('writes the settings into the stored prefs, keeping this device’s font size, mode and panel', () => {
    const own = { ...DEFAULT_PREFS, fontSize: 15, layout: 'scroll', sidebarHidden: true, askOpen: true }
    const storage = memoryStorage({ 'reader-prefs': JSON.stringify(own) })
    writeLocal(storage, { settings: { values: synced, at: 99 } }, LIGHT)
    expect(JSON.parse(storage.getItem('reader-prefs') ?? '{}')).toEqual({ ...own, ...synced })
    expect(storage.getItem('reader-prefs-at')).toBe('99')

    const fresh = memoryStorage()
    writeLocal(fresh, { settings: { values: synced, at: 1 } }, DARK)
    expect(JSON.parse(fresh.getItem('reader-prefs') ?? '{}')).toEqual({ ...DEFAULT_PREFS, ...synced })
  })

  it('keeps this device’s e-ink display through a sync, and leaves it out of what is sent', () => {
    const storage = memoryStorage({ 'reader-prefs': JSON.stringify({ ...DEFAULT_PREFS, eink: true }) })
    writeLocal(storage, { settings: { values: synced, at: 7 } }, LIGHT)
    expect(JSON.parse(storage.getItem('reader-prefs') ?? '{}')).toMatchObject({ ...synced, eink: true })
    expect(readLocal(storage, LIGHT).settings?.values).toEqual(synced)

    const slow = memoryStorage()
    writeLocal(slow, { settings: { values: synced, at: 8 } }, { ...LIGHT, slowScreen: true })
    expect(JSON.parse(slow.getItem('reader-prefs') ?? '{}')).toMatchObject({ eink: true })
  })

  it('keeps a synced custom theme’s tokens for the next load, and drops them when another theme arrives', () => {
    const custom = { paper: '#fdf6e3', ink: '#073642' }
    const storage = memoryStorage({ 'reader-custom-tokens': JSON.stringify({ ink: '1 2 3' }) })
    writeLocal(storage, { settings: { values: { ...synced, theme: 'custom', custom }, at: 5 } }, LIGHT)
    expect(JSON.parse(storage.getItem(CUSTOM_TOKENS_KEY) ?? 'null')).toEqual(customTokens(custom))

    writeLocal(storage, { settings: { values: synced, at: 6 } }, LIGHT)
    expect(storage.getItem(CUSTOM_TOKENS_KEY)).toBeNull()
  })

  it('writes nothing to a blocked store, and doesn’t throw', () => {
    expect(() =>
      writeLocal(
        blocked,
        {
          account: 'ada',
          reading: [entry],
          listening: { replace: true, items: [] },
          settings: { values: synced, at: 1 },
        },
        LIGHT,
      ),
    ).not.toThrow()
  })
})
