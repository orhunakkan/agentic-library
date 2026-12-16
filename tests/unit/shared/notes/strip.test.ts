import { describe, expect, it } from 'vitest'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { PAGE_HEIGHT } from '~/shared/notes/page'
import { openStripHeight, STRIP_MIN, stripHeight } from '~/shared/notes/strip'

/** A pen stroke down the page to `y`, whose medium width reaches 7 units past its points. */
const penTo = (y: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'medium', points: [10, 5, 50, 20, y, 50] })
const page = (...strokes: Stroke[]): NotePage => ({ version: 1, strokes })

describe('the height a note shows at in the text', () => {
  it('is the least for a page with no ink, or ink only near the top', () => {
    expect(stripHeight(page())).toBe(STRIP_MIN)
    expect(stripHeight(page(penTo(200)))).toBe(STRIP_MIN)
  })

  it('is a little below the lowest ink, whichever stroke has it, counting the stroke’s own width', () => {
    expect(stripHeight(page(penTo(1000), penTo(400)))).toBe(1067)
    const highlighter: Stroke = { tool: 'highlighter', color: 'yellow', width: 'bold', points: [10, 1000, 0] }
    expect(stripHeight(page(highlighter))).toBe(1100)
  })

  it('never passes the end of the page', () => {
    expect(stripHeight(page(penTo(PAGE_HEIGHT)))).toBe(PAGE_HEIGHT)
  })

  it('leaves room to go on writing while it is open', () => {
    expect(openStripHeight(page())).toBe(700)
    expect(openStripHeight(page(penTo(1000)))).toBe(1367)
    expect(openStripHeight(page(penTo(2800)))).toBe(PAGE_HEIGHT)
  })
})
