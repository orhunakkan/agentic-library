import {
  askPersistOnce,
  type DownloadOptions,
  defaultStorageManager,
  hasRoom,
} from '~/client/features/offline/download'
import { browserStorage, readItem, removeItem, writeItem } from '~/client/lib/storage-keys'
import { isObject } from '~/shared/lib/json-shape'
import { fontName, readFontFile } from './font-file'

/**
 * The reader's own font: one file, with an italic one if they have it, kept in this browser's Cache Storage and never
 * sent to Folio. It stays when the reader signs out, as the type size does, until they remove it. The boot script loads
 * it too, before the first paint, from the names below.
 */
export const OWN_FONT_CACHE = 'folio-font-v1'
/** Where each file is kept in the cache, at addresses the server never answers. */
export const OWN_FONT_PATHS = { regular: '/reader-font/regular', italic: '/reader-font/italic' } as const
export const OWN_FONT_KEY = 'reader-own-font'
export const OWN_FONT_FAMILY = 'Folio Own'
/** Room for a full Japanese font; a larger one would slow every page load. */
export const OWN_FONT_MAX_BYTES = 20 * 1024 * 1024
/** Set to `loading` on the page while its text is hidden, so that it first shows in its own font. */
export const HIDE_ATTRIBUTE = 'data-own-font'
/** The longest the text stays hidden for a font that is slow to load. */
export const HIDE_MS = 400

export type OwnFontSlot = keyof typeof OWN_FONT_PATHS
export type OwnFontProblem = 'too-large' | 'collection' | 'not-a-font' | 'no-room' | 'failed'

interface OwnFontFile {
  name: string
  /** Whether it is a variable font, which draws every weight; a static one has its own and a bold the browser draws. */
  variable: boolean
}
export interface OwnFont extends OwnFontFile {
  italic: OwnFontFile | null
}

export interface OwnFontView {
  /**
   * `none` while nothing asked for a font, `missing` when one is remembered and its file is gone, as after the browser
   * cleared its storage.
   */
  state: 'none' | 'loading' | 'ready' | 'missing'
  font: OwnFont | null
  /** Goes up whenever the faces on the page change, so the page can be laid out again. */
  revision: number
}

/** What a page without a font of its own shows, and what the server renders. */
export const NO_OWN_FONT: OwnFontView = { state: 'none', font: null, revision: 0 }

declare global {
  interface Window {
    /** The boot script's own load of the font, on the pages where it starts one. */
    __folioOwnFont?: Promise<'ready' | 'missing'>
  }
}

function parseFile(value: unknown): OwnFontFile | null {
  if (!isObject(value) || typeof value.name !== 'string' || typeof value.variable !== 'boolean') return null
  return { name: value.name, variable: value.variable }
}

/** What is remembered of the font, under `OWN_FONT_KEY`. */
export function parseOwnFont(raw: string | null): OwnFont | null {
  try {
    const value: unknown = JSON.parse(raw ?? 'null')
    const font = parseFile(value)
    return font && isObject(value) ? { ...font, italic: parseFile(value.italic) } : null
  } catch {
    return null
  }
}

export const readOwnFont = (storage: Storage | null) => parseOwnFont(readItem(storage, OWN_FONT_KEY))

/** How a file is declared to the browser: without a range, a variable font would draw every weight alike. */
export const faceDescriptors = (variable: boolean, style: 'normal' | 'italic') => ({
  weight: variable ? '1 1000' : '400',
  style,
})

const STYLES = { regular: 'normal', italic: 'italic' } as const

export interface OwnFontDeps {
  caches: CacheStorage | null
  storage: Storage | null
  fonts: FontFaceSet
  createFace: (family: string, source: ArrayBuffer, descriptors: FontFaceDescriptors) => FontFace
  storageManager: DownloadOptions['storageManager']
  /** The page's root element. */
  page: Pick<Element, 'setAttribute' | 'removeAttribute'>
  /** The boot script's load, when it started one. */
  booted: () => Window['__folioOwnFont']
}

