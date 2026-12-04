import '@tanstack/react-start/server-only'
import { createRequire } from 'node:module'
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js'

const require = createRequire(import.meta.url)

/**
 * Literata, Folio's reading font, as TrueType files from @expo-google-fonts/literata: resvg can't read the WOFF2 files
 * the app ships, and the Docker image has no system fonts, so the cards bring their own.
 */
export const CARD_FONTS: readonly string[] = [
  '400Regular/Literata_400Regular.ttf',
  '400Regular_Italic/Literata_400Regular_Italic.ttf',
  '600SemiBold/Literata_600SemiBold.ttf',
].map((file) => require.resolve(`@expo-google-fonts/literata/${file}`))

/**
 * How resvg draws a card: at `width`, with the shipped Literata. System fonts stay on unless asked not to, so text in a
 * script Literata lacks can still find a font on a machine that has one.
 */
export function cardOptions(width: number, { loadSystemFonts = true } = {}): ResvgRenderOptions {
  return {
    fitTo: { mode: 'width', value: width },
    font: {
      fontFiles: [...CARD_FONTS],
      loadSystemFonts,
      defaultFontFamily: 'Literata',
      serifFamily: 'Literata',
    },
  }
}

/** Draws a card's SVG as a PNG, `width` pixels wide. */
export function renderCardPng(svg: string, width: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new Resvg(svg, cardOptions(width)).render().asPng())
}
