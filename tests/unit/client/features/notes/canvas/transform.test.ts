import { describe, expect, it } from 'vitest'
import {
  clampMove,
  clampScale,
  moveStrokes,
  recolourStrokes,
  scaleStrokes,
  selectionBox,
} from '~/client/features/notes/canvas/transform'
import { parseNotePage, type Stroke } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'

/** A fine pen stroke (4 units round its points) from (x1, y1) to (x2, y2). */
const pen = (x1: number, y1: number, x2: number, y2: number): Stroke => ({
  tool: 'pen',
  color: 'ink',
  width: 'fine',
  points: [x1, y1, 30, x2, y2, 70],
})

/** A highlighter stroke (40 units round its points) from (x1, y1) to (x2, y2). */
const highlighter = (x1: number, y1: number, x2: number, y2: number): Stroke => ({
  tool: 'highlighter',
  color: 'yellow',
  width: 'bold',
  points: [x1, y1, 50, x2, y2, 50],
})

const parses = (strokes: Stroke[]) => parseNotePage({ version: 1, strokes }) !== null

describe('selectionBox', () => {
  it("is the points' box, widened by each stroke's own radius", () => {
    expect(selectionBox([pen(100, 200, 300, 400), highlighter(250, 350, 500, 380)])).toEqual({
      minX: 96,
      minY: 196,
      maxX: 540,
      maxY: 420,
    })
  })
})

describe('moving', () => {
  const strokes = [pen(100, 200, 300, 400)]
  const box = selectionBox(strokes)

  it('moves every point by whole page units, keeping pressure, in new stroke objects', () => {
    const [moved] = moveStrokes(strokes, 15, -20)
    expect(moved).not.toBe(strokes[0])
    expect(moved?.points).toEqual([115, 180, 30, 315, 380, 70])
    expect(strokes[0]?.points).toEqual([100, 200, 30, 300, 400, 70])
  })

  it('rounds a move to whole page units', () => {
    expect(clampMove(box, 10.4, -9.6)).toEqual([10, -10])
  })

  it('stops the box at the left and top edges of the page', () => {
    expect(clampMove(box, -500, -900)).toEqual([-96, -196])
    expect(parses(moveStrokes(strokes, ...clampMove(box, -500, -900)))).toBe(true)
  })

  it('stops the box at the right and bottom edges of the page', () => {
    const [dx, dy] = clampMove(box, 5000, 5000)
    expect([dx, dy]).toEqual([PAGE_WIDTH - 304, PAGE_HEIGHT - 404])
    expect(moveStrokes(strokes, dx, dy)[0]?.points).toEqual([1896, 2766, 30, 2096, 2966, 70])
    expect(parses(moveStrokes(strokes, dx, dy))).toBe(true)
  })

  it("doesn't push a box that already reaches off the page, but lets it move back in", () => {
    const atEdge = [pen(0, 500, 100, 600)]
    const edgeBox = selectionBox(atEdge)
    expect(clampMove(edgeBox, -30, 0)).toEqual([0, 0])
    expect(clampMove(edgeBox, 30, 0)).toEqual([30, 0])
  })
})

describe('scaling', () => {
  it('scales the points about an origin and rounds them, keeping widths and pressures', () => {
    const [scaled] = scaleStrokes([pen(100, 100, 201, 301)], [100, 100], 1.5)
    expect(scaled).toEqual({ tool: 'pen', color: 'ink', width: 'fine', points: [100, 100, 30, 252, 402, 70] })
  })

  it('keeps the factor between 0.2 and 5', () => {
    const box = selectionBox([pen(1000, 1000, 1010, 1010)])
    expect(clampScale(box, [box.minX, box.minY], 0.05)).toBe(0.2)
    expect(clampScale(box, [box.minX, box.minY], 9)).toBe(5)
    expect(clampScale(box, [box.minX, box.minY], 1.5)).toBe(1.5)
  })

  it('stops a box growing past the edge of the page', () => {
    const strokes = [pen(1000, 2000, 1500, 2500)]
    const box = selectionBox(strokes)
    const origin: [number, number] = [box.minX, box.minY]
    const factor = clampScale(box, origin, 3)
    expect(factor).toBeCloseTo((PAGE_HEIGHT - box.minY) / (box.maxY - box.minY), 10)
    expect(parses(scaleStrokes(strokes, origin, factor))).toBe(true)
  })

  it('stops a box grown about its centre at whichever edge it meets first', () => {
    const strokes = [pen(50, 1000, 250, 1200)]
    const box = selectionBox(strokes)
    const centre: [number, number] = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2]
    const factor = clampScale(box, centre, 2)
    expect(factor).toBeCloseTo(centre[0] / (centre[0] - box.minX), 10)
    expect(parses(scaleStrokes(strokes, centre, factor))).toBe(true)
  })

  it('keeps points on the page even when a box already reaching off it is scaled', () => {
    const strokes = [pen(0, 0, 100, 100)]
    const scaled = scaleStrokes(strokes, [-4, -4], 1.1)
    expect(parses(scaled)).toBe(true)
    expect(scaled[0]?.points.slice(0, 2)).toEqual([0, 0])
  })
})

describe('recolourStrokes', () => {
  const strokes = [pen(1, 1, 2, 2), highlighter(3, 3, 4, 4)]

  it('recolours pen strokes with a pen colour and keeps the highlighter as it is', () => {
    const recoloured = recolourStrokes(strokes, { tool: 'pen', color: 'red' })
    expect(recoloured[0]).toMatchObject({ tool: 'pen', color: 'red', points: strokes[0]?.points })
    expect(recoloured[1]).toBe(strokes[1])
    expect(parses(recoloured)).toBe(true)
  })

  it('recolours highlighter strokes with a highlighter colour and keeps the pen as it is', () => {
    const recoloured = recolourStrokes(strokes, { tool: 'highlighter', color: 'green' })
    expect(recoloured[0]).toBe(strokes[0])
    expect(recoloured[1]).toMatchObject({ tool: 'highlighter', color: 'green' })
    expect(parses(recoloured)).toBe(true)
  })

  it('keeps a stroke already in the colour as the same object', () => {
    expect(recolourStrokes(strokes, { tool: 'pen', color: 'ink' })[0]).toBe(strokes[0])
  })
})
