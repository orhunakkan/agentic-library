import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { outlineCurves, strokeOutline } from '~/shared/notes/outline'
import { HIGHLIGHTER_OPACITY, inkShade, pageShades } from '~/shared/notes/palette'
import { notePdf } from '~/shared/notes/pdf'
import { ruling } from '~/shared/notes/templates'

const A4 = [0, 0, 595.276, 841.89]

const pen: Stroke = { tool: 'pen', color: 'blue', width: 'medium', points: [100, 200, 40, 300, 260, 60, 520, 240, 80] }
const marker: Stroke = { tool: 'highlighter', color: 'yellow', width: 'fine', points: [100, 400, 50, 600, 400, 50] }
const page = (strokes: Stroke[]): NotePage => ({ version: 1, strokes })

/** Opens the bytes with pdf.js, as a PDF reader would, and closes it after `use`. */
async function open<T>(
  bytes: Uint8Array,
  use: (doc: Awaited<ReturnType<typeof getDocument>['promise']>) => Promise<T>,
) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  try {
    return await use(await task.promise)
  } finally {
    await task.destroy()
  }
}

const text = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes)

/** How each path on a page is painted, in order: pdf.js 6 puts the fill or stroke first in its `constructPath`. */
function paints({ fnArray, argsArray }: { fnArray: number[]; argsArray: unknown[] }): number[] {
  return fnArray.flatMap((fn, index) => (fn === OPS.constructPath ? [(argsArray[index] as [number])[0]] : []))
}

/** The fill colours a page sets, in order, as pdf.js gives them: `#rrggbb`. */
function fillColors({ fnArray, argsArray }: { fnArray: number[]; argsArray: unknown[] }): string[] {
  return fnArray.flatMap((fn, index) => (fn === OPS.setFillRGBColor ? [(argsArray[index] as [string])[0]] : []))
}

/** What a PDF of `notePage` alone draws, as PDF operators, uncompressed. */
async function drawing(notePage: NotePage): Promise<string> {
  const bytes = await notePdf([notePage], { pageColor: 'light', title: 'Page' })
  const stream = /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(text(bytes))
  const start = (stream?.index ?? 0) + (stream?.[0].length ?? 0)
  const inflated = new Blob([bytes.slice(start, start + Number(stream?.[1]))])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
  return new Response(inflated).text()
}

const PAPER = '0.283465 0 0 -0.283465 0 841.89 cm\n1 1 1 rg\n0 0 2100 2970 re f'
const GRID_STROKE = '0.867 0.89 0.918 RG'

