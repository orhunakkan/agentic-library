import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { Resvg } from '@resvg/resvg-js'
import { SITE_NAME, SITE_TAGLINE } from '../../src/shared/lib/site.ts'
import { appIconSvg, brandMarkSvg } from '../../src/shared/pwa/app-icon.ts'
import { THEME_COLOR } from '../../src/shared/pwa/manifest.ts'

/**
 * Draws the Google Play listing's icon and feature graphics into `android/play/`:
 *
 *   node scripts/android/store-graphics.ts
 *
 * The icon is the site's own, full bleed, as Play rounds it. The feature graphic has the tagline in each language, so
 * each has its own; Play shows the English icon in every language. The screenshots beside them are taken by hand.
 */

const require = createRequire(import.meta.url)

/** Literata, Folio's reading font, as in the share cards (`src/server/card-image.ts`). */
const FONTS = ['400Regular/Literata_400Regular.ttf', '600SemiBold/Literata_600SemiBold.ttf'].map((file) =>
  require.resolve(`@expo-google-fonts/literata/${file}`),
)

const ICON_SIZE = 512
const FEATURE = { width: 1024, height: 500 }

/** The site's tagline as its own pages have it in each language. */
const TAGLINES: Readonly<Record<string, string>> = {
  'en-US': SITE_TAGLINE,
  'es-ES': 'Un lugar tranquilo para leer y escuchar.',
  'de-DE': 'Ein ruhiger Ort zum Lesen und Hören.',
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** RGBA pixels as a PNG without alpha, which Play asks of a feature graphic and resvg can't write. */
export function opaquePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  /** 8 bits a channel, RGB. */
  header.set([8, 2], 8)
  const stride = 1 + width * 3
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4
      rows.set(rgba.subarray(from, from + 3), y * stride + 1 + x * 3)
    }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })),
    pngChunk('IEND', new Uint8Array()),
  ])
}

export const storeIcon = (): Buffer =>
  new Resvg(appIconSvg(ICON_SIZE), { fitTo: { mode: 'width', value: ICON_SIZE } }).render().asPng()

/** The mark, the name and the tagline on navy, in the middle, as Play may crop the edges. */
export function featureGraphic(tagline: string): Buffer {
  const { width, height } = FEATURE
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${THEME_COLOR}"/>${brandMarkSvg({ x: 312, y: 142, size: 120 })}<text x="464" y="234" fill="#ffffff" font-family="Literata" font-size="104" font-weight="600">${SITE_NAME}</text><text x="${width / 2}" y="340" fill="#C9CDDD" font-family="Literata" font-size="36" text-anchor="middle">${tagline}</text></svg>`
  const image = new Resvg(svg, { font: { fontFiles: FONTS, loadSystemFonts: false } }).render()
  return opaquePng(image.pixels, width, height)
}

if (import.meta.main) {
  const save = (language: string, name: string, png: Buffer) => {
    const folder = join(import.meta.dirname, '../../android/play', language, 'images')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, name), png)
    console.log(`${language}/images/${name} (${png.length} bytes)`)
  }
  save('en-US', 'icon.png', storeIcon())
  for (const [language, tagline] of Object.entries(TAGLINES))
    save(language, 'featureGraphic.png', featureGraphic(tagline))
}
