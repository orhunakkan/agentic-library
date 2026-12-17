import { describe, expect, it } from 'vitest'
import type { NotePage } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { hasWords, textBox, textLayer, visualOrder } from '~/shared/notes/pdf-text'

const dotAt = (x: number, y: number): NotePage => ({
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [x, y, 50] }],
})

/** A line as a reader that turns right-to-left text back reads it: the whole line reversed. */
const reversed = (line: string) => [...line].reverse().join('')

describe('visualOrder', () => {
  it('leaves a left-to-right line as it is', () => {
    for (const line of [
      'Supply and demand, 1936',
      'Спрос и предложение',
      '供給と需要',
      'मांग और आपूर्ति',
      'So 😀 it is',
      '',
    ])
      expect(visualOrder(line)).toBe(line)
  })

  it('puts a Hebrew or Arabic line in the order its characters appear, from left to right', () => {
    expect(visualOrder('שלום עולם')).toBe(reversed('שלום עולם'))
    expect(visualOrder('العرض والطلب')).toBe(reversed('العرض والطلب'))
    expect(visualOrder('שָׁלוֹם.')).toBe(reversed('שָׁלוֹם.'))
  })

  it('keeps a number and an English run in their own order in a Hebrew line, spaces and punctuation inside them too', () => {
    expect(visualOrder('בשנת 1936 כתב John M. Keynes ספר')).toBe(
      `${reversed('ספר')} John M. Keynes ${reversed('כתב')} 1936 ${reversed('בשנת')}`,
    )
    expect(visualOrder('מחיר 3.50 ועוד')).toBe(`${reversed('ועוד')} 3.50 ${reversed('מחיר')}`)
    expect(visualOrder('זה café טוב')).toBe(`${reversed('טוב')} café ${reversed('זה')}`)
    expect(visualOrder('في ١٩٣٦ كتب')).toBe(`${reversed('كتب')} ١٩٣٦ ${reversed('في')}`)
  })

  it('keeps an Arabic word with a tatweel in it whole, in a line of either direction', () => {
    expect(visualOrder('The word is محـمد in this whole line')).toBe(
      `The word is ${reversed('محـمد')} in this whole line`,
    )
    expect(visualOrder('محـمد كتب')).toBe(reversed('محـمد كتب'))
  })

  it('keeps a sign on the side of its number in a right-to-left line', () => {
    expect(visualOrder('יש 50% הנחה')).toBe(`${reversed('הנחה')} 50% ${reversed('יש')}`)
    expect(visualOrder('עולה $50 עכשיו')).toBe(`${reversed('עכשיו')} $50 ${reversed('עולה')}`)
    expect(visualOrder('חום 30° היום')).toBe(`${reversed('היום')} 30° ${reversed('חום')}`)
  })

  it('reverses only the Hebrew words an English line quotes, where they stand', () => {
    expect(visualOrder('The Hebrew word for peace is שלום, they say')).toBe(
      `The Hebrew word for peace is ${reversed('שלום')}, they say`,
    )
    expect(visualOrder('A whole English sentence that quotes שלום עולם here')).toBe(
      `A whole English sentence that quotes ${reversed('שלום עולם')} here`,
    )
  })
})

describe('textBox', () => {
  it('is the box of the ink, as drawn', () => {
    const page: NotePage = {
      version: 1,
      strokes: [
        { tool: 'pen', color: 'ink', width: 'fine', points: [300, 400, 50, 900, 1000, 50] },
        { tool: 'highlighter', color: 'yellow', width: 'fine', points: [500, 300, 50] },
      ],
    }
    expect(textBox(page)).toEqual({ left: 296, top: 260, width: 608, height: 744 })
  })

  it('is at least 100 units each way around a dot, and stays on the page', () => {
    expect(textBox(dotAt(1000, 1000))).toEqual({ left: 950, top: 950, width: 100, height: 100 })
    expect(textBox(dotAt(0, 0))).toEqual({ left: 0, top: 0, width: 100, height: 100 })
    expect(textBox(dotAt(PAGE_WIDTH, PAGE_HEIGHT))).toEqual({
      left: PAGE_WIDTH - 100,
      top: PAGE_HEIGHT - 100,
      width: 100,
      height: 100,
    })
  })

  it('is none on a page with no ink', () => {
    expect(textBox({ version: 1, strokes: [] })).toBeNull()
  })
})

describe('hasWords', () => {
  it('tells a text with something to write from one that is blank or all [?]', () => {
    expect(hasWords('Supply [?]')).toBe(true)
    expect(hasWords('[?]\n [?] \n')).toBe(false)
    expect(hasWords('')).toBe(false)
  })
})

describe('textLayer', () => {
  const page = dotAt(1000, 1000)

  it('is none when no page has a word to write', () => {
    expect(textLayer([page], [null])).toBeNull()
    expect(textLayer([page, page], ['[?]\n [?] \n', undefined])).toBeNull()
    expect(textLayer([{ version: 1, strokes: [] }], ['No ink to place it by'])).toBeNull()
  })

  it('takes as many fonts as 256 characters each need, right-to-left lines first so each stays in one', () => {
    /** 300 Chinese characters, then a Hebrew line that would otherwise be split between two fonts. */
    const many = Array.from({ length: 300 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
    const layer = textLayer([page], [`${many}\nשלום עולם`])
    expect(layer?.fonts.map((font) => font.length)).toEqual([256, 50])
    expect(layer?.fonts[0]?.slice(0, 6).sort()).toEqual([...new Set('שלום עולם')].sort())
    const shown = layer?.pages[0]?.match(/\/T\d+ [\d.]+ Tf/g) ?? []
    expect(shown.map((font) => font.slice(0, 3))).toEqual(['/T0', '/T1', '/T0'])
  })

  it('skips blank lines, leaves out [?] marks, and writes a space for a tab', () => {
    const layer = textLayer([page], ['one\n\n[?]\ntwo [?] three\tfour'])
    expect(layer?.pages[0]?.match(/Tj/g)).toHaveLength(2)
    expect(layer?.fonts.flat().sort()).toEqual([...new Set('onetwo three four')].sort())
  })
})
