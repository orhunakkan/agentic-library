import { describe, expect, it } from 'vitest'
import { chooseColor, chooseTool, chooseWidth, INITIAL_TOOLS, inkOf } from '~/client/features/notes/tools'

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
})
