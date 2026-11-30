import { isOneOf } from '~/shared/lib/json-shape'
import type { StrokeWidth } from '~/shared/notes/format'
import { HIGHLIGHTER_COLORS, type HighlighterColor, PEN_COLORS, type PenColor } from '~/shared/notes/palette'
import type { StrokeInk } from './PageCanvas'

export type ToolName = 'pen' | 'highlighter' | 'eraser'

/** The tool in hand, and the choices each tool keeps for when the reader comes back to it. */
export interface ToolState {
  tool: ToolName
  pen: { color: PenColor; width: StrokeWidth }
  highlighter: { color: HighlighterColor }
}

export const INITIAL_TOOLS: ToolState = {
  tool: 'pen',
  pen: { color: 'ink', width: 'medium' },
  highlighter: { color: 'yellow' },
}

/** The highlighter's strokes are stored with this width; it has one width of its own. */
const HIGHLIGHTER_WIDTH: StrokeWidth = 'bold'

/** The ink the next stroke is drawn in, or null while the eraser is in hand. */
export function inkOf(tools: ToolState): StrokeInk | null {
  if (tools.tool === 'eraser') return null
  return tools.tool === 'pen'
    ? { tool: 'pen', color: tools.pen.color, width: tools.pen.width }
    : { tool: 'highlighter', color: tools.highlighter.color, width: HIGHLIGHTER_WIDTH }
}

export const chooseTool = (tools: ToolState, tool: ToolName): ToolState => ({ ...tools, tool })

/** Chooses a colour for the tool in hand; one that isn't in its palette changes nothing. */
export function chooseColor(tools: ToolState, color: string): ToolState {
  if (tools.tool === 'eraser') return tools
  if (tools.tool === 'pen') return isOneOf(color, PEN_COLORS) ? { ...tools, pen: { ...tools.pen, color } } : tools
  return isOneOf(color, HIGHLIGHTER_COLORS) ? { ...tools, highlighter: { color } } : tools
}

/** Chooses the pen's width; the highlighter has one width, so it changes nothing there. */
export const chooseWidth = (tools: ToolState, width: StrokeWidth): ToolState =>
  tools.tool === 'pen' ? { ...tools, pen: { ...tools.pen, width } } : tools