export interface OwnFontStore {
  view: () => OwnFontView
  subscribe: (listener: () => void) => () => void
  /** Adds the saved font to the page, once. With `hide`, the text is hidden until then, for `HIDE_MS` at most. */
  load: (options?: { hide?: boolean }) => Promise<'ready' | 'missing'>
  save: (slot: OwnFontSlot, file: File) => Promise<'ok' | OwnFontProblem>
  /** Removes a file; the regular one takes the italic with it. */
  remove: (slot: OwnFontSlot) => Promise<void>
}

/** Takes the font's faces off the page: those of one file, or all of them. The boot script's are among them. */
function dropFaces(fonts: FontFaceSet, slot?: OwnFontSlot): void {
  for (const face of [...fonts]) {
    if (face.family.replaceAll('"', '') === OWN_FONT_FAMILY && (!slot || face.style === STYLES[slot])) {
      fonts.delete(face)
    }
  }
}

/** Hides the page's text while the saved font loads, revealing it after `HIDE_MS` at most or when cancelled. */
function hidePageText(page: Pick<Element, 'setAttribute' | 'removeAttribute'>): () => void {
  const reveal = () => page.removeAttribute(HIDE_ATTRIBUTE)
  page.setAttribute(HIDE_ATTRIBUTE, 'loading')
  const timer = setTimeout(reveal, HIDE_MS)
  return () => {
    clearTimeout(timer)
    reveal()
  }
}

/** Puts a file in the cache and remembers the font with it, or leaves both as they were. */
async function keepFontFile(
  cache: Cache,
  storage: Storage | null,
  slot: OwnFontSlot,
  bytes: ArrayBuffer,
  font: OwnFont,
): Promise<boolean> {
  const path = OWN_FONT_PATHS[slot]
  /** Read before it is replaced, as a response can't be read once its entry is gone. */
  const before = await (await cache.match(path))?.arrayBuffer()
  await cache.put(path, new Response(bytes))
  if (writeItem(storage, OWN_FONT_KEY, JSON.stringify(font))) return true
  if (before) await cache.put(path, new Response(before))
  else await cache.delete(path)
  return false
}

const isQuotaError = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === 'QuotaExceededError'

