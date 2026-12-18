import dyslexicItalicUrl from '@fontsource/opendyslexic/files/opendyslexic-latin-400-italic.woff2?url'
import dyslexicUrl from '@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.woff?url'
import literataUrl from '@fontsource-variable/literata/files/literata-latin-wght-normal.woff2?url'
import { onTestFinished, vi } from 'vitest'
import { createOwnFont, OWN_FONT_FAMILY, OWN_FONT_KEY, type OwnFontStore } from '~/client/features/reader/own-font'
import { FakeCacheStorage } from '../../fixtures/cache-storage'

const URLS = { static: dyslexicUrl, italic: dyslexicItalicUrl, variable: literataUrl }

/** A real font file: OpenDyslexic as WOFF, its italic as WOFF2, or Literata, which is variable, as WOFF2. */
export async function fontFile(kind: keyof typeof URLS, name: string): Promise<File> {
  return new File([await (await fetch(URLS[kind])).arrayBuffer()], name)
}

/**
 * Keeps every file read from `caches` waiting until the function it answers is called, as for a font that is slow to
 * load.
 */
export function holdFontFiles(caches: FakeCacheStorage): () => void {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const match = caches.match.bind(caches)
  vi.spyOn(caches, 'match').mockImplementation(async (...args) => {
    await held
    return match(...args)
  })
  return release
}

/**
 * The reader's own font over the browser's real `FontFace` and `document.fonts`, with its files in a cache of the
 * test's own: test files run side by side in one origin, and would replace each other's. `reload` is the page opened
 * again: what is kept stays, and nothing is loaded yet. Everything is cleared when the test finishes.
 */
export function testOwnFont(): { store: () => OwnFontStore; caches: FakeCacheStorage; reload: () => void } {
  const caches = new FakeCacheStorage()
  const clear = () => {
    for (const face of [...document.fonts])
      if (face.family.replaceAll('"', '') === OWN_FONT_FAMILY) document.fonts.delete(face)
  }
  const open = () =>
    createOwnFont({
      caches: caches.api,
      storage: localStorage,
      fonts: document.fonts,
      createFace: (family, source, descriptors) => new FontFace(family, source, descriptors),
      storageManager: null,
      page: document.documentElement,
      booted: () => undefined,
    })
  localStorage.removeItem(OWN_FONT_KEY)
  let store = open()
  onTestFinished(() => {
    clear()
    localStorage.removeItem(OWN_FONT_KEY)
  })
  return {
    store: () => store,
    caches,
    reload: () => {
      clear()
      store = open()
    },
  }
}
