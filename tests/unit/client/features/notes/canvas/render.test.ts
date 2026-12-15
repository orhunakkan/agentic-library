import { describe, expect, it } from 'vitest'
import { drawStroke, type PageContext, renderPage } from '~/client/features/notes/canvas/render'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, pageShades } from '~/shared/notes/palette'
import { GRID_SPACING } from '~/shared/notes/templates'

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
    arc: record('arc'),
    fill: () => calls.push({ name: 'fill', args: [state.fillStyle, state.globalAlpha] }),
    stroke: () => calls.push({ name: 'stroke', args: [state.strokeStyle, state.lineWidth] }),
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

/** Each straight line drawn, from a `moveTo` to the `lineTo` after it, as [x1, y1, x2, y2]. */
const linesOf = (calls: Call[]) =>
  calls.flatMap((call, i) => (call.name === 'lineTo' ? [[...(calls[i - 1] as Call).args, ...call.args]] : []))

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
    expect(calls).toContainEqual({ name: 'stroke', args: [pageShades('dark').grid, 4] })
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

  it('moves and scales the page to the part the camera shows', () => {
    const { context, calls } = recordingContext()
    renderPage(
      context,
      { version: 1, strokes: [] },
      { pageColor: 'light', scale: 0.5, camera: { zoom: 3, x: 100, y: 200 } },
    )
    expect(calls[0]).toEqual({ name: 'setTransform', args: [1.5, 0, 0, 1.5, -150, -300] })
  })

  it('draws only the grid lines in view, across the view, one device pixel wide at the zoom', () => {
    const { context, calls } = recordingContext()
    const camera = { zoom: 4, x: 1000, y: 2000 }
    renderPage(context, { version: 1, strokes: [] }, { pageColor: 'light', scale: 0.25, camera })
    /** At 400% of a quarter scale, a canvas pixel is a page unit, so each line sits half a unit past its mark. */
    const starts = gridStarts(calls)
    const columns = starts.filter(([, y]) => y === 2000).map(([x]) => x)
    const rows = starts.filter(([x]) => x === 1000).map(([, y]) => y)
    expect(columns).toEqual(Array.from({ length: 11 }, (_, i) => 1000 + i * GRID_SPACING + 0.5))
    expect(rows).toEqual(Array.from({ length: 15 }, (_, i) => 2000 + i * GRID_SPACING + 0.5))
    expect(starts).toHaveLength(26)
    expect(context.lineWidth).toBe(1)
  })

  it('rules a lined page across and not down, in the grid colour', () => {
    const { context, calls } = recordingContext()
    renderPage(context, { version: 1, strokes: [], template: 'lined' }, { pageColor: 'light', scale: 1 })
    expect(linesOf(calls)).toEqual(
      Array.from({ length: 34 }, (_, i) => [0, 250.5 + i * 80, PAGE_WIDTH, 250.5 + i * 80]),
    )
    expect(calls.filter((call) => call.name === 'stroke')).toEqual([
      { name: 'stroke', args: [pageShades('light').grid, 1] },
    ])
  })

  it('draws only the rules and the parts of the Cornell dividers in view, the dividers two device pixels wide', () => {
    const { context, calls } = recordingContext()
    /** Page units 400 to 925 across and 250 to 992.5 down, at half a page unit a canvas pixel. */
    const camera = { zoom: 4, x: 400, y: 250 }
    renderPage(context, { version: 1, strokes: [], template: 'cornell' }, { pageColor: 'dark', scale: 0.5, camera })
    const rules = [380, 460, 540, 620, 700, 780, 860, 940].map((y) => [400, y + 0.25, 925, y + 0.25])
    const dividers = [
      [400, 300, 925, 300],
      [630, 300, 630, 992.5],
    ]
    expect(linesOf(calls)).toEqual([...rules, ...dividers])
    expect(calls.filter((call) => call.name === 'stroke')).toEqual([
      { name: 'stroke', args: [pageShades('dark').grid, 0.5] },
      { name: 'stroke', args: [pageShades('dark').grid, 1] },
    ])
  })

  it('draws only the dots in view, 3 page units in radius, with one fill in the grid colour', () => {
    const { context, calls } = recordingContext()
    /** Page units 998 to 1523 across and 2002 to 2744.5 down: a dot just past an edge still shows its near half. */
    const camera = { zoom: 4, x: 998, y: 2002 }
    renderPage(context, { version: 1, strokes: [], template: 'dotted' }, { pageColor: 'light', scale: 1, camera })
    const dots = calls.filter((call) => call.name === 'arc').map((call) => call.args)
    expect(dots).toHaveLength(11 * 15)
    expect(dots[0]).toEqual([1000, 2000, 3, 0, 2 * Math.PI])
    expect(dots.at(-1)).toEqual([1500, 2700, 3, 0, 2 * Math.PI])
    expect(calls.filter((call) => call.name === 'fill')).toEqual([
      { name: 'fill', args: [pageShades('light').grid, 1] },
    ])
  })

  it('draws a dot at least one device pixel across on a thumbnail', () => {
    const { context, calls } = recordingContext()
    renderPage(context, { version: 1, strokes: [], template: 'dotted' }, { pageColor: 'light', scale: 0.1 })
    expect(calls.find((call) => call.name === 'arc')?.args.slice(0, 3)).toEqual([50, 50, 5])
  })

  it('draws nothing under the ink of a blank page', () => {
    const { context, calls } = recordingContext()
    renderPage(context, { version: 1, strokes: [], template: 'blank' }, { pageColor: 'light', scale: 1 })
    expect(calls.map((call) => call.name)).toEqual(['setTransform', 'fillRect'])
  })

  it('skips the strokes out of view, but draws one whose ink reaches into it', () => {
    const { context, calls } = recordingContext()
    const camera = { zoom: 4, x: 1000, y: 2000 }
    const strokes: Stroke[] = [
      line('pen', 300),
      { tool: 'pen', color: 'blue', width: 'medium', points: [1200, 2100, 50, 1300, 2100, 50] },
      { tool: 'highlighter', color: 'yellow', width: 'bold', points: [100, 1990, 50, 990, 1990, 50] },
      { tool: 'pen', color: 'green', width: 'fine', points: [1600, 2100, 50, 1700, 2100, 50] },
    ]
    renderPage(context, { version: 1, strokes }, { pageColor: 'light', scale: 0.25, camera })
    const fills = calls.filter((call) => call.name === 'fill').map((call) => call.args[0])
    expect(fills).toEqual([
      inkShade({ tool: 'highlighter', color: 'yellow' }, 'light'),
      inkShade({ tool: 'pen', color: 'blue' }, 'light'),
    ])
  })

  it('draws the whole page as before at the camera that fits it', () => {
    const page: NotePage = { version: 1, strokes: [line('pen', 300), line('highlighter', 2900)] }
    const before = recordingContext()
    renderPage(before.context, page, { pageColor: 'light', scale: 0.4 })
    const fit = recordingContext()
    renderPage(fit.context, page, { pageColor: 'light', scale: 0.4, camera: { zoom: 1, x: 0, y: 0 } })
    expect(fit.calls).toEqual(before.calls)
    expect(before.calls[0]).toEqual({ name: 'setTransform', args: [0.4, 0, 0, 0.4, 0, 0] })
    expect(before.calls.filter((call) => call.name === 'fill')).toHaveLength(2)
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