export function createOwnFont({
  caches,
  storage,
  fonts,
  createFace,
  storageManager,
  page,
  booted,
}: OwnFontDeps): OwnFontStore {
  let view: OwnFontView = { ...NO_OWN_FONT, font: readOwnFont(storage) }
  let loading: Promise<'ready' | 'missing'> | null = null
  /** The boot script's load, until a change here makes it out of date. */
  let boot = booted
  const listeners = new Set<() => void>()
  const show = (next: Partial<OwnFontView>) => {
    view = { ...view, ...next }
    for (const listener of listeners) listener()
  }

  const faceOf = (slot: OwnFontSlot, variable: boolean, bytes: ArrayBuffer) =>
    createFace(OWN_FONT_FAMILY, bytes, faceDescriptors(variable, STYLES[slot])).load()

  const keptFace = async (slot: OwnFontSlot, file: OwnFontFile): Promise<FontFace | null> => {
    const kept = await caches?.match(OWN_FONT_PATHS[slot], { cacheName: OWN_FONT_CACHE })
    return kept ? faceOf(slot, file.variable, await kept.arrayBuffer()) : null
  }

  const addFaces = async (font: OwnFont): Promise<'ready' | 'missing'> => {
    const [regular, italic] = await Promise.all([
      keptFace('regular', font).catch(() => null),
      font.italic && keptFace('italic', font.italic).catch(() => null),
    ])
    if (!regular) return 'missing'
    fonts.add(regular)
    if (italic) fonts.add(italic)
    return 'ready'
  }

  const load: OwnFontStore['load'] = ({ hide = false } = {}) => {
    if (loading) return loading
    const font = readOwnFont(storage)
    if (!font) return Promise.resolve('missing')
    const started = boot()
    const reveal = hide && !started ? hidePageText(page) : () => {}
    show({ state: 'loading', font })
    loading = (started ?? addFaces(font)).then((state) => {
      reveal()
      show({ state, revision: view.revision + 1 })
      return state
    })
    return loading
  }

  /** Saves and removals run one after another, and after a load that has started, so the last one asked for stands. */
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const turn = last.then(() => loading ?? boot()).then(change)
    last = turn.catch(() => {})
    return turn
  }

  const applySavedFace = async (cache: Cache, slot: OwnFontSlot, face: FontFace, font: OwnFont) => {
    if (slot === 'regular') {
      await cache.delete(OWN_FONT_PATHS.italic).catch(() => false)
      dropFaces(fonts)
      boot = () => undefined
      loading = Promise.resolve('ready')
    } else {
      dropFaces(fonts, 'italic')
    }
    /** An italic for a font that isn't on the page comes with it, when it is loaded. */
    if (slot === 'regular' || view.state === 'ready') fonts.add(face)
    show({ state: slot === 'regular' ? 'ready' : view.state, font, revision: view.revision + 1 })
  }

  const save = async (slot: OwnFontSlot, file: File): Promise<'ok' | OwnFontProblem> => {
    if (!caches) return 'failed'
    if (file.size > OWN_FONT_MAX_BYTES) return 'too-large'
    try {
      const bytes = await file.arrayBuffer()
      const read = readFontFile(new Uint8Array(bytes))
      if ('problem' in read) return read.problem
      const face = await faceOf(slot, read.variable, bytes).catch(() => null)
      if (!face) return 'not-a-font'
      const added: OwnFontFile = { name: fontName(file.name), variable: read.variable }
      const saved = readOwnFont(storage)
      if (slot === 'italic' && !saved) return 'failed'
      const font: OwnFont = slot === 'italic' && saved ? { ...saved, italic: added } : { ...added, italic: null }
      if (!(await hasRoom(bytes.byteLength, storageManager))) return 'no-room'
      await askPersistOnce({ storage }, storageManager)
      const cache = await caches.open(OWN_FONT_CACHE)
      if (!(await keepFontFile(cache, storage, slot, bytes, font))) return 'failed'
      await applySavedFace(cache, slot, face, font)
      return 'ok'
    } catch (error) {
      return isQuotaError(error) ? 'no-room' : 'failed'
    }
  }

  const remove = async (slot: OwnFontSlot) => {
    const saved = readOwnFont(storage)
    if (slot === 'italic' && saved) {
      const font = { ...saved, italic: null }
      writeItem(storage, OWN_FONT_KEY, JSON.stringify(font))
      await caches
        ?.open(OWN_FONT_CACHE)
        .then((cache) => cache.delete(OWN_FONT_PATHS.italic))
        .catch(() => false)
      dropFaces(fonts, 'italic')
      show({ font, revision: view.revision + 1 })
      return
    }
    removeItem(storage, OWN_FONT_KEY)
    await caches?.delete(OWN_FONT_CACHE).catch(() => false)
    dropFaces(fonts)
    boot = () => undefined
    loading = null
    show({ state: 'none', font: null, revision: view.revision + 1 })
  }

  return {
    view: () => view,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load,
    save: (slot, file) => inTurn(() => save(slot, file)),
    remove: (slot) => inTurn(() => remove(slot)),
  }
}

/** Whether this browser can keep a font at all: Cache Storage is missing on plain http. */
export const canKeepFont = () => typeof caches !== 'undefined'

let store: OwnFontStore | null = null

/** This page's own font, made the first time a browser asks for it. */
export function ownFont(): OwnFontStore {
  store ??= createOwnFont({
    caches: canKeepFont() ? caches : null,
    storage: browserStorage(),
    fonts: document.fonts,
    createFace: (family, source, descriptors) => new FontFace(family, source, descriptors),
    storageManager: defaultStorageManager(),
    page: document.documentElement,
    booted: () => window.__folioOwnFont,
  })
  return store
}
