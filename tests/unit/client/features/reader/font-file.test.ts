import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fontName, readFontFile } from '~/client/features/reader/font-file'

const installed = (path: string) => new Uint8Array(readFileSync(`node_modules/${path}`))
const ascii = (text: string) => [...text].map((character) => character.charCodeAt(0))
const u16 = (value: number) => [value >> 8, value & 255]
const zeros = (count: number) => Array<number>(count).fill(0)

const TRUETYPE = [0, 1, 0, 0]

/** The start of a TrueType or OpenType file: its header and its table directory, without the tables. */
const sfnt = (tables: string[], signature = TRUETYPE) =>
  new Uint8Array([
    ...signature,
    ...u16(tables.length),
    ...zeros(6),
    ...tables.flatMap((tag) => [...ascii(tag), ...zeros(12)]),
  ])

/** The start of a WOFF file: its 44-byte header, and 20 bytes for each table. */
const woff = (tables: string[]) =>
  new Uint8Array([
    ...ascii('wOFF'),
    ...TRUETYPE,
    ...zeros(4),
    ...u16(tables.length),
    ...zeros(30),
    ...tables.flatMap((tag) => [...ascii(tag), ...zeros(16)]),
  ])

/** The start of a WOFF2 file: its 48-byte header, and each table as the bytes of its directory entry. */
const woff2 = (entries: number[][], flavour = TRUETYPE) =>
  new Uint8Array([...ascii('wOF2'), ...flavour, ...zeros(4), ...u16(entries.length), ...zeros(34), ...entries.flat()])

const CMAP = [0, 10]
/** glyf as WOFF2 rewrites it, with a length of two bytes and then the length it is rewritten to. */
const GLYF = [10, 0x81, 0x00, 20]
/** glyf left as it was, transform version 3, which has the one length. */
const PLAIN_GLYF = [0b11_000000 | 10, 20]
/** hmtx rewritten, transform version 1, which has both lengths. */
const HMTX = [0b01_000000 | 3, 10, 10]
const FVAR = [47, 10]

describe('readFontFile', () => {
  it('tells a variable font from a static one in the fonts the reader ships', () => {
    const variable = installed('@fontsource-variable/literata/files/literata-latin-wght-normal.woff2')
    expect(readFontFile(variable)).toEqual({ variable: true })
    for (const kind of ['woff', 'woff2'])
      expect(
        readFontFile(installed(`@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.${kind}`)),
        kind,
      ).toEqual({ variable: false })
    const ttf = installed('@expo-google-fonts/literata/400Regular/Literata_400Regular.ttf')
    expect(readFontFile(ttf)).toEqual({ variable: false })
  })

  it('finds fvar in a TrueType, OpenType or WOFF table directory', () => {
    for (const signature of [TRUETYPE, ascii('true'), ascii('OTTO')]) {
      expect(readFontFile(sfnt(['cmap', 'fvar', 'glyf'], signature))).toEqual({ variable: true })
      expect(readFontFile(sfnt(['cmap', 'glyf'], signature))).toEqual({ variable: false })
    }
    expect(readFontFile(woff(['cmap', 'fvar']))).toEqual({ variable: true })
    expect(readFontFile(woff(['cmap', 'glyf']))).toEqual({ variable: false })
  })

  it('finds fvar in a WOFF2 directory past tables of every shape', () => {
    expect(readFontFile(woff2([CMAP, GLYF, PLAIN_GLYF, HMTX, FVAR]))).toEqual({ variable: true })
    expect(readFontFile(woff2([CMAP, GLYF, PLAIN_GLYF, HMTX]))).toEqual({ variable: false })
    /** A table by its name, not its number: flag 63, then the tag. */
    expect(readFontFile(woff2([CMAP, [63, ...ascii('fvar'), 10]]))).toEqual({ variable: true })
    expect(readFontFile(woff2([[63, ...ascii('zzzz'), 10], CMAP]))).toEqual({ variable: false })
    /** A length of 47 isn't a table numbered 47. */
    expect(readFontFile(woff2([[0, 47], CMAP]))).toEqual({ variable: false })
  })

  it('refuses a collection, as a file or packed as WOFF2', () => {
    expect(readFontFile(sfnt(['cmap'], ascii('ttcf')))).toEqual({ problem: 'collection' })
    expect(readFontFile(woff2([CMAP], ascii('ttcf')))).toEqual({ problem: 'collection' })
  })

  it('refuses what isn’t a font', () => {
    const png = new Uint8Array([0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, ...zeros(100)])
    for (const bytes of [png, new Uint8Array(), new Uint8Array(zeros(200)), new Uint8Array(ascii('%PDF-1.7 and on'))])
      expect(readFontFile(bytes)).toEqual({ problem: 'not-a-font' })
    for (const bytes of [sfnt([]), woff([]), woff2([])]) expect(readFontFile(bytes)).toEqual({ problem: 'not-a-font' })
    /** A length that never ends. */
    expect(readFontFile(woff2([[0, 0x81, 0x81, 0x81, 0x81, 0x81, 0x01], FVAR]))).toEqual({ problem: 'not-a-font' })
  })

  it('refuses a header cut off anywhere, without throwing', () => {
    for (const whole of [sfnt(['cmap', 'glyf']), woff(['cmap', 'glyf']), woff2([CMAP, GLYF, HMTX])]) {
      expect(readFontFile(whole)).toEqual({ variable: false })
      for (let length = 0; length < whole.length; length++)
        expect(readFontFile(whole.slice(0, length)), `${length} bytes`).toEqual({ problem: 'not-a-font' })
    }
  })

  it('reads bytes that are part of a larger buffer', () => {
    const whole = sfnt(['cmap', 'fvar'])
    const padded = new Uint8Array(whole.length + 7)
    padded.set(whole, 7)
    expect(readFontFile(padded.subarray(7))).toEqual({ variable: true })
  })
})

describe('fontName', () => {
  it('is the file’s name without its extension, with spaces for underscores', () => {
    expect(fontName('Dyslexie_Regular.ttf')).toBe('Dyslexie Regular')
    expect(fontName('Bookerly.v2.WOFF2')).toBe('Bookerly.v2')
    expect(fontName('no extension')).toBe('no extension')
  })

  it('drops control characters and spaces at the ends, and keeps at most 60 characters', () => {
    expect(fontName('\u0000 A\u0007\u202eB\u0085 .otf')).toBe('AB')
    expect(fontName(`${'é'.repeat(80)}.ttf`)).toBe('é'.repeat(60))
    expect(fontName(`${'🅰'.repeat(80)}.ttf`)).toBe('🅰'.repeat(60))
  })

  it('still names a file whose name leaves nothing', () => {
    expect(fontName('.ttf')).toBe('.ttf')
    expect(fontName('___.ttf')).toBe('___.ttf')
  })
})
