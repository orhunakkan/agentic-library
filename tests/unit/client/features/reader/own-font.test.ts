import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeSignOut } from '~/client/features/account/sign-out'
import { PERSIST_ASKED_KEY } from '~/client/features/offline/download'
import { removeDownload } from '~/client/features/offline/store'
import {
  canKeepFont,
  createOwnFont,
  HIDE_MS,
  OWN_FONT_CACHE,
  OWN_FONT_KEY,
  OWN_FONT_MAX_BYTES,
  type OwnFontDeps,
  ownFont as pageFont,
  parseOwnFont,
} from '~/client/features/reader/own-font'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { FakeFontFace, facesIn, fontBytes, STATIC_FONT, UNUSABLE, VARIABLE_FONT } from '../../../../fixtures/font-files'

let caches: FakeCacheStorage
let storage: Storage
let fonts: Set<FakeFontFace>
let attributes: Map<string, string>
let estimate: { quota: number; usage: number }
const persist = vi.fn(async () => true)

/** The own font of one page: what is kept stays between two of them, as it does over a reload. */
function ownFont(overrides: Partial<OwnFontDeps> = {}) {
  return createOwnFont({
    caches: caches.api,
    storage,
    fonts: fonts as unknown as FontFaceSet,
    createFace: (family, source, descriptors) => new FakeFontFace(family, source, descriptors) as unknown as FontFace,
    storageManager: { estimate: async () => estimate, persist },
    page: {
      setAttribute: (name, value) => void attributes.set(name, value),
      removeAttribute: (name) => void attributes.delete(name),
    },
    booted: () => undefined,
    ...overrides,
  })
}

const file = (name: string, tables: string[], body = 1) => new File([fontBytes(tables, body)], name)
const kept = () => caches.caches.get(OWN_FONT_CACHE)?.paths() ?? []
const keptBody = async (slot: string) =>
  new Uint8Array((await (await caches.api.match(`/reader-font/${slot}`))?.arrayBuffer()) ?? []).at(-1)
const savedKey = (): unknown => JSON.parse(storage.getItem(OWN_FONT_KEY) ?? 'null')

const REGULAR = { family: '"Folio Own"', weight: '400', style: 'normal', body: 1 }

beforeEach(() => {
  caches = new FakeCacheStorage()
  storage = memoryStorage()
  fonts = new Set()
  attributes = new Map()
  estimate = { quota: 1e9, usage: 0 }
})

describe('parseOwnFont', () => {
  it('reads what was saved of the font and its italic', () => {
    const font = { name: 'Dyslexie', variable: false, italic: { name: 'Dyslexie Italic', variable: true } }
    expect(parseOwnFont(JSON.stringify(font))).toEqual(font)
    expect(parseOwnFont('{"name":"A","variable":true,"italic":null,"more":1}')).toEqual({
      name: 'A',
      variable: true,
      italic: null,
    })
  })

  it('answers none for anything else, and drops an italic it can’t read', () => {
    for (const raw of [
      null,
      '',
      '{oops',
      'null',
      '[]',
      '"A"',
      '{"name":"A"}',
      '{"variable":true}',
      '{"name":1,"variable":true}',
    ])
      expect(parseOwnFont(raw), String(raw)).toBeNull()
    expect(parseOwnFont('{"name":"A","variable":false,"italic":"B"}')?.italic).toBeNull()
  })
})

