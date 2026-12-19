import type { NotePage } from './format.ts'
import { strokeRadius } from './outline.ts'
import { PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'

/**
 * The words of a note's pages as a PDF's invisible text, so a reader of the PDF can search and copy them. They are
 * written in Type 3 fonts whose one glyph draws nothing, so the page looks as it did and no font file is needed: what a
 * character is comes from the font's ToUnicode map alone (PDF 32000-1, 9.6.5 and 9.10.3). Text rendering mode 3,
 * invisible, would do nothing here: it has no effect on a Type 3 font (9.3.6).
 */

/** How many characters a font holds: each is one byte in the page's drawing. */
const FONT_SIZE = 256

/** How many characters one `bfchar` block of a ToUnicode map may list. */
const BFCHAR_MAX = 100

/** The glyph every character uses: 500 of its 1,000 units wide, with nothing drawn. */
const GLYPH_WIDTH = 500
export const EMPTY_GLYPH = `${GLYPH_WIDTH} 0 d0`

/** The narrowest and lowest the box of a page's lines is, in page units (1 cm), as around a dot. */
const BOX_MIN = 100

/** The type size, as a share of a line's height. */
const TYPE_SHARE = 0.8

/**
 * The least a line is stretched to. Squeezed much further, as one long line down a tall box would be, its spaces are so
 * narrow beside its type that pdf.js and Poppler take them for none and run the words together; its type is smaller
 * instead. Half leaves a space a quarter of the type size wide, as in ordinary fonts.
 */
const STRETCH_MIN = 0.5

/** How far below the middle of its line the baseline is, as a share of the type size, so the type is centred. */
const BASELINE_DROP = 0.3

/** PDF points in a page unit, and an A4 page's height in points. */
const POINTS = 0.283465
const PAGE_POINTS = 841.89

/** By script extensions, so the tatweel that stretches an Arabic word, which belongs to no one script, is in it. */
const RTL_LETTER = /(?=\p{L})[\p{scx=Arabic}\p{scx=Hebrew}]/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const DIGIT = /\p{N}/u
const MARK = /\p{M}/u

/** Signs that are part of the number they touch, such as 50% or $50, and stay on its side of it. */
const NUMBER_SIGN = /[\p{Sc}%#°]/u

/** The share of a line's characters that are Arabic or Hebrew letters from which pdf.js reads it from right to left. */
const RTL_SHARE = 0.3

/** Whether most readers of a PDF take a line as running from right to left. */
const isRtlLine = (chars: readonly string[]) =>
  chars.length > 0 && chars.filter((char) => RTL_LETTER.test(char)).length / chars.length >= RTL_SHARE

type Direction = 'rtl' | 'ltr' | null

/**
 * Each character's own direction: none for spaces and punctuation, a mark's that of the letter it sits on, and a sign's
 * that of the number it touches.
 */
function directions(chars: readonly string[]): Direction[] {
  let last: Direction = null
  const inNumber = (i: number) =>
    NUMBER_SIGN.test(chars[i] as string) && (DIGIT.test(chars[i - 1] ?? '') || DIGIT.test(chars[i + 1] ?? ''))
  return chars.map((char, i) => {
    if (RTL_LETTER.test(char)) last = 'rtl'
    else if (LETTER_OR_DIGIT.test(char) || inNumber(i)) last = 'ltr'
    else if (!MARK.test(char)) last = null
    return last
  })
}

/** Where the run starting at `from` ends: matching characters with spaces and punctuation between, or outside ones. */
function runEnd(own: readonly Direction[], from: number, direction: 'rtl' | 'ltr'): number {
  if (own[from] !== direction) {
    let end = from
    while (end < own.length && own[end] !== direction) end++
    return end
  }
  let end = from
  for (let i = from; i < own.length && (own[i] === direction || own[i] === null); i++) {
    if (own[i] === direction) end = i + 1
  }
  return end
}

/**
 * A line cut into runs of `direction`, each from its first such character to its last with any spaces and punctuation
 * between, and what lies outside them.
 */
function runsOf(chars: readonly string[], direction: 'rtl' | 'ltr'): { run: boolean; chars: string[] }[] {
  const own = directions(chars)
  const parts: { run: boolean; chars: string[] }[] = []
  let from = 0
  while (from < chars.length) {
    const end = runEnd(own, from, direction)
    parts.push({ run: own[from] === direction, chars: chars.slice(from, end) })
    from = end
  }
  return parts
}

/**
 * A line's characters in the order they appear from left to right, as a PDF holds them: its readers turn Arabic and
 * Hebrew back. A right-to-left line is reversed but for its runs of other letters and digits, which keep their own
 * order; in any other line only the Arabic and Hebrew runs are reversed, where they stand.
 */
export function visualOrder(line: string): string {
  const chars = [...line]
  if (isRtlLine(chars))
    return runsOf(chars, 'ltr')
      .reverse()
      .flatMap((part) => (part.run ? part.chars : part.chars.reverse()))
      .join('')
  return runsOf(chars, 'rtl')
    .flatMap((part) => (part.run ? part.chars.reverse() : part.chars))
    .join('')
}

export interface TextBox {
  left: number
  top: number
  width: number
  height: number
}

/** One side of the box: from `min` to `max` kept on a page `size` long, and at least BOX_MIN, about its middle. */
function side(min: number, max: number, size: number): [from: number, length: number] {
  const from = Math.max(0, min)
  const to = Math.min(size, max)
  if (to - from >= BOX_MIN) return [from, to - from]
  return [Math.min(size - BOX_MIN, Math.max(0, (from + to - BOX_MIN) / 2)), BOX_MIN]
}

/** Where a page's ink is, in page units, as it is drawn; null for a page with none. */
export function textBox(page: NotePage): TextBox | null {
  if (page.strokes.length === 0) return null
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const stroke of page.strokes) {
    const radius = strokeRadius(stroke)
    for (let i = 0; i < stroke.points.length; i += 3) {
      const x = stroke.points[i] as number
      const y = stroke.points[i + 1] as number
      minX = Math.min(minX, x - radius)
      minY = Math.min(minY, y - radius)
      maxX = Math.max(maxX, x + radius)
      maxY = Math.max(maxY, y + radius)
    }
  }
  const [left, width] = side(minX, maxX, PAGE_WIDTH)
  const [top, height] = side(minY, maxY, PAGE_HEIGHT)
  return { left, top, width, height }
}

/** A page's lines that hold a word: without [?] marks, control characters as spaces, and no line left blank. */
const linesOf = (text: string): string[] =>
  text
    .replaceAll('[?]', ' ')
    .split('\n')
    .map((line) =>
      line
        .replace(/[\p{Cc}\p{Cs}]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line !== '')

/** Whether a page's text holds anything to write in a PDF. */
export const hasWords = (text: string): boolean => linesOf(text).length > 0

/** A number of points, to three decimal places, as a small page's type is under one. */
const points = (value: number): string => String(Math.round(value * 1000) / 1000)

const hexByte = (byte: number) => byte.toString(16).padStart(2, '0').toUpperCase()

/** Text in UTF-16BE, in hex: a character past U+FFFF takes a surrogate pair. */
export const utf16 = (text: string): string =>
  Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()).join('')

/** The place of each character among the note's fonts, one after another. */
type Codes = ReadonlyMap<string, number>

/** One line shown: a piece for each run of characters in the same font. */
function showLine(line: string, size: string, codes: Codes): string[] {
  const shown: string[] = []
  let font = -1
  let hex = ''
  const show = () => {
    if (hex) shown.push(`/T${font} ${size} Tf`, `<${hex}> Tj`)
    hex = ''
  }
  for (const char of line) {
    const code = codes.get(char) as number
    const needed = Math.floor(code / FONT_SIZE)
    if (needed !== font) show()
    font = needed
    hex += hexByte(code % FONT_SIZE)
  }
  show()
  return shown
}

/**
 * A page's lines, spread evenly down the box of its ink and each stretched to its width, in points. The model gives no
 * places, so a word found is near where it is written, not on it.
 */
function pageText(lines: readonly string[], box: TextBox, codes: Codes): string {
  const height = (box.height / lines.length) * POINTS
  const width = box.width * POINTS
  const top = PAGE_POINTS - box.top * POINTS
  const ops = ['q', 'BT']
  for (const [i, line] of lines.entries()) {
    const ems = [...line].length * (GLYPH_WIDTH / 1000)
    const size = Math.min(height * TYPE_SHARE, width / (ems * STRETCH_MIN))
    const baseline = top - (i + 0.5) * height - size * BASELINE_DROP
    ops.push(
      `${points((100 * width) / (ems * size))} Tz`,
      `1 0 0 1 ${points(box.left * POINTS)} ${points(baseline)} Tm`,
      ...showLine(line, points(size), codes),
    )
  }
  return [...ops, 'ET', 'Q'].join('\n')
}

export interface TextLayer {
  /** What each page writes before its drawing, or null for a page with no text. */
  pages: (string | null)[]
  /** The characters of each font, in the order of their codes. */
  fonts: string[][]
}

/**
 * The text of a note's pages as PDF operators, and the characters of the fonts it needs, named `/T0`, `/T1` and on.
 * Null when no page has a word to write. A page with no ink has nowhere to write one.
 */
export function textLayer(pages: readonly NotePage[], texts: readonly (string | null | undefined)[]): TextLayer | null {
  const placed = pages.map((page, i) => {
    const box = textBox(page)
    const lines = linesOf(texts[i] ?? '')
    return box && lines.length > 0 ? { box, lines } : null
  })
  const lines = placed.flatMap((page) => page?.lines ?? [])
  if (lines.length === 0) return null
  /** Right-to-left lines first: split between two fonts, one would be read as two lines, in the wrong order. */
  const rtl = lines.filter((line) => isRtlLine([...line]))
  const chars = [...new Set([...rtl, ...lines].join(''))]
  const codes: Codes = new Map(chars.map((char, code) => [char, code]))
  const fonts: string[][] = []
  for (let from = 0; from < chars.length; from += FONT_SIZE) fonts.push(chars.slice(from, from + FONT_SIZE))
  return {
    pages: placed.map((page) => page && pageText(page.lines.map(visualOrder), page.box, codes)),
    fonts,
  }
}

/** A font's dictionary: every code draws the empty glyph, the object `glyph`, and is told apart by the map `toUnicode`. */
export function fontObject(chars: readonly string[], glyph: number, toUnicode: number): string {
  const each = (value: string | number) => chars.map(() => value).join(' ')
  return [
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 -200 500 800] /FontMatrix [0.001 0 0 0.001 0 0]',
    `/CharProcs << /empty ${glyph} 0 R >> /Encoding << /Type /Encoding /Differences [0 ${each('/empty')}] >>`,
    `/FirstChar 0 /LastChar ${chars.length - 1} /Widths [${each(GLYPH_WIDTH)}]`,
    `/Resources << >> /ToUnicode ${toUnicode} 0 R >>`,
  ].join('\n')
}

/** A font's ToUnicode map: the character each of its codes stands for. */
export function toUnicodeMap(chars: readonly string[]): string {
  const blocks: string[] = []
  for (let from = 0; from < chars.length; from += BFCHAR_MAX) {
    const block = chars.slice(from, from + BFCHAR_MAX)
    const entries = block.map((char, i) => `<${hexByte(from + i)}> <${utf16(char)}>`)
    blocks.push(`${block.length} beginbfchar`, ...entries, 'endbfchar')
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<00> <FF>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n')
}
