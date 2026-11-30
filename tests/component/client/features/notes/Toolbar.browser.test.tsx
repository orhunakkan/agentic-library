import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Toolbar } from '~/client/features/notes/Toolbar'
import { INITIAL_TOOLS, inkOf, type ToolState } from '~/client/features/notes/tools'
import { mount } from '../../../../support/client/mount'

const NO_HISTORY = { canUndo: false, canRedo: false, onUndo: () => {}, onRedo: () => {} }

/** The toolbar with its own state, and the ink it last chose written out so a test can read it. */
function Harness() {
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  return (
    <>
      <Toolbar tools={tools} pageColor="light" onTools={setTools} history={NO_HISTORY} />
      <output data-testid="ink">{JSON.stringify(inkOf(tools))}</output>
    </>
  )
}

const tools = page.getByRole('group', { name: 'Drawing tools' })
const button = (name: string) => tools.getByRole('button', { name, exact: true })
const ink = () => JSON.parse(page.getByTestId('ink').element().textContent ?? 'null')

describe('Toolbar', () => {
  it('marks the tool, colour and width in use for assistive technology', async () => {
    mount(<Harness />)
    await expect.element(button('Pen')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(button('Highlighter')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(button('Ink')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(button('Red')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(button('Medium')).toHaveAttribute('aria-pressed', 'true')
    await button('Blue').click()
    await button('Bold').click()
    await expect.element(button('Blue')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(button('Ink')).toHaveAttribute('aria-pressed', 'false')
    await expect.element(button('Bold')).toHaveAttribute('aria-pressed', 'true')
    expect(ink()).toEqual({ tool: 'pen', color: 'blue', width: 'bold' })
  })

  it("shows the highlighter's own colours and no widths when it is in hand", async () => {
    mount(<Harness />)
    await button('Highlighter').click()
    await expect.element(button('Highlighter')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(button('Yellow')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(button('Pink')).toBeVisible()
    expect(button('Red').query()).toBeNull()
    expect(button('Bold').query()).toBeNull()
    await button('Pink').click()
    expect(ink()).toEqual({ tool: 'highlighter', color: 'pink', width: 'bold' })
  })

  it('can be reached and used with the keyboard alone', async () => {
    mount(<Harness />)
    await expect.element(button('Pen')).toBeVisible()
    button('Pen').element().focus()
    await userEvent.keyboard('{Tab}')
    await expect.element(button('Highlighter')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(ink()).toMatchObject({ tool: 'highlighter' })
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    await expect.element(button('Pen')).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(ink()).toMatchObject({ tool: 'pen' })
    /** Past the highlighter, the eraser and the ink swatch. */
    await userEvent.keyboard('{Tab}{Tab}{Tab}{Tab}')
    await expect.element(button('Red')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(ink()).toMatchObject({ color: 'red' })
  })
})