describe('saving a font', () => {
  it('keeps the file in this browser, remembers it, and draws with it at once', async () => {
    const own = ownFont()
    expect(own.view()).toMatchObject({ state: 'none', font: null })
    const changed = vi.fn()
    own.subscribe(changed)

    expect(await own.save('regular', file('My_Font.ttf', STATIC_FONT))).toBe('ok')

    expect(kept()).toEqual(['/reader-font/regular'])
    expect(await keptBody('regular')).toBe(1)
    expect(savedKey()).toEqual({ name: 'My Font', variable: false, italic: null })
    expect(facesIn(fonts)).toEqual([REGULAR])
    expect(own.view()).toMatchObject({ state: 'ready', font: { name: 'My Font', variable: false, italic: null } })
    expect(changed).toHaveBeenCalled()
    expect(persist).toHaveBeenCalledOnce()
  })

  it('draws a variable font at every weight', async () => {
    await ownFont().save('regular', file('V.ttf', VARIABLE_FONT))
    expect(savedKey()).toMatchObject({ variable: true })
    expect(facesIn(fonts)).toEqual([{ ...REGULAR, weight: '1 1000' }])
  })

  it('adds an italic beside it, variable or not by its own file', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    expect(await own.save('italic', file('A-Italic.ttf', VARIABLE_FONT, 2))).toBe('ok')
    expect(kept()).toEqual(['/reader-font/italic', '/reader-font/regular'])
    expect(savedKey()).toEqual({ name: 'A', variable: false, italic: { name: 'A-Italic', variable: true } })
    expect(facesIn(fonts)).toEqual([REGULAR, { family: '"Folio Own"', weight: '1 1000', style: 'italic', body: 2 }])
  })

  it('replaces the regular font, and drops the italic, which belonged to the old one', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
    const before = own.view().revision
    expect(await own.save('regular', file('B.ttf', STATIC_FONT, 3))).toBe('ok')
    expect(kept()).toEqual(['/reader-font/regular'])
    expect(savedKey()).toEqual({ name: 'B', variable: false, italic: null })
    expect(facesIn(fonts)).toEqual([{ ...REGULAR, body: 3 }])
    expect(own.view().revision, 'so the page is laid out again').not.toBe(before)
  })

  it('adds an italic to a font that isn’t on the page yet, for both to come when it is asked for', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    fonts.clear()
    const own = ownFont()
    expect(await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))).toBe('ok')
    expect(own.view()).toMatchObject({ state: 'none', font: { italic: { name: 'A-Italic' } } })
    expect(fonts.size).toBe(0)
    expect(await own.load()).toBe('ready')
    expect(facesIn(fonts).map((face) => face.body)).toEqual([1, 2])
  })

  it('replaces the italic alone', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
    await own.save('italic', file('B-Italic.ttf', STATIC_FONT, 3))
    expect(facesIn(fonts).map((face) => face.body)).toEqual([1, 3])
  })

  it('takes one save at a time, so two in a row end on the second', async () => {
    const own = ownFont()
    await Promise.all([
      own.save('regular', file('A.ttf', STATIC_FONT)),
      own.save('regular', file('B.ttf', STATIC_FONT, 2)),
    ])
    expect(savedKey()).toMatchObject({ name: 'B' })
    expect(await keptBody('regular')).toBe(2)
    expect(facesIn(fonts)).toEqual([{ ...REGULAR, body: 2 }])
  })

  it('has no italic to add without a font', async () => {
    expect(await ownFont().save('italic', file('A-Italic.ttf', STATIC_FONT))).toBe('failed')
    expect(kept()).toEqual([])
    expect(savedKey()).toBeNull()
  })
})