describe('notePdf', () => {
  it('starts as a PDF 1.7 file and ends with the end-of-file marker', async () => {
    const pdf = text(await notePdf([page([pen])], { pageColor: 'light', title: 'Lecture 4' }))
    expect(pdf.startsWith('%PDF-1.7\n')).toBe(true)
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true)
  })

  it('has one A4 page for each note page, in order', async () => {
    const bytes = await notePdf([page([pen]), page([]), page([marker])], { pageColor: 'light', title: 'Three' })
    await open(bytes, async (doc) => {
      expect(doc.numPages).toBe(3)
      for (let number = 1; number <= 3; number++) {
        const pdfPage = await doc.getPage(number)
        expect(pdfPage.view.map((value) => Math.round(value * 1000) / 1000)).toEqual(A4)
      }
      const fills = async (number: number) =>
        paints(await (await doc.getPage(number)).getOperatorList()).filter((paint) => paint === OPS.fill).length
      /** The paper on every page, then one fill a stroke: a pen on the first, none on the second, a highlighter on the third. */
      expect([await fills(1), await fills(2), await fills(3)]).toEqual([2, 1, 2])
    })
  })

  it('draws the paper, the grid and the ink in their shades for the page colour, highlighter first', async () => {
    for (const pageColor of ['light', 'dark'] as const) {
      const bytes = await notePdf([page([pen, marker])], { pageColor, title: 'Shades' })
      await open(bytes, async (doc) => {
        const operators = await (await doc.getPage(1)).getOperatorList()
        expect(fillColors(operators)).toEqual([
          pageShades(pageColor).paper,
          inkShade(marker, pageColor),
          inkShade(pen, pageColor),
        ])
        const strokeColor = operators.fnArray.indexOf(OPS.setStrokeRGBColor)
        expect(operators.argsArray[strokeColor]).toEqual([pageShades(pageColor).grid])
        expect(paints(operators)).toEqual([OPS.fill, OPS.stroke, OPS.fill, OPS.fill])
      })
    }
  })

  it('draws each smoothed curve of a stroke as the cubic curve that matches it', async () => {
    const bytes = await notePdf([page([pen])], { pageColor: 'light', title: 'Curves' })
    await open(bytes, async (doc) => {
      const { fnArray, argsArray } = await (await doc.getPage(1)).getOperatorList()
      const paths = fnArray.flatMap((fn, index) =>
        fn === OPS.constructPath ? [Array.from((argsArray[index] as [number, ArrayLike<number>[]])[1][0] ?? [])] : [],
      )
      /**
       * pdf.js's path data: 0 then x, y to move; 2 then six numbers for each cubic curve. The second curve is checked,
       * as the first one's control point is the start point itself, which hides a wrong control point.
       */
      const path = paths.at(-1) ?? []
      const { curves } = outlineCurves(strokeOutline(pen))
      const [, , fromX = 0, fromY = 0] = curves[0] ?? []
      const [qx = 0, qy = 0, x = 0, y = 0] = curves[1] ?? []
      expect([path[0], path[3], path[10]]).toEqual([0, 2, 2])
      const expected = [
        fromX + (2 / 3) * (qx - fromX),
        fromY + (2 / 3) * (qy - fromY),
        x + (2 / 3) * (qx - x),
        y + (2 / 3) * (qy - y),
        x,
        y,
      ]
      const drawn = path.slice(11, 17)
      for (const [index, value] of expected.entries()) expect(drawn[index]).toBeCloseTo(value, 0)
    })
  })

  it('is titled with the note’s name, whatever its script, and made by Folio', async () => {
    const bytes = await notePdf([page([])], { pageColor: 'light', title: 'Ödev 3, 笔记' })
    await open(bytes, async (doc) => {
      const { info } = (await doc.getMetadata()) as { info: Record<string, unknown> }
      expect(info.Title).toBe('Ödev 3, 笔记')
      expect(info.Producer).toBe('Folio')
      expect(info.CreationDate).toMatch(/^D:\d{14}Z$/)
    })
  })

  it('draws a highlighter at the page colour’s opacity and the pen opaque', async () => {
    for (const pageColor of ['light', 'dark'] as const) {
      const bytes = await notePdf([page([pen, marker])], { pageColor, title: 'Both' })
      await open(bytes, async (doc) => {
        const { fnArray, argsArray } = await (await doc.getPage(1)).getOperatorList()
        const opacities = fnArray
          .map((fn, index) => (fn === OPS.setGState ? (argsArray[index] as [[string, unknown][]])[0] : null))
          .filter((state) => state !== null)
          .map((state) => Object.fromEntries(state).ca)
        expect(opacities).toEqual([HIGHLIGHTER_OPACITY[pageColor], 1])
      })
    }
  })

  it('draws a page without a highlighter at full opacity only', async () => {
    await open(await notePdf([page([pen])], { pageColor: 'light', title: 'Pen' }), async (doc) => {
      const { fnArray, argsArray } = await (await doc.getPage(1)).getOperatorList()
      const states = fnArray.flatMap((fn, index) => (fn === OPS.setGState ? [argsArray[index]] : []))
      expect(states).toEqual([[[['ca', 1]]]])
    })
  })

  it('opens a note of one empty page', async () => {
    await open(await notePdf([page([])], { pageColor: 'dark', title: '' }), async (doc) => {
      expect(doc.numPages).toBe(1)
      expect(paints(await (await doc.getPage(1)).getOperatorList())).toEqual([OPS.fill, OPS.stroke])
    })
  })

  it('draws a grid page exactly as it did before templates', async () => {
    const lines = ruling('grid').lines.map(({ x1, y1, x2, y2 }) => `${x1} ${y1} m ${x2} ${y2} l`)
    expect(await drawing(page([]))).toBe([PAPER, GRID_STROKE, '1 w', ...lines, 'S'].join('\n'))
  })

  it('draws a lined page with rules across it', async () => {
    const rules = ruling('lined').lines.map(({ y1 }) => `0 ${y1} m 2100 ${y1} l`)
    expect(await drawing({ version: 1, strokes: [], template: 'lined' })).toBe(
      [PAPER, GRID_STROKE, '1 w', ...rules, 'S'].join('\n'),
    )
  })

  it('draws a dotted page as lines of no length with round caps, 6 units wide', async () => {
    const dots = ruling('dotted').dots.map(({ x, y }) => `${x} ${y} m ${x} ${y} l`)
    expect(await drawing({ version: 1, strokes: [], template: 'dotted' })).toBe(
      [PAPER, GRID_STROKE, '1 J', '6 w', ...dots, 'S'].join('\n'),
    )
  })

  it('draws a Cornell page’s dividers twice as wide as its rules', async () => {
    const operators = await drawing({ version: 1, strokes: [], template: 'cornell' })
    expect(operators.split('\nS').length - 1).toBe(2)
    expect(operators).toMatch(/\n2 w\n0 300 m 2100 300 l\n0 2400 m 2100 2400 l\n630 300 m 630 2400 l\nS$/)
  })

  it('draws a blank page as its paper alone', async () => {
    expect(await drawing({ version: 1, strokes: [], template: 'blank' })).toBe(PAPER)
  })

  it('holds a note of 50 pages', async () => {
    const pages = Array.from({ length: 50 }, () => page([pen, marker]))
    const bytes = await notePdf(pages, { pageColor: 'light', title: 'Long' })
    await open(bytes, async (doc) => {
      expect(doc.numPages).toBe(50)
      expect((await doc.getPage(50)).view.map((value) => Math.round(value * 1000) / 1000)).toEqual(A4)
    })
  })

  it('points each cross-reference entry at its object, and startxref at the table', async () => {
    const pdf = text(await notePdf([page([pen]), page([marker])], { pageColor: 'light', title: 'Table' }))
    const start = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)?.[1])
    expect(pdf.slice(start, start + 5)).toBe('xref\n')
    const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(pdf.slice(start)) ?? []
    expect(first).toBe('0')
    const entries = pdf
      .slice(start)
      .split('\n')
      .slice(2, 2 + Number(count))
    expect(entries[0]).toBe('0000000000 65535 f\r')
    for (const [number, entry] of entries.entries()) {
      expect(entry).toHaveLength(19)
      if (number === 0) continue
      expect(entry).toMatch(/^\d{10} 00000 n\r$/)
      const offset = Number(entry.slice(0, 10))
      expect(pdf.slice(offset, offset + `${number} 0 obj`.length)).toBe(`${number} 0 obj`)
    }
    expect(pdf).toMatch(new RegExp(`trailer\\n<< /Size ${count} /Root 1 0 R /Info \\d+ 0 R >>`))
  })

  it('gives each stream its length in bytes, so the stream ends where its /Length says', async () => {
    const pdf = text(await notePdf([page([pen]), page([marker]), page([])], { pageColor: 'light', title: 'Lengths' }))
    const streams = [...pdf.matchAll(/\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g)]
    expect(streams).toHaveLength(3)
    for (const stream of streams) {
      const end = (stream.index ?? 0) + stream[0].length + Number(stream[1])
      expect(pdf.slice(end, end + '\nendstream'.length)).toBe('\nendstream')
    }
  })

  describe('with the pages’ texts', () => {
    /** One script a page, left to right first, as a reader wrote them. */
    const SCRIPTS = [
      'Supply and demand\n- price rises, 1936',
      'Спрос и предложение\nцена растёт',
      '供給と需要\n価格が上がる',
      '供求关系\n价格上涨',
      'मांग और आपूर्ति\nकीमत बढ़ती है',
      'Prices go up 📈 and 😀 down',
      'العرض والطلب\nيرتفع السعر',
      'היצע וביקוש\nבשנת 1936 כתב Keynes ספר',
      'The Hebrew word for peace is שלום, they say',
    ]
    /** From which page the lines hold right-to-left words, whose neighbours readers order each in their own way. */
    const FIRST_RTL = 6
    const POINTS = 0.283465
    const inked = page([{ ...pen, points: [300, 400, 50, 1500, 2000, 50] }])
    const exportWith = (pages: NotePage[], texts?: (string | null)[]) =>
      notePdf(pages, { pageColor: 'light', title: 'Words', texts })

    /** Each page's text as pdf.js finds it: every piece with where it is, in points from the bottom left. */
    async function found(bytes: Uint8Array) {
      return open(bytes, async (doc) => {
        const pages = []
        for (let number = 1; number <= doc.numPages; number++) {
          const { items } = await (await doc.getPage(number)).getTextContent()
          pages.push(
            items.flatMap((item) =>
              'str' in item
                ? [{ text: item.str, end: item.hasEOL, x: item.transform[4], y: item.transform[5], width: item.width }]
                : [],
            ),
          )
        }
        return pages
      })
    }

    const wordsOf = (words: string) => words.split(/\s+/).filter(Boolean)

    it('gives back each script’s words on its own page, inside the box of its ink', async () => {
      const pages = await found(
        await exportWith(
          SCRIPTS.map(() => inked),
          SCRIPTS,
        ),
      )
      for (const [index, script] of SCRIPTS.entries()) {
        const items = pages[index] ?? []
        const read = items.map((item) => item.text + (item.end ? '\n' : '')).join('')
        if (index < FIRST_RTL) expect(read.normalize('NFC').trim()).toBe(script.normalize('NFC'))
        else for (const word of wordsOf(script)) expect(wordsOf(read)).toContain(word)
        for (const { text: piece, x, y, width } of items) {
          if (!piece.trim()) continue
          expect(x).toBeGreaterThanOrEqual((300 - 12) * POINTS)
          expect(x + width).toBeLessThanOrEqual((1500 + 12) * POINTS)
          expect(y).toBeGreaterThanOrEqual(841.89 - (2000 + 12) * POINTS)
          expect(y).toBeLessThanOrEqual(841.89 - (400 - 12) * POINTS)
        }
      }
    })

    it('gives back more characters than one font holds, and leaves a page without a text with none', async () => {
      const many = Array.from({ length: 30 }, (_, line) =>
        Array.from({ length: 20 }, (_, i) => String.fromCodePoint(0x4e00 + line * 20 + i)).join(''),
      ).join('\n')
      const [first, second, third] = await found(await exportWith([inked, inked, inked], [null, many, 'After']))
      expect(first).toEqual([])
      expect(second?.map((item) => item.text).join('')).toBe(many.replaceAll('\n', ''))
      expect(third?.map((item) => item.text).join('')).toBe('After')
    })

    it('paints exactly what it paints without them', async () => {
      const pages = [page([pen, marker]), page([pen])]
      const painted = async (texts?: (string | null)[]) =>
        open(await exportWith(pages, texts), async (doc) => {
          const all = []
          for (const number of [1, 2]) {
            const { fnArray, argsArray } = await (await doc.getPage(number)).getOperatorList()
            all.push(
              fnArray.flatMap((fn, index) =>
                fn === OPS.constructPath || fn === OPS.setFillRGBColor || fn === OPS.setStrokeRGBColor
                  ? [JSON.stringify(argsArray[index])]
                  : [],
              ),
            )
          }
          return all
        })
      expect(await painted(['Supply', 'and demand'])).toEqual(await painted())
    })

    it('has no font, and the same objects as before, with no text to write', async () => {
      const objects = (bytes: Uint8Array) => text(bytes).match(/\d+ 0 obj/g)
      const plain = await exportWith([inked, inked])
      for (const texts of [
        [null, null],
        ['', '[?]'],
      ]) {
        const bytes = await exportWith([inked, inked], texts)
        expect(text(bytes)).not.toContain('/Font')
        expect(objects(bytes)).toEqual(objects(plain))
      }
      expect(text(plain)).not.toContain('/Font')
    })
  })

  it('refuses a note of no pages, which no PDF reader would open', async () => {
    await expect(notePdf([], { pageColor: 'light', title: 'None' })).rejects.toThrow(RangeError)
  })

  it('compresses each page’s drawing', async () => {
    const pdf = text(await notePdf([page([pen])], { pageColor: 'light', title: 'Small' }))
    expect(pdf).toContain('/Filter /FlateDecode')
    expect(pdf).not.toContain('0.283465 0 0 -0.283465 0 841.89 cm')
  })
})
