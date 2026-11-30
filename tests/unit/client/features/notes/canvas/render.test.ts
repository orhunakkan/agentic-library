import { describe, expect, it } from 'vitest'
import { drawStroke, type PageContext, renderPage } from '~/client/features/notes/canvas/render'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { GRID_SPACING, PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, pageShades } from '~/shared/notes/palette'

type Call = { name: string; args: unknown[] }

/** A 2D context that only writes down what is drawn, in order: each fill with the style and opacity it used. */
function recordingContext() {
  const calls: Call[] = []
  const state = { fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1 }
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ name, args })
    }
  const context: PageContext = {
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(value) {
      state.fillStyle = String(value)
    },
    get strokeStyle() {
      return state.strokeStyle
    },
    set strokeStyle(value) {
      state.strokeStyle = String(value)
    },
    get globalAlpha() {
      return state.globalAlpha
    },
    set globalAlpha(value) {
      state.globalAlpha = value
    },
    get lineWidth() {
      return state.lineWidth
    },
    set lineWidth(value) {
      state.lineWidth = value
    },
    setTransform: record('setTransform') as PageContext['setTransform'],
    fillRect: (...args: unknown[]) => calls.push({ name: 'fillRect', args: [...args, state.fillStyle] }),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    closePath: record('closePath'),
    fill: () => calls.push({ name: 'fill', args: [state.fillStyle, state.globalAlpha] }),
    stroke: () => calls.push({ name: 'stroke', args: [state.strokeStyle] }),
  }
  return { context, calls }
}

const line = (tool: Stroke['tool'], y: number): Stroke =>
  tool === 'pen'
    ? { tool, color: 'red', width: 'medium', points: [100, y, 50, 400, y, 50] }
    : { tool, color: 'yellow', width: 'bold', points: [100, y, 50, 400, y, 50] }

/** The grid lines drawn: each `moveTo` that starts a line, as [x, y]. */
const gridStarts = (calls: Call[]) =>
  calls.filter((call) => call.name === 'moveTo').map((call) => call.args as [number, number])

describe('renderPage', () => {
  it('scales to the canvas and fills the paper in the page colour', () => {
    const { context, calls } = recordingContext()
    renderPage(context, { version: 1, strokes: [] }, { pageColor: 'light', scale: 0.5 })
    expect(calls[0]).toEqual({ name: 'setTransform', args: [0.5, 0, 0, 0.5, 0, 0] })
    expect(calls[1]).toEqual({ name: 'fillRect', args: [0, 0, PAGE_WIDTH, PAGE_HEIGHT, pageShades('light').paper] })
  })

  it('draws a grid line every 50 page units across and down, in the grid colour, one device pixel wide', () => {
    const { context, calls } = recordingContext()
    renderPage(context, { version: 1, strokes: [] }, { pageColor: 'dark', scale: 0.25 })
    const starts = gridStarts(calls)
    const columns = starts.filter(([, y]) => y === 0).map(([x]) => x)
    const rows = starts.filter(([x]) => x === 0).map(([, y]) => y)
    /** Each line sits half a canvas pixel (2 page units at this scale) past its grid mark, to stay crisp. */
    expect(columns).toEqual(Array.from({ length: 41 }, (_, i) => (i + 1) * GRID_SPACING + 2))
    expect(rows).toEqual(Array.from({ length: 59 }, (_, i) => (i + 1) * GRID_SPACING + 2))
    expect(calls).toContainEqual({ name: 'stroke', args: [pageShades('dark').grid] })
    expect(context.lineWidth).toBe(4)
  })

  it('draws the highlighter under the pen, translucent, even when it was drawn after', () => {
    const { context, calls } = recordingContext()
    const page: NotePage = { version: 1, strokes: [line('pen', 300), line('highlighter', 300)] }
    renderPage(context, page, { pageColor: 'light', scale: 1 })
    const fills = calls.filter((call) => call.name === 'fill').map((call) => call.args)
    expect(fills).toEqual([
      [inkShade({ tool: 'highlighter', color: 'yellow' }, 'light'), HIGHLIGHTER_OPACITY.light],
      [inkShade({ tool: 'pen', color: 'red' }, 'light'), 1],
    ])
  })

  it("draws each ink in the dark page's shade on a dark page", () => {
    const { context, calls } = recordingContext()
    const page: NotePage = { version: 1, strokes: [line('highlighter', 300), line('pen', 600)] }
    renderPage(context, page, { pageColor: 'dark', scale: 1 })
    const fills = calls.filter((call) => call.name === 'fill').map((call) => call.args)
    expect(fills).toEqual([
      [inkShade({ tool: 'highlighter', color: 'yellow' }, 'dark'), HIGHLIGHTER_OPACITY.dark],
      [inkShade({ tool: 'pen', color: 'red' }, 'dark'), 1],
    ])
  })

  it('draws a stroke still being drawn on its own, without keeping its outline, and puts the opacity back', () => {
    const { context, calls } = recordingContext()
    const live: Stroke = { tool: 'highlighter', color: 'pink', width: 'bold', points: [100, 100, 50] }
    drawStroke(context, live, 'light', false)
    live.points.push(300, 100, 50)
    drawStroke(context, live, 'light', false)
    const fills = calls.filter((call) => call.name === 'fill')
    expect(fills).toHaveLength(2)
    expect(fills[0]?.args).toEqual([inkShade(live, 'light'), HIGHLIGHTER_OPACITY.light])
    const curvesPerFill = calls.filter((call) => call.name === 'quadraticCurveTo').length
    expect(curvesPerFill).toBeGreaterThan(0)
    expect(context.globalAlpha).toBe(1)
  })
})