describe('a font that can’t be saved', () => {
  const tooLarge = () => {
    const large = file('Large.ttf', STATIC_FONT)
    Object.defineProperty(large, 'size', { value: OWN_FONT_MAX_BYTES + 1 })
    return large
  }
  /** Each refusal, and how it comes about. */
  const refusals: [string, () => File, (() => Partial<OwnFontDeps> | undefined)?][] = [
    ['too-large', tooLarge],
    ['collection', () => new File([new TextEncoder().encode('ttcf and more')], 'Many.ttc')],
    ['not-a-font', () => new File(['a letter'], 'letter.ttf')],
    ['not-a-font', () => file('Damaged.ttf', STATIC_FONT, UNUSABLE)],
    [
      'no-room',
      () => file('A.ttf', STATIC_FONT, 9),
      () => {
        estimate = { quota: 100, usage: 99 }
        return undefined
      },
    ],
    [
      'failed',
      () => {
        const gone = file('Gone.ttf', STATIC_FONT)
        gone.arrayBuffer = () => Promise.reject(new DOMException('moved', 'NotFoundError'))
        return gone
      },
    ],
    ['failed', () => file('A.ttf', STATIC_FONT, 9), () => ({ caches: null })],
  ]

  it.each(refusals)('answers %s, and writes nothing', async (problem, given, arrange) => {
    const own = ownFont(arrange?.())
    expect(await own.save('regular', given())).toBe(problem)
    expect(caches.caches.size).toBe(0)
    expect(savedKey()).toBeNull()
    expect(storage.getItem(PERSIST_ASKED_KEY)).toBeNull()
    expect(fonts.size).toBe(0)
    expect(own.view()).toMatchObject({ state: 'none', font: null })
  })

  it.each(refusals.filter(([problem]) => problem !== 'failed'))(
    'answers %s, and leaves the font that was there',
    async (problem, given, arrange) => {
      const own = ownFont()
      await own.save('regular', file('A.ttf', STATIC_FONT))
      await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
      const before = own.view()
      arrange?.()
      for (const slot of ['regular', 'italic'] as const) expect(await own.save(slot, given())).toBe(problem)
      expect([await keptBody('regular'), await keptBody('italic')]).toEqual([1, 2])
      expect(savedKey()).toEqual({ name: 'A', variable: false, italic: { name: 'A-Italic', variable: false } })
      expect(facesIn(fonts).map((face) => face.body)).toEqual([1, 2])
      expect(own.view()).toBe(before)
    },
  )

  it('takes a file of exactly 20 MB', async () => {
    const largest = file('A.ttf', STATIC_FONT)
    Object.defineProperty(largest, 'size', { value: 20 * 1024 * 1024 })
    expect(await ownFont().save('regular', largest)).toBe('ok')
  })

  it('answers no-room when the cache says the disk is full, and failed for any other error of it', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    const cache = await caches.open(OWN_FONT_CACHE)
    vi.spyOn(cache, 'put').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    expect(await own.save('regular', file('B.ttf', STATIC_FONT, 2))).toBe('no-room')
    vi.spyOn(cache, 'put').mockRejectedValueOnce(new Error('broken'))
    expect(await own.save('regular', file('B.ttf', STATIC_FONT, 2))).toBe('failed')
    expect(await keptBody('regular')).toBe(1)
    expect(facesIn(fonts)).toEqual([REGULAR])
  })

  it('puts the old file back when the new one can’t be remembered', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    const full = vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(await own.save('regular', file('B.ttf', VARIABLE_FONT, 2))).toBe('failed')
    expect(await own.save('italic', file('B-Italic.ttf', STATIC_FONT, 3))).toBe('failed')
    expect(kept()).toEqual(['/reader-font/regular'])
    expect(await keptBody('regular')).toBe(1)
    expect(savedKey()).toEqual({ name: 'A', variable: false, italic: null })
    expect(facesIn(fonts)).toEqual([REGULAR])
    full.mockRestore()
  })

  it('leaves no file behind when the first font can’t be remembered', async () => {
    const own = ownFont({ storage: memoryStorage({}, { blocked: true }) })
    expect(await own.save('regular', file('A.ttf', STATIC_FONT))).toBe('failed')
    expect(kept()).toEqual([])
    expect(fonts.size).toBe(0)
  })
})

