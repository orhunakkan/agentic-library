import type { NotePage, Stroke } from './format.ts'
import { inDrawOrder, outlineCurves, outlineOf } from './outline.ts'
import { PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from './palette.ts'
import { EMPTY_GLYPH, fontObject, textLayer, toUnicodeMap, utf16 } from './pdf-text.ts'
import { DOT_SIZE, type Ruling, ruling, templateOf } from './templates.ts'

/** A4 in PDF points (1/72 inch): 210 × 297 mm. */
const MEDIA_BOX = '0 0 595.276 841.89'

/**
 * Draws page units (0.1 mm) as they are, with y running down the page as on screen: 0.1 mm is 0.283465 points, and the
 * page is flipped about its height.
 */
const PAGE_UNITS = '0.283465 0 0 -0.283465 0 841.89 cm'

/**
 * The first objects, fixed: then two objects (the page and its drawing) for each note page, and, when the pages' text
 * goes with them, its one glyph and two objects (the font and its characters) for each font.
 */
const CATALOG = 1
const PAGES = 2
const INFO = 3
const HIGHLIGHTER_STATE = 4
const PEN_STATE = 5
const FIRST_PAGE = 6

const encoder = new TextEncoder()

/** A coordinate, to one decimal place: a tenth of a page unit is 0.01 mm. */
const roundUnit = (value: number): string => String(Math.round(value * 10) / 10)

/** A palette shade (`#rrggbb`) as the PDF's red, green and blue, each from 0 to 1. */
function rgb(hex: string): string {
  const channel = (start: number) =>
    String(Math.round((Number.parseInt(hex.slice(start, start + 2), 16) / 255) * 1000) / 1000)
  return `${channel(1)} ${channel(3)} ${channel(5)}`
}

/**
 * A stroke's outline as a filled path. PDF has no quadratic curves, so each one, from `p0` through control `q` to `p`,
 * becomes the cubic with control points `p0 + 2/3 (q − p0)` and `p + 2/3 (q − p)`, which is the same curve.
 */
function strokeOps(stroke: Stroke): string {
  /**
   * Worked out afresh rather than from strokeOutline's cache, which keeps an outline as long as its stroke: a PDF of
   * every page would otherwise hold outlines for pages never shown, over a gigabyte at the limits.
   */
  const { start, curves } = outlineCurves(outlineOf(stroke, true))
  let [x0, y0] = start
  const ops = [`${roundUnit(x0)} ${roundUnit(y0)} m`]
  for (const [qx, qy, x, y] of curves) {
    const c1x = x0 + (2 / 3) * (qx - x0)
    const c1y = y0 + (2 / 3) * (qy - y0)
    const c2x = x + (2 / 3) * (qx - x)
    const c2y = y + (2 / 3) * (qy - y)
    ops.push(
      `${roundUnit(c1x)} ${roundUnit(c1y)} ${roundUnit(c2x)} ${roundUnit(c2y)} ${roundUnit(x)} ${roundUnit(y)} c`,
    )
    x0 = x
    y0 = y
  }
  ops.push('h f')
  return ops.join('\n')
}

/** A template's ruling: its thin lines, its heavy ones, then its dots, each a line of no length with round ends. */
function rulingOps({ lines, dots }: Ruling): string[] {
  const linesOf = (heavy: boolean) =>
    lines.filter((line) => line.heavy === heavy).map(({ x1, y1, x2, y2 }) => `${x1} ${y1} m ${x2} ${y2} l`)
  const stroked = (state: string[], paths: string[]) => (paths.length > 0 ? [...state, ...paths, 'S'] : [])
  return [
    ...stroked(['1 w'], linesOf(false)),
    ...stroked(['2 w'], linesOf(true)),
    ...stroked(
      ['1 J', `${DOT_SIZE} w`],
      dots.map(({ x, y }) => `${x} ${y} m ${x} ${y} l`),
    ),
  ]
}

/** What one page draws: the paper, its ruling, then the highlighter strokes under `/GS0` and the pen under `/GS1`. */
function pageOps(page: NotePage, pageColor: PageColor): string {
  const shades = pageShades(pageColor)
  const ops = [PAGE_UNITS, `${rgb(shades.paper)} rg`, `0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT} re f`]
  const ruled = rulingOps(ruling(templateOf(page)))
  if (ruled.length > 0) ops.push(`${rgb(shades.grid)} RG`, ...ruled)
  let tool: Stroke['tool'] | null = null
  for (const stroke of inDrawOrder(page.strokes)) {
    if (stroke.tool !== tool) {
      tool = stroke.tool
      ops.push(tool === 'highlighter' ? '/GS0 gs' : '/GS1 gs')
    }
    ops.push(`${rgb(inkShade(stroke, pageColor))} rg`, strokeOps(stroke))
  }
  return ops.join('\n')
}

/** Compresses a stream with zlib, which PDF reads as `/FlateDecode`. Browsers and Node both have the stream. */
async function deflate(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const compressed = new Blob([encoder.encode(text)]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(compressed).arrayBuffer())
}

/** A compressed stream, as an object's parts. */
async function streamObject(text: string): Promise<(string | Uint8Array)[]> {
  const bytes = await deflate(text)
  return [`<< /Length ${bytes.length} /Filter /FlateDecode >>\nstream\n`, bytes, '\nendstream']
}

/** Text as a PDF string in UTF-16BE with a byte-order mark, written in hex, so any character goes in with no escaping. */
const textString = (value: string): string => `<FEFF${utf16(value)}>`

/** A moment as a PDF date, in UTC: `D:YYYYMMDDHHmmSSZ`. */
const pdfDate = (date: Date): string => `D:${date.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`

/** Serializes PDF objects into a `%PDF-1.7` container with an `xref` table and `trailer`. */
function serializePdf(objects: readonly (readonly (string | Uint8Array)[])[]): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = []
  let length = 0
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part
    chunks.push(bytes)
    length += bytes.length
  }
  /** A comment of bytes over 127 after the header, so tools treat the file as binary. */
  write('%PDF-1.7\n%âãÏÓ\n')
  const offsets: number[] = []
  for (const [index, parts] of objects.entries()) {
    offsets.push(length)
    write(`${index + 1} 0 obj\n`)
    for (const part of parts) write(part)
    write('\nendobj\n')
  }
  const table = length
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n\r\n`).join('')
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f\r\n${entries}`)
  write(
    `trailer\n<< /Size ${objects.length + 1} /Root ${CATALOG} 0 R /Info ${INFO} 0 R >>\nstartxref\n${table}\n%%EOF\n`,
  )

  const file = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    file.set(chunk, at)
    at += chunk.length
  }
  return file
}

