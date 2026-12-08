import { describe, expect, it } from 'vitest'
import {
  chooseColor,
  chooseTool,
  chooseWidth,
  INITIAL_TOOLS,
  modeOf,
  type ToolState,
} from '~/client/features/notes/tools'

/** The ink the next stroke is drawn in, or null when the tool in hand doesn't draw. */
const inkOf = (tools: ToolState) => {
  const mode = modeOf(tools)
  return mode.kind === 'ink' ? mode.ink : null
}

describe('the editor tools', () => {
  it('start on the medium ink pen', () => {
    expect(inkOf(INITIAL_TOOLS)).toEqual({ tool: 'pen', color: 'ink', width: 'medium' })
  })

  it('give the next stroke the chosen pen colour and width', () => {
    const tools = chooseWidth(chooseColor(INITIAL_TOOLS, 'red'), 'bold')
    expect(inkOf(tools)).toEqual({ tool: 'pen', color: 'red', width: 'bold' })
  })

  it("give the highlighter its own colour and its one width, and keep the pen's choice for when it comes back", () => {
    const pen = chooseWidth(chooseColor(INITIAL_TOOLS, 'blue'), 'fine')
    const highlighter = chooseColor(chooseTool(pen, 'highlighter'), 'pink')
    expect(inkOf(highlighter)).toEqual({ tool: 'highlighter', color: 'pink', width: 'bold' })
    expect(inkOf(chooseTool(highlighter, 'pen'))).toEqual({ tool: 'pen', color: 'blue', width: 'fine' })
    expect(inkOf(chooseTool(chooseTool(highlighter, 'pen'), 'highlighter'))).toEqual({
      tool: 'highlighter',
      color: 'pink',
      width: 'bold',
    })
  })

  it("ignore a colour from the other tool's palette, and a width for the highlighter", () => {
    const highlighter = chooseTool(INITIAL_TOOLS, 'highlighter')
    expect(chooseColor(highlighter, 'red')).toEqual(highlighter)
    expect(chooseColor(INITIAL_TOOLS, 'yellow')).toEqual(INITIAL_TOOLS)
    expect(chooseWidth(highlighter, 'fine')).toEqual(highlighter)
  })

  it('choose green for whichever tool is in hand, as both palettes have it', () => {
    expect(inkOf(chooseColor(INITIAL_TOOLS, 'green'))).toMatchObject({ tool: 'pen', color: 'green' })
    expect(inkOf(chooseColor(chooseTool(INITIAL_TOOLS, 'highlighter'), 'green'))).toMatchObject({
      tool: 'highlighter',
      color: 'green',
    })
  })

  it('give no ink while the eraser is in hand, and the pen back as it was after', () => {
    const pen = chooseColor(INITIAL_TOOLS, 'red')
    const eraser = chooseTool(pen, 'eraser')
    expect(inkOf(eraser)).toBeNull()
    expect(chooseColor(eraser, 'blue')).toEqual(eraser)
    expect(chooseWidth(eraser, 'bold')).toEqual(eraser)
    expect(inkOf(chooseTool(eraser, 'pen'))).toEqual({ tool: 'pen', color: 'red', width: 'medium' })
  })

  it('answers what the pointer does with each tool: ink, erase or select', () => {
    expect(modeOf(INITIAL_TOOLS)).toEqual({ kind: 'ink', ink: { tool: 'pen', color: 'ink', width: 'medium' } })
    expect(modeOf(chooseTool(INITIAL_TOOLS, 'highlighter'))).toEqual({
      kind: 'ink',
      ink: { tool: 'highlighter', color: 'yellow', width: 'bold' },
    })
    expect(modeOf(chooseTool(INITIAL_TOOLS, 'eraser'))).toEqual({ kind: 'erase' })
    expect(modeOf(chooseTool(INITIAL_TOOLS, 'select'))).toEqual({ kind: 'select' })
  })

  it('takes no colour or width while the Select tool is in hand, and gives the pen back as it was', () => {
    const select = chooseTool(chooseColor(INITIAL_TOOLS, 'blue'), 'select')
    expect(chooseColor(select, 'green')).toEqual(select)
    expect(chooseColor(select, 'yellow')).toEqual(select)
    expect(chooseWidth(select, 'bold')).toEqual(select)
    expect(inkOf(chooseTool(select, 'pen'))).toEqual({ tool: 'pen', color: 'blue', width: 'medium' })
  })
})
