import { codePointCount } from '~/shared/lib/code-point-count'

/** The most characters of a passage a quote card shows; a longer one is cut and ends with "…". */
export const QUOTE_MAX = 600

/** The most lines a quote card draws its passage on. */
export const MAX_LINES = 16

/** How wide the passage may run on the card, in pixels. */
export const TEXT_WIDTH = 860

/** The height of a line, as a multiple of the font size. */
export const LINE_HEIGHT = 1.45

/** How tall the passage may be on the card, in pixels: 16 lines at the smallest size. */
const MAX_HEIGHT = 900

/** A Latin character's width, as a share of the font size, estimated for Literata; a wide character counts twice. */
const CHAR_WIDTH = 0.5

/** The font sizes, from the largest, each with the longest passage it is first tried for. */
const SIZES = [
  { upTo: 140, fontSize: 64 },
  { upTo: 300, fontSize: 52 },
  { upTo: 450, fontSize: 44 },
  { upTo: Number.POSITIVE_INFINITY, fontSize: 38 },
] as const

const ELLIPSIS = '…'

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })

const graphemesOf = (text: string) => Array.from(graphemes.segment(text), (part) => part.segment)

/** Characters drawn about as wide as two Latin letters: Chinese, Japanese and Korean, full-width forms and emoji. */
const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿！-｠￠-￦\p{Extended_Pictographic}]/u

/** Capitals and digits, drawn wider than the lower-case letters the estimate is made for. */
const CAPITAL = /[\p{Lu}\p{Nd}]/u

/** A grapheme's estimated width, in lower-case Latin characters. */
function unitsOf(grapheme: string): number {
  if (WIDE.test(grapheme)) return 2
  if (CAPITAL.test(grapheme)) return 1.4
  return 1
}

const widthOf = (text: string) => graphemesOf(text).reduce((sum, grapheme) => sum + unitsOf(grapheme), 0)

/** How many Latin characters fit on a line at `fontSize`. */
export const lineUnits = (fontSize: number) => Math.floor(TEXT_WIDTH / (fontSize * CHAR_WIDTH))

/** The passage's own lines, with spaces collapsed, ends trimmed, and at most one blank line in a row. */
function paragraphsOf(text: string): string[] {
  const lines = text.split(/\r\n?|\n/).map((line) => line.replace(/\s+/g, ' ').trim())
  const kept: string[] = []
  for (const line of lines) {
    if (line === '' && (kept.length === 0 || kept.at(-1) === '')) continue
    kept.push(line)
  }
  while (kept.at(-1) === '') kept.pop()
  return kept
}

/** The passage cut to at most QUOTE_MAX characters, at a word break near the end, with an ellipsis when it was longer. */
function cutPassage(text: string): string {
  const parts = graphemesOf(text)
  if (parts.length <= QUOTE_MAX) return text
  return cutShort(text, parts.slice(0, QUOTE_MAX - 1).join(''))
}

/** How far back from a cut a word break is looked for: past that, the text is cut between characters instead. */
const BREAK_WINDOW = 30

/**
 * `text` cut to `kept`, its start, and ended with an ellipsis: at the last word break near the end of `kept`, unless
 * `kept` already ends a word, and between characters when there is none near it, as in Chinese or a long address.
 */
function cutShort(text: string, kept: string): string {
  const endsWord = /^\s/.test(text.slice(kept.length))
  const lastBreak = endsWord ? -1 : kept.search(/\s\S*$/)
  const window = Math.min(BREAK_WINDOW, Math.ceil(kept.length / 3))
  const nearEnd = lastBreak > 0 && kept.length - lastBreak <= window
  return `${(nearEnd ? kept.slice(0, lastBreak) : kept).trimEnd()}${ELLIPSIS}`
}

/** Appends a single word that exceeds `units` to `lines`, breaking between graphemes and returning the trailing line. */
function wrapLongWord(word: string, currentLine: string, units: number, lines: string[]): string {
  let line = currentLine ? `${currentLine} ` : ''
  let width = currentLine ? widthOf(currentLine) + 1 : 0
  for (const grapheme of graphemesOf(word)) {
    const graphemeWidth = unitsOf(grapheme)
    if (width + graphemeWidth > units && line.trim()) {
      lines.push(line.trimEnd())
      line = ''
      width = 0
    }
    line += grapheme
    width += graphemeWidth
  }
  return line
}

/** One paragraph wrapped into lines no wider than `units`, breaking a word too long for a line between graphemes. */
function wrapParagraph(paragraph: string, units: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of paragraph.split(' ')) {
    const joined = line ? `${line} ${word}` : word
    if (widthOf(joined) <= units) {
      line = joined
      continue
    }
    if (widthOf(word) <= units) {
      lines.push(line)
      line = word
      continue
    }
    line = wrapLongWord(word, line, units, lines)
  }
  if (line) lines.push(line)
  return lines
}

/** The start of `text`, its last graphemes dropped until an ellipsis fits after it within `units`. */
function roomForEllipsis(text: string, units: number): string {
  const parts = graphemesOf(text)
  while (parts.length > 0 && widthOf(parts.join('')) + 1 > units) parts.pop()
  return parts.join('')
}

/** A line with an ellipsis added, losing its last graphemes when the ellipsis wouldn't fit. */
function withEllipsis(line: string, units: number): string {
  return `${roomForEllipsis(line, units).trimEnd()}${ELLIPSIS}`
}

/**
 * How a passage is drawn on a quote card: its lines and font size. The size is chosen by the passage's length, and is
 * stepped down while its lines would be taller than the card allows. Its own line breaks are kept, each paragraph is
 * wrapped by an estimated width, and past 16 lines the last line ends with "…".
 */
export function layoutQuote(text: string): { lines: string[]; fontSize: number } {
  const paragraphs = paragraphsOf(cutPassage(paragraphsOf(text).join('\n')))
  const length = codePointCount(paragraphs.join('\n'))
  const first = SIZES.findIndex((size) => length <= size.upTo)
  let lines: string[] = []
  let fontSize: number = SIZES[first]?.fontSize ?? 38
  for (const size of SIZES.slice(first)) {
    fontSize = size.fontSize
    const units = lineUnits(fontSize)
    lines = paragraphs.flatMap((paragraph) => (paragraph ? wrapParagraph(paragraph, units) : ['']))
    if (lines.length * fontSize * LINE_HEIGHT <= MAX_HEIGHT) break
  }
  if (lines.length <= MAX_LINES) return { lines, fontSize }
  const kept = lines.slice(0, MAX_LINES)
  while (kept.at(-1) === '') kept.pop()
  kept.push(withEllipsis(kept.pop() ?? '', lineUnits(fontSize)))
  return { lines: kept, fontSize }
}

/** Text on one line of `units` Latin characters, cut at a word break with an ellipsis when it would wrap. */
export function oneLine(text: string, units: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (widthOf(clean) <= units) return clean
  return cutShort(clean, roomForEllipsis(clean, units))
}