/**
 * Every page of a note as a PDF of vector A4 pages, in order, drawn as the editor draws them: the paper and ruling
 * in the page colour, then the highlighter strokes, translucent, and the pen. It is titled with the note's name. It needs
 * no PDF library: a note page is filled paths, lines, colours and one opacity. `texts` holds the text of each page that
 * has one, which goes under its ink where no one sees it, for a reader of the PDF to search and copy. A note has at least
 * one page; a PDF of none wouldn't open, so it is refused.
 */
export async function notePdf(
  pages: readonly NotePage[],
  { pageColor, title, texts = [] }: { pageColor: PageColor; title: string; texts?: readonly (string | null)[] },
): Promise<Uint8Array<ArrayBuffer>> {
  if (pages.length === 0) throw new RangeError('A note PDF needs at least one page')
  const pageObject = (index: number) => FIRST_PAGE + index * 2
  const kids = pages.map((_, index) => `${pageObject(index)} 0 R`).join(' ')
  /** The objects in number order, from 1: their places must match CATALOG, PAGES, INFO and the two states. */
  const objects: (string | Uint8Array)[][] = [
    [`<< /Type /Catalog /Pages ${PAGES} 0 R >>`],
    [`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`],
    [`<< /Title ${textString(title)} /Producer (Folio) /CreationDate (${pdfDate(new Date())}) >>`],
    [`<< /Type /ExtGState /ca ${HIGHLIGHTER_OPACITY[pageColor]} >>`],
    ['<< /Type /ExtGState /ca 1 >>'],
  ]
  const layer = textLayer(pages, texts)
  const glyph = pageObject(pages.length)
  const fontNumber = (index: number) => glyph + 1 + index * 2
  const fonts = layer?.fonts.map((_, index) => `/T${index} ${fontNumber(index)} 0 R`).join(' ')
  /**
   * One page at a time, so only one page's drawing is held uncompressed: at the limits (50 pages of 200,000 points)
   * building every page at once held over a gigabyte.
   */
  for (const [index, page] of pages.entries()) {
    const words = layer?.pages[index]
    const font = words ? ` /Font << ${fonts} >>` : ''
    const drawn = pageOps(page, pageColor)
    objects.push([
      `<< /Type /Page /Parent ${PAGES} 0 R /MediaBox [${MEDIA_BOX}] /Resources << /ExtGState << /GS0 ${HIGHLIGHTER_STATE} 0 R /GS1 ${PEN_STATE} 0 R >>${font} >> /Contents ${pageObject(index) + 1} 0 R >>`,
    ])
    /** The words come first, in points, as the drawing's first operator turns the page over. */
    objects.push(await streamObject(words ? `${words}\n${drawn}` : drawn))
  }
  if (layer) {
    objects.push(await streamObject(EMPTY_GLYPH))
    for (const [index, chars] of layer.fonts.entries())
      objects.push([fontObject(chars, glyph, fontNumber(index) + 1)], await streamObject(toUnicodeMap(chars)))
  }

  return serializePdf(objects)
}
