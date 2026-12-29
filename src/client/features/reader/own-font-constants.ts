/**
 * Constants and descriptor helper for the reader's own font, shared between the pre-paint boot script and `own-font.ts`
 * so the boot script does not pull offline download and reader stores into the root entry bundle.
 */
export const OWN_FONT_CACHE = 'folio-font-v1'
/** Where each file is kept in the cache, at addresses the server never answers. */
export const OWN_FONT_PATHS = { regular: '/reader-font/regular', italic: '/reader-font/italic' } as const
export const OWN_FONT_KEY = 'reader-own-font'
export const OWN_FONT_FAMILY = 'Folio Own'
/** Set to `loading` on the page while its text is hidden, so that it first shows in its own font. */
export const HIDE_ATTRIBUTE = 'data-own-font'
/** The longest the text stays hidden for a font that is slow to load. */
export const HIDE_MS = 400

/** How a file is declared to the browser: without a range, a variable font would draw every weight alike. */
export const faceDescriptors = (variable: boolean, style: 'normal' | 'italic') => ({
  weight: variable ? '1 1000' : '400',
  style,
})