describe('loading the saved font', () => {
  async function saved({ italic = false } = {}) {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    if (italic) await own.save('italic', file('A-Italic.ttf', VARIABLE_FONT, 2))
    fonts.clear()
  }

  it('adds its files to the page once, however often it is asked', async () => {
    await saved({ italic: true })
    const own = ownFont()
    expect(own.view()).toMatchObject({ state: 'none', font: { name: 'A' } })
    const loads = [own.load(), own.load()]
    expect(own.view().state).toBe('loading')
    expect(await Promise.all(loads)).toEqual(['ready', 'ready'])
    expect(await own.load()).toBe('ready')
    expect(own.view().state).toBe('ready')
    expect(facesIn(fonts)).toEqual([REGULAR, { family: '"Folio Own"', weight: '1 1000', style: 'italic', body: 2 }])
  })

  it('is none without a saved font', async () => {
    const own = ownFont()
    expect(await own.load()).toBe('missing')
    expect(own.view().state).toBe('none')
  })

  it('is missing when the browser cleared its storage, or the file no longer loads', async () => {
    await saved()
    caches.caches.clear()
    const gone = ownFont()
    expect(await gone.load()).toBe('missing')
    expect(gone.view()).toMatchObject({ state: 'missing', font: { name: 'A' } })
    expect(caches.caches.size, 'no empty cache made by looking').toBe(0)

    await (await caches.open(OWN_FONT_CACHE)).put(
      '/reader-font/regular',
      new Response(fontBytes(STATIC_FONT, UNUSABLE)),
    )
    expect(await ownFont().load()).toBe('missing')
    expect(await ownFont({ caches: null }).load()).toBe('missing')
    expect(fonts.size).toBe(0)
  })

  it('goes without an italic that is gone', async () => {
    await saved({ italic: true })
    await (await caches.open(OWN_FONT_CACHE)).delete('/reader-font/italic')
    expect(await ownFont().load()).toBe('ready')
    expect(facesIn(fonts)).toEqual([REGULAR])
  })

  it('is ready once the missing file is added again', async () => {
    await saved()
    caches.caches.clear()
    const own = ownFont()
    await own.load()
    expect(await own.save('regular', file('A.ttf', STATIC_FONT))).toBe('ok')
    expect(own.view().state).toBe('ready')
    expect(await own.load()).toBe('ready')
    expect(facesIn(fonts)).toEqual([REGULAR])
  })

  it('waits for the boot script when it is already loading the font, instead of loading it twice', async () => {
    await saved()
    let finish: (state: 'ready') => void = () => {}
    const booting = new Promise<'ready'>((resolve) => {
      finish = resolve
    })
    const own = ownFont({ booted: () => booting })
    const loaded = own.load({ hide: true })
    expect(own.view().state).toBe('loading')
    expect(attributes.size, 'the boot script hides the text itself').toBe(0)
    finish('ready')
    expect(await loaded).toBe('ready')
    expect(fonts.size).toBe(0)
  })

  it('loads a font added after the boot script’s was removed itself', async () => {
    await saved()
    const own = ownFont({ booted: () => Promise.resolve('ready') })
    await own.load()
    await own.remove('regular')
    await saved()
    expect(await own.load()).toBe('ready')
    expect(facesIn(fonts)).toEqual([REGULAR])
  })

  it('lets a save made while it loads have the last word', async () => {
    await saved()
    const own = ownFont()
    const loaded = own.load()
    const save = own.save('regular', file('B.ttf', STATIC_FONT, 2))
    await Promise.all([loaded, save])
    expect(facesIn(fonts)).toEqual([{ ...REGULAR, body: 2 }])
  })
})

describe('hiding the text while the font loads', () => {
  const hidden = () => attributes.get('data-own-font')

  it('hides it until the font is there, when asked to', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    expect(hidden()).toBeUndefined()
    const own = ownFont()
    const loaded = own.load({ hide: true })
    expect(hidden()).toBe('loading')
    await loaded
    expect(hidden()).toBeUndefined()
    await ownFont().load()
    expect(hidden()).toBeUndefined()
  })

  it('shows it after 400ms whatever happens, and lets the font come later', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    fonts.clear()
    vi.useFakeTimers()
    try {
      let find: (response: Response | undefined) => void = () => {}
      vi.spyOn(caches, 'match').mockImplementation(
        () =>
          new Promise((resolve) => {
            find = resolve
          }),
      )
      const own = ownFont()
      const loaded = own.load({ hide: true })
      expect(HIDE_MS).toBe(400)
      vi.advanceTimersByTime(399)
      expect(hidden()).toBe('loading')
      vi.advanceTimersByTime(1)
      expect(hidden()).toBeUndefined()
      expect(own.view().state).toBe('loading')
      find(new Response(fontBytes(STATIC_FONT, 1)))
      expect(await loaded).toBe('ready')
      expect(facesIn(fonts)).toEqual([REGULAR])
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows it when the file is missing', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    caches.caches.clear()
    await ownFont().load({ hide: true })
    expect(hidden()).toBeUndefined()
  })
})

describe('removing the font', () => {
  it('takes the italic, the files and what is remembered with the regular one', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
    await own.remove('regular')
    expect(caches.caches.has(OWN_FONT_CACHE)).toBe(false)
    expect(storage.getItem(OWN_FONT_KEY)).toBeNull()
    expect(fonts.size).toBe(0)
    expect(own.view()).toMatchObject({ state: 'none', font: null })
  })

  it('removes the italic alone', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
    await own.remove('italic')
    expect(kept()).toEqual(['/reader-font/regular'])
    expect(savedKey()).toEqual({ name: 'A', variable: false, italic: null })
    expect(facesIn(fonts)).toEqual([REGULAR])
    expect(own.view()).toMatchObject({ state: 'ready', font: { italic: null } })
  })

  it('forgets the font even when the cache can’t be cleared', async () => {
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.save('italic', file('A-Italic.ttf', STATIC_FONT, 2))
    vi.spyOn(caches, 'open').mockRejectedValue(new Error('broken'))
    vi.spyOn(caches, 'delete').mockRejectedValue(new Error('broken'))
    await own.remove('italic')
    expect(own.view().font).toMatchObject({ italic: null })
    await own.remove('regular')
    expect(own.view()).toMatchObject({ state: 'none', font: null })
    expect(fonts.size).toBe(0)
  })

  it('leaves other fonts on the page alone', async () => {
    fonts.add(new FakeFontFace('Literata Variable', new ArrayBuffer(1)))
    const own = ownFont()
    await own.save('regular', file('A.ttf', STATIC_FONT))
    await own.remove('regular')
    expect(facesIn(fonts).map((face) => face.family)).toEqual(['"Literata Variable"'])
  })
})

describe('this page’s own font', () => {
  it('can be kept only where there is Cache Storage', () => {
    vi.stubGlobal('caches', undefined)
    expect(canKeepFont()).toBe(false)
    vi.stubGlobal('caches', caches.api)
    expect(canKeepFont()).toBe(true)
  })

  it('is one for the whole page, over the browser’s own storage and fonts, and goes by the boot script’s load', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    fonts.clear()
    const window: { __folioOwnFont?: Promise<'ready' | 'missing'> } = { __folioOwnFont: Promise.resolve('missing') }
    vi.stubGlobal('caches', caches.api)
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('FontFace', FakeFontFace)
    vi.stubGlobal('document', { fonts, documentElement: { setAttribute: () => {}, removeAttribute: () => {} } })
    vi.stubGlobal('window', window)

    expect(pageFont()).toBe(pageFont())
    expect(await pageFont().load()).toBe('missing')
    expect(await pageFont().save('regular', file('B.ttf', STATIC_FONT, 2))).toBe('ok')
    expect(facesIn(fonts)).toEqual([{ ...REGULAR, body: 2 }])
    expect(savedKey()).toMatchObject({ name: 'B' })
  })
})

describe('the reader’s font and the account', () => {
  it('stays after signing out, and after the last download is removed', async () => {
    await ownFont().save('regular', file('A.ttf', STATIC_FONT))
    const env = { caches: caches.api, storage, now: () => 1 }
    await beforeSignOut(
      storage,
      { flush: async () => {}, enable: () => {} },
      () => removeDownload('emma', env),
      () => {},
      { send: async () => {}, forget: () => {} },
    )
    expect(kept()).toEqual(['/reader-font/regular'])
    expect(savedKey()).toMatchObject({ name: 'A' })
    expect(await ownFont().load()).toBe('ready')
  })
})
