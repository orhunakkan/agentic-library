import { useState, useSyncExternalStore } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DEFAULT_CUSTOM } from '~/client/features/reader/custom-theme'
import type * as OwnFontModule from '~/client/features/reader/own-font'
import { NO_OWN_FONT, OWN_FONT_KEY, OWN_FONT_MAX_BYTES, type OwnFontStore } from '~/client/features/reader/own-font'
import { DEFAULT_PREFS, FONT_SIZES, type ReaderPrefs } from '~/client/features/reader/prefs'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { fontFile, testOwnFont } from '../../../../support/client/own-font'

/** The reader's own font, which each test gives a cache of its own (testOwnFont). */
const own = vi.hoisted(() => ({
  store: (): OwnFontStore => {
    throw new Error('No font store yet')
  },
}))
vi.mock('~/client/features/reader/own-font', async (importOriginal) => ({
  ...(await importOriginal<typeof OwnFontModule>()),
  ownFont: () => own.store(),
}))

function Harness({
  initial,
  update,
  showPanel,
  syncs,
  offersRecap = false,
  aids = {},
}: {
  initial: ReaderPrefs
  update: (patch: Partial<ReaderPrefs>) => void
  showPanel: boolean
  syncs: boolean
  offersRecap?: boolean
  aids?: ReadingAids
}) {
  const [open, setOpen] = useState(false)
  const [prefs, setPrefs] = useState(initial)
  const view = useSyncExternalStore(own.store().subscribe, own.store().view)
  return (
    <SettingsPopover
      tone="default"
      prefs={prefs}
      update={(patch) => {
        update(patch)
        setPrefs((current) => ({ ...current, ...patch }))
      }}
      showPanel={showPanel}
      syncs={syncs}
      offersRecap={offersRecap}
      ownFont={view}
      open={open}
      onOpenChange={setOpen}
      trigger={<button type="button">Settings</button>}
      {...aids}
    />
  )
}

/** What the Reader tells the settings about the reading aids it can start. */
type ReadingAids = Pick<
  React.ComponentProps<typeof SettingsPopover>,
  'playing' | 'twoColumns' | 'verticalBook' | 'onAutoScroll' | 'onSpeedRead'
>

/** The colours another device brings in, in place of the light theme's pair the settings opened with. */
const synced = { paper: '#000000', ink: '#ffff00' }

/** The settings, open in the custom theme, beside a button that brings in other colours as a sync would. */
function Syncing() {
  const [prefs, setPrefs] = useState<ReaderPrefs>({ ...DEFAULT_PREFS, theme: 'custom', custom: DEFAULT_CUSTOM })
  return (
    <>
      <button type="button" onClick={() => setPrefs((current) => ({ ...current, custom: synced }))}>
        Bring in synced colours
      </button>
      <SettingsPopover
        tone="default"
        prefs={prefs}
        update={vi.fn()}
        showPanel={false}
        syncs
        offersRecap={false}
        ownFont={NO_OWN_FONT}
        open
        onOpenChange={vi.fn()}
        trigger={<button type="button">Settings</button>}
      />
    </>
  )
}

const trigger = page.getByRole('button', { name: 'Settings' })
const dialog = page.getByRole('dialog', { name: 'Reading settings' })
const group = (name: string) => dialog.getByRole('radiogroup', { name })

async function openSettings({
  prefs = {},
  showPanel = true,
  syncs = false,
  offersRecap = false,
  aids,
  locale,
}: {
  prefs?: Partial<ReaderPrefs>
  showPanel?: boolean
  syncs?: boolean
  offersRecap?: boolean
  aids?: ReadingAids
  locale?: TestLocale
} = {}) {
  const update = vi.fn<(patch: Partial<ReaderPrefs>) => void>()
  mount(
    <Harness
      initial={{ ...DEFAULT_PREFS, ...prefs }}
      update={update}
      showPanel={showPanel}
      syncs={syncs}
      offersRecap={offersRecap}
      aids={aids}
    />,
    { locale },
  )
  await trigger.click()
  await expect.element(page.getByTestId('reader-settings-popover')).toBeVisible()
  return update
}

let fontOnDevice: ReturnType<typeof testOwnFont>
beforeEach(() => {
  fontOnDevice = testOwnFont()
  own.store = () => fontOnDevice.store()
})

describe('SettingsPopover', () => {
  it('stays closed until Settings is pressed', async () => {
    mount(<Harness initial={DEFAULT_PREFS} update={vi.fn()} showPanel syncs={false} />)
    await expect.element(trigger).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('opens the reading settings when Settings is pressed', async () => {
    await openSettings()
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect.element(dialog).toHaveRole('dialog')
    await expect.element(dialog).toHaveAccessibleName('Reading settings')
  })

  it('has no accessibility problems open', async () => {
    await openSettings()
    await expectNoAxeViolations()
  })

  it('opens with Enter on the focused Settings button', async () => {
    mount(<Harness initial={DEFAULT_PREFS} update={vi.fn()} showPanel syncs={false} />)
    ;(trigger.element() as HTMLButtonElement).focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(dialog).toBeVisible()
  })

  it('closes on Escape and returns focus to the Settings button', async () => {
    await openSettings()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
  })

  it('closes on Escape from inside a control, and returns focus to the Settings button', async () => {
    await openSettings()
    await group('Theme').getByRole('radio', { name: 'Sepia' }).click()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
  })

  it('checks the current preferences when it opens', async () => {
    await openSettings({ prefs: { theme: 'sepia', font: 'geist', leading: 'relaxed', measure: 'wide' } })
    await expect.element(group('Theme').getByRole('radio', { name: 'Sepia' })).toBeChecked()
    await expect.element(group('Font').getByRole('radio', { name: 'Geist' })).toBeChecked()
    await expect.element(group('Line spacing').getByRole('radio', { name: 'Relaxed' })).toBeChecked()
    await expect.element(group('Page width').getByRole('radio', { name: 'Wide' })).toBeChecked()
    await expect.element(group('Reading mode').getByRole('radio', { name: 'Pages' })).toBeChecked()
  })

  it('changes the theme when a theme is chosen', async () => {
    const update = await openSettings()
    await group('Theme').getByRole('radio', { name: 'Dark' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'dark' })
  })

  it('offers six themes, the high-contrast pair among them, and chooses black on white', async () => {
    const update = await openSettings()
    const themes = group('Theme')
    expect(themes.getByRole('radio').elements()).toHaveLength(6)
    await expect.element(themes.getByRole('radio', { name: 'White on black' })).toBeVisible()
    await themes.getByRole('radio', { name: 'Black on white' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'contrast-light' })
  })

  it('changes the font when a font is chosen', async () => {
    const update = await openSettings()
    await group('Font').getByRole('radio', { name: 'OpenDyslexic' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ font: 'opendyslexic', ownFont: false })
  })

  it('changes the line spacing when a spacing is chosen', async () => {
    const update = await openSettings()
    await group('Line spacing').getByRole('radio', { name: 'Compact' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ leading: 'compact' })
  })

  describe('text weight, spacing and margins', () => {
    const names = (label: string) =>
      group(label)
        .getByRole('radio')
        .elements()
        .map((radio) => radio.parentElement?.textContent)

    it('come beside the settings they go with, at their defaults', async () => {
      await openSettings()
      const headings = dialog
        .getByRole('radiogroup')
        .elements()
        .map((radios) => radios.previousElementSibling?.textContent)
      expect(headings).toEqual([
        'Theme',
        'Font',
        'Text weight',
        'Line spacing',
        'Letter spacing',
        'Word spacing',
        'Page width',
        'Margins',
        'Reading mode',
        'Progress',
      ])
      for (const [label, testId, choices, checked] of [
        ['Text weight', 'reader-settings-weight', ['Light', 'Regular', 'Medium', 'Bold'], 'Regular'],
        ['Letter spacing', 'reader-settings-letter-spacing', ['Normal', 'Wide', 'Wider'], 'Normal'],
        ['Word spacing', 'reader-settings-word-spacing', ['Normal', 'Wide', 'Wider'], 'Normal'],
        ['Margins', 'reader-settings-margins', ['Narrow', 'Normal', 'Wide'], 'Normal'],
      ] as const) {
        await expect.element(group(label)).toHaveAttribute('data-testid', testId)
        expect(names(label)).toEqual(choices)
        await expect.element(group(label).getByRole('radio', { name: checked, exact: true })).toBeChecked()
      }
    })

    it.each([
      ['Text weight', 'Medium', { weight: 'medium' }],
      ['Letter spacing', 'Wide', { letterSpacing: 'wide' }],
      ['Word spacing', 'Wider', { wordSpacing: 'wider' }],
      ['Margins', 'Narrow', { margins: 'narrow' }],
    ] as const)('changes the %s when %s is chosen', async (label, choice, patch) => {
      const update = await openSettings()
      const radio = group(label).getByRole('radio', { name: choice, exact: true })
      await radio.click()
      expect(update).toHaveBeenCalledExactlyOnceWith(patch)
      await expect.element(radio).toBeChecked()
      await expectNoAxeViolations()
    })

    it('offers OpenDyslexic’s two weights, and brings a saved one back with another font', async () => {
      await openSettings({ prefs: { font: 'opendyslexic', weight: 'medium' } })
      expect(names('Text weight')).toEqual(['Regular', 'Bold'])
      await expect.element(group('Text weight').getByRole('radio', { name: 'Regular' })).toBeChecked()
      await group('Font').getByRole('radio', { name: 'Geist' }).click()
      await expect.element(group('Text weight').getByRole('radio', { name: 'Medium' })).toBeChecked()
    })

    it('says that two columns keep their own margins, while they are asked for', async () => {
      const note = dialog.getByText('Two columns keep their own margins.')
      await openSettings({ prefs: { spread: true } })
      await expect.element(note).toBeVisible()
      await group('Reading mode').getByRole('radio', { name: 'Scroll' }).click()
      await expect.element(note).not.toBeInTheDocument()
    })
  })

  it('changes the page width when a width is chosen', async () => {
    const update = await openSettings()
    await group('Page width').getByRole('radio', { name: 'Narrow' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ measure: 'narrow' })
  })

  it('changes the reading mode when a mode is chosen', async () => {
    const update = await openSettings()
    await group('Reading mode').getByRole('radio', { name: 'Scroll' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ layout: 'scroll' })
  })

  it('offers page, percent and time left for the progress line, checking the one shown', async () => {
    await openSettings({ prefs: { progress: 'percent' } })
    const progress = group('Progress')
    await expect.element(progress).toHaveAttribute('data-testid', 'reader-settings-progress')
    expect(progress.getByRole('radio').elements()).toHaveLength(3)
    await expect.element(progress.getByRole('radio', { name: 'Page' })).not.toBeChecked()
    await expect.element(progress.getByRole('radio', { name: 'Percent' })).toBeChecked()
    await expect.element(progress.getByRole('radio', { name: 'Time left' })).not.toBeChecked()
  })

  it('changes what the progress line shows when a choice is made', async () => {
    const update = await openSettings()
    await expect.element(group('Progress').getByRole('radio', { name: 'Page' })).toBeChecked()
    await group('Progress').getByRole('radio', { name: 'Time left' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ progress: 'time' })
  })

  it('moves to the next theme with the arrow keys', async () => {
    const update = await openSettings()
    ;(group('Theme').getByRole('radio', { name: 'Light' }).element() as HTMLInputElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'sepia' })
    await expect.element(group('Theme').getByRole('radio', { name: 'Sepia' })).toBeChecked()
  })

  it('steps up from 38px to 44px, and draws one segment of the size bar for each size', async () => {
    const update = await openSettings({ prefs: { fontSize: 38 } })
    await dialog.getByRole('button', { name: 'Increase font size' }).click()
    expect(update).toHaveBeenLastCalledWith({ fontSize: 44 })
    await expect.element(dialog.getByText('Font size 44 pixels')).toBeInTheDocument()
    const bar = dialog.getByRole('button', { name: 'Increase font size' }).element().previousElementSibling
    expect(bar?.children).toHaveLength(FONT_SIZES.length)
  })

  it('steps the font size up and down one size at a time', async () => {
    const update = await openSettings({ prefs: { fontSize: 19 } })
    await dialog.getByRole('button', { name: 'Increase font size' }).click()
    expect(update).toHaveBeenLastCalledWith({ fontSize: 21 })
    /** Text a screen reader reads out as the size changes, so check it's in a polite live region. */
    const size = dialog.getByText('Font size 21 pixels')
    await expect.element(size).toBeInTheDocument()
    await expect.element(size).toHaveAttribute('aria-live', 'polite')
    await dialog.getByRole('button', { name: 'Decrease font size' }).click()
    expect(update).toHaveBeenLastCalledWith({ fontSize: 19 })
  })

  it('disables Increase font size at the largest size, 44px', async () => {
    await openSettings({ prefs: { fontSize: 44 } })
    await expect.element(dialog.getByRole('button', { name: 'Increase font size' })).toBeDisabled()
    await expect.element(dialog.getByRole('button', { name: 'Decrease font size' })).toBeEnabled()
  })

  it('disables Decrease font size at the smallest size', async () => {
    await openSettings({ prefs: { fontSize: FONT_SIZES[0] } })
    await expect.element(dialog.getByRole('button', { name: 'Decrease font size' })).toBeDisabled()
    await expect.element(dialog.getByRole('button', { name: 'Increase font size' })).toBeEnabled()
  })

  it('turns the contents panel off, and back on, with the Contents panel toggle', async () => {
    const update = await openSettings()
    const panel = dialog.getByRole('button', { name: /Contents panel/ })
    /** The On/Off badge runs into the name with no space ("Contents panelOn"), so only the start is pinned here. */
    await expect.element(panel).toHaveAccessibleName(/^Contents panel/)
    await expect.element(panel).toHaveAttribute('aria-pressed', 'true')
    await panel.click()
    expect(update).toHaveBeenLastCalledWith({ sidebarHidden: true })
    await expect.element(panel).toHaveAttribute('aria-pressed', 'false')
    await panel.click()
    expect(update).toHaveBeenLastCalledWith({ sidebarHidden: false })
  })

  it('leaves out the Contents panel toggle when there is no panel to show', async () => {
    await openSettings({ showPanel: false })
    await expect.element(dialog.getByRole('button', { name: /Contents panel/ })).not.toBeInTheDocument()
  })

  describe('the custom theme', () => {
    const paper = dialog.getByLabelText('Paper colour')
    const ink = dialog.getByLabelText('Text colour')
    const status = dialog.getByTestId('reader-settings-custom-contrast')

    /** Moves a colour field as a drag in the browser's picker does: an input event, with no change yet. */
    function drag(field: typeof paper, value: string) {
      const input = field.element() as HTMLInputElement
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }

    /** Chooses a colour as the picker does when it closes: its input event, then the change that commits it. */
    function choose(field: typeof paper, value: string) {
      drag(field, value)
      field.element().dispatchEvent(new Event('change', { bubbles: true }))
    }

    it('shows the paper and text fields only while the theme is custom', async () => {
      await openSettings({ prefs: { theme: 'sepia' } })
      await expect.element(paper).not.toBeInTheDocument()
      await expect.element(status).not.toBeInTheDocument()
    })

    it('starts from the light theme’s paper and ink the first time it is chosen', async () => {
      const update = await openSettings()
      await group('Theme').getByRole('radio', { name: 'Custom' }).click()
      expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'custom', custom: DEFAULT_CUSTOM })
      await expect.element(paper).toHaveValue(DEFAULT_CUSTOM.paper)
      await expect.element(ink).toHaveValue(DEFAULT_CUSTOM.ink)
      await expect.element(paper).toHaveAttribute('data-testid', 'reader-settings-custom-paper')
      await expect.element(ink).toHaveAttribute('data-testid', 'reader-settings-custom-ink')
    })

    it('keeps the reader’s own colours when Custom is chosen again', async () => {
      const custom = { paper: '#fdf6e3', ink: '#073642' }
      const update = await openSettings({ prefs: { theme: 'light', custom } })
      await group('Theme').getByRole('radio', { name: 'Custom' }).click()
      expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'custom' })
      await expect.element(paper).toHaveValue(custom.paper)
    })

    it('paints its tile in the reader’s colours', async () => {
      await openSettings({ prefs: { theme: 'custom', custom: { paper: '#fdf6e3', ink: '#073642' } } })
      const sample = group('Theme')
        .getByRole('radio', { name: 'Custom' })
        .element()
        .parentElement?.querySelector('span')
      expect(sample?.style.backgroundColor).toBe('rgb(253, 246, 227)')
      expect(sample?.style.color).toBe('rgb(7, 54, 66)')
    })

    it('applies a readable pair once the picker commits it, and says its contrast', async () => {
      const update = await openSettings({ prefs: { theme: 'custom', custom: DEFAULT_CUSTOM } })
      await expect.element(status).toHaveRole('status')
      await expect.element(status).toHaveTextContent('Contrast 12.3:1')
      choose(ink, '#000000')
      expect(update).toHaveBeenCalledExactlyOnceWith({ custom: { paper: '#ffffff', ink: '#000000' } })
      await expect.element(status).toHaveTextContent('Contrast 21:1')
      await expectNoAxeViolations()
    })

    it('shows each step of a drag in the fields, and applies nothing until the picker commits', async () => {
      const update = await openSettings({ prefs: { theme: 'custom', custom: DEFAULT_CUSTOM } })
      drag(ink, '#101010')
      drag(ink, '#000000')
      await expect.element(status).toHaveTextContent('Contrast 21:1')
      expect(update).not.toHaveBeenCalled()
      ink.element().dispatchEvent(new Event('change', { bubbles: true }))
      expect(update).toHaveBeenCalledExactlyOnceWith({ custom: { paper: '#ffffff', ink: '#000000' } })
    })

    it('refuses a pair under 7.5:1, says why, and keeps the last readable pair', async () => {
      const update = await openSettings({ prefs: { theme: 'custom', custom: DEFAULT_CUSTOM } })
      choose(ink, '#555555')
      await expect
        .element(status)
        .toHaveTextContent(
          'Contrast 7.4:1. Custom colours need at least 7.5:1. Choose a darker text or a lighter paper.',
        )
      await expect.element(ink).toHaveValue('#555555')
      expect(update).not.toHaveBeenCalled()
      await expectNoAxeViolations()
      choose(ink, '#545454')
      expect(update).toHaveBeenCalledExactlyOnceWith({ custom: { paper: '#ffffff', ink: '#545454' } })
    })

    it('asks for a lighter text or a darker paper when the paper is the darker colour', async () => {
      await openSettings({ prefs: { theme: 'custom', custom: { paper: '#000000', ink: '#ffffff' } } })
      choose(ink, '#333333')
      await expect
        .element(status)
        .toHaveTextContent(
          'Contrast 1.6:1. Custom colours need at least 7.5:1. Choose a lighter text or a darker paper.',
        )
    })

    it('shows colours that arrive from elsewhere, such as another device, in place of what is in the fields', async () => {
      mount(<Syncing />)
      await expect.element(paper).toHaveValue(DEFAULT_CUSTOM.paper)
      drag(ink, '#eeeeee')
      ;(page.getByRole('button', { name: 'Bring in synced colours' }).element() as HTMLButtonElement).click()
      await expect.element(paper).toHaveValue(synced.paper)
      await expect.element(ink).toHaveValue(synced.ink)
      await expect.element(status).toHaveTextContent('Contrast 19.5:1')
    })
  })

  describe('the reader’s own font', () => {
    const add = dialog.getByLabelText('Add your own font')
    const controls = dialog.getByRole('group', { name: 'Your own font' })
    const replace = controls.getByLabelText('Replace')
    const addItalic = controls.getByLabelText('Add italic')
    const removeItalic = controls.getByRole('button', { name: 'Remove italic' })
    const remove = controls.getByRole('button', { name: 'Remove', exact: true })
    const tile = (name: string) => group('Font').getByRole('radio', { name })
    const problem = dialog.getByRole('alert')
    /** Chooses a file as a reader does, who is on the control when the browser's picker closes. */
    const choose = async (control: typeof add, file: File) => {
      ;(control.element() as HTMLInputElement).focus()
      await userEvent.upload(control, file)
    }

    /** Keeps a font as an earlier visit did, then opens the page again. */
    async function keepFont({ italic = false } = {}) {
      await fontOnDevice.store().save('regular', await fontFile('static', 'My_Font.woff'))
      if (italic) await fontOnDevice.store().save('italic', await fontFile('italic', 'My_Font_Italic.woff2'))
      fontOnDevice.reload()
    }

    it('is added from a file, drawn in itself as a sixth font, and selected', async () => {
      const update = await openSettings()
      await expect.element(add).toHaveAttribute('data-testid', 'reader-settings-own-font-add')
      await expect.element(add).toHaveAttribute('accept', '.ttf,.otf,.woff,.woff2')
      await expect.element(add).toHaveAccessibleDescription('It stays in this browser and is never sent to Folio.')
      await expect.element(controls).not.toBeInTheDocument()

      await choose(add, await fontFile('static', 'My_Font.woff'))

      await expect.element(tile('My Font')).toBeChecked()
      expect(update).toHaveBeenCalledExactlyOnceWith({ ownFont: true })
      expect(group('Font').getByRole('radio').elements()).toHaveLength(6)
      const sample = tile('My Font').element().parentElement?.querySelector('span')
      expect(sample?.style.fontFamily).toMatch(/^"Folio Own", /)
      await expect.element(add).not.toBeInTheDocument()
      /** Where the control that added it was. */
      await expect.element(replace).toHaveFocus()
      await expectNoAxeViolations()
    })

    it('gives a static font two weights, and a variable one all four', async () => {
      const weights = () => group('Text weight').getByRole('radio').elements().length
      await openSettings()
      await choose(add, await fontFile('static', 'Static.woff'))
      await expect.element(tile('Static')).toBeChecked()
      expect(weights()).toBe(2)
      await choose(replace, await fontFile('variable', 'Variable.woff2'))
      await expect.element(tile('Variable')).toBeChecked()
      expect(weights()).toBe(4)
      await group('Font').getByRole('radio', { name: 'OpenDyslexic' }).click()
      expect(weights()).toBe(2)
    })

    it('gives way to a built-in font in one change, even the one underneath it, and comes back', async () => {
      await keepFont()
      const update = await openSettings({ prefs: { ownFont: true } })
      await expect.element(tile('My Font')).toBeChecked()
      await expect.element(tile('Literata')).not.toBeChecked()
      await tile('Literata').click()
      expect(update).toHaveBeenLastCalledWith({ font: 'literata', ownFont: false })
      await expect.element(tile('My Font')).not.toBeChecked()
      await tile('My Font').click()
      expect(update).toHaveBeenLastCalledWith({ ownFont: true })
    })

    it('is drawn in its tile though another font is chosen, without hiding the page', async () => {
      await keepFont()
      await openSettings()
      await expect.element(tile('My Font')).not.toBeChecked()
      await vi.waitFor(() => expect(fontOnDevice.store().view().state).toBe('ready'))
      expect(document.documentElement.hasAttribute('data-own-font')).toBe(false)
    })

    it('takes an italic, and lets it go', async () => {
      await keepFont()
      await openSettings({ prefs: { ownFont: true } })
      await choose(addItalic, await fontFile('italic', 'Slanted.woff2'))
      await expect.element(removeItalic).toHaveFocus()
      expect(fontOnDevice.store().view().font).toMatchObject({ name: 'My Font', italic: { name: 'Slanted' } })
      await expectNoAxeViolations()
      await removeItalic.click()
      await expect.element(addItalic).toHaveFocus()
      expect(fontOnDevice.store().view().font).toMatchObject({ name: 'My Font', italic: null })
    })

    it('moves the focus on from the italic’s control after a problem with it too', async () => {
      await keepFont()
      await openSettings({ prefs: { ownFont: true } })
      const bad = new File(['a letter'], 'letter.ttf')
      await choose(addItalic, bad)
      await expect.element(problem).toBeVisible()
      await expect.element(addItalic).toHaveFocus()
      await choose(addItalic, await fontFile('italic', 'Slanted.woff2'))
      await expect.element(removeItalic).toHaveFocus()
      await choose(replace, bad)
      await expect.element(problem).toBeVisible()
      await removeItalic.click()
      await expect.element(addItalic).toHaveFocus()
      await expect.element(problem).not.toBeInTheDocument()
    })

    it('is removed with its italic, back to the font underneath', async () => {
      await keepFont({ italic: true })
      const update = await openSettings({ prefs: { ownFont: true, font: 'geist' } })
      await expect.element(remove).toHaveAttribute('data-testid', 'reader-settings-own-font-remove')
      await remove.click()
      await expect.element(tile('Geist')).toBeChecked()
      expect(update).toHaveBeenCalledExactlyOnceWith({ ownFont: false })
      await expect.element(add).toHaveFocus()
      expect(localStorage.getItem(OWN_FONT_KEY)).toBeNull()
      expect(group('Font').getByRole('radio').elements()).toHaveLength(5)
    })

    it('is removed by the keyboard alone', async () => {
      await keepFont()
      await openSettings({ prefs: { ownFont: true } })
      ;(tile('My Font').element() as HTMLInputElement).focus()
      await userEvent.keyboard('{Tab}')
      await expect.element(replace).toHaveFocus()
      await userEvent.keyboard('{Tab}')
      await expect.element(addItalic).toHaveFocus()
      await userEvent.keyboard('{Tab}{Enter}')
      await expect.element(add).toHaveFocus()
    })

    it('says when its file is gone, and takes it again', async () => {
      await keepFont({ italic: true })
      fontOnDevice.caches.caches.clear()
      await openSettings({ prefs: { ownFont: true } })
      const notice = dialog.getByText('Your font file is no longer on this device. Add it again.')
      await expect.element(notice).toBeVisible()
      await expect.element(removeItalic).not.toBeInTheDocument()
      await expect.element(addItalic).not.toBeInTheDocument()
      await expectNoAxeViolations()
      await choose(replace, await fontFile('static', 'My_Font.woff'))
      await expect.element(notice).not.toBeInTheDocument()
      await expect.element(tile('My Font')).toBeChecked()
    })

    const large = () => {
      const file = new File(['a'], 'Large.ttf')
      Object.defineProperty(file, 'size', { value: OWN_FONT_MAX_BYTES + 1 })
      return file
    }
    it.each([
      ['too-large', large, 'That file is larger than 20 MB. Choose a smaller one.'],
      [
        'collection',
        () => new File(['ttcf and more'], 'Many.ttc'),
        'That file holds several fonts. Choose a single .ttf, .otf, .woff or .woff2 file.',
      ],
      [
        'not-a-font',
        () => new File(['a letter'], 'letter.ttf'),
        'That file isn’t a font this browser can use. Choose a .ttf, .otf, .woff or .woff2 file.',
      ],
      [
        'no-room',
        () => fontFile('static', 'A.woff'),
        'There isn’t enough room on this device. Remove some downloads and try again.',
      ],
      ['failed', () => fontFile('static', 'A.woff'), 'The font couldn’t be saved. Try again.'],
    ] as const)('says what to do about a file that is %s, until the next one', async (kind, given, message) => {
      const update = await openSettings()
      const file = await given()
      /** Handed over by a script, since a file the test made too large can't go through the browser's own picker. */
      const hand = (chosen: File) => {
        const input = add.element() as HTMLInputElement
        Object.defineProperty(input, 'files', { value: [chosen], configurable: true })
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      if (kind === 'no-room' || kind === 'failed')
        vi.spyOn(fontOnDevice.caches, 'open').mockRejectedValueOnce(
          new DOMException('refused', kind === 'no-room' ? 'QuotaExceededError' : 'UnknownError'),
        )
      hand(file)
      await expect.element(problem).toHaveTextContent(message)
      await expect.element(problem).toHaveAttribute('data-testid', 'reader-settings-own-font-problem')
      expect(update).not.toHaveBeenCalled()
      await expectNoAxeViolations()
      hand(await fontFile('static', 'Good.woff'))
      await expect.element(tile('Good')).toBeChecked()
      await expect.element(problem).not.toBeInTheDocument()
    })

    it('isn’t offered where the browser can keep no files, as on plain http', async () => {
      vi.stubGlobal('caches', undefined)
      await openSettings()
      await expect.element(group('Font')).toBeVisible()
      await expect.element(add).not.toBeInTheDocument()
    })
  })

  describe('the justify switch', () => {
    const justifySwitch = dialog.getByRole('switch', { name: 'Justify text' })

    /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
    const turn = async () => {
      await justifySwitch.element().focus()
      await userEvent.keyboard(' ')
    }

    it('is on by default, under the Text heading, and turns justified text off and back on', async () => {
      const update = await openSettings()
      await expect.element(justifySwitch).toHaveAttribute('data-testid', 'reader-settings-justify')
      await expect.element(dialog.getByText('Text', { exact: true })).toBeVisible()
      await expect.element(justifySwitch).toBeChecked()
      await turn()
      expect(update).toHaveBeenLastCalledWith({ justify: false })
      await expect.element(justifySwitch).not.toBeChecked()
      await turn()
      expect(update).toHaveBeenLastCalledWith({ justify: true })
      await expectNoAxeViolations()
    })

    it('opens off when the reader turned justified text off before', async () => {
      await openSettings({ prefs: { justify: false } })
      await expect.element(justifySwitch).not.toBeChecked()
    })
  })

  describe('the two columns switch', () => {
    const spreadSwitch = dialog.getByRole('switch', { name: 'Two columns on wide screens' })

    /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
    const turn = async () => {
      await spreadSwitch.element().focus()
      await userEvent.keyboard(' ')
    }

    it('is off by default, under Reading mode while it is Pages, says when it applies, and turns on', async () => {
      const update = await openSettings()
      await expect.element(spreadSwitch).toHaveAttribute('data-testid', 'reader-settings-spread')
      await expect.element(spreadSwitch).not.toBeChecked()
      await expect.element(spreadSwitch).toHaveAccessibleDescription('When the window has room for two.')
      const mode = group('Reading mode').element()
      expect(mode.compareDocumentPosition(spreadSwitch.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const progress = group('Progress').element()
      expect(spreadSwitch.element().compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await turn()
      expect(update).toHaveBeenLastCalledWith({ spread: true })
      await expect.element(spreadSwitch).toBeChecked()
      await expectNoAxeViolations()
    })

    it('shows only while the reading mode is Pages', async () => {
      await openSettings({ prefs: { layout: 'scroll' } })
      await expect.element(group('Reading mode')).toBeVisible()
      await expect.element(spreadSwitch).not.toBeInTheDocument()
      await group('Reading mode').getByRole('radio', { name: 'Pages' }).click()
      await expect.element(spreadSwitch).toBeInTheDocument()
    })

    it('opens on when the reader turned it on before', async () => {
      await openSettings({ prefs: { spread: true } })
      await expect.element(spreadSwitch).toBeChecked()
    })
  })

  describe('the reading aids', () => {
    const rulerSwitch = dialog.getByRole('switch', { name: 'Reading ruler' })

    it('come in a group after Progress, with the reading ruler off by default', async () => {
      await openSettings()
      const headings = [...dialog.element().querySelectorAll('p[id]')].map((p) => p.textContent)
      expect(headings.indexOf('Reading aids')).toBe(headings.indexOf('Progress') + 1)
      await expect.element(rulerSwitch).toHaveAttribute('data-testid', 'reader-settings-ruler')
      await expect.element(rulerSwitch).not.toBeChecked()
      await expect.element(rulerSwitch).toHaveAccessibleDescription('Dims the page above and below the line you read.')
    })

    it('turns the reading ruler on and off', async () => {
      const update = await openSettings()
      /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
      await rulerSwitch.element().focus()
      await userEvent.keyboard(' ')
      expect(update).toHaveBeenLastCalledWith({ ruler: true })
      await expect.element(rulerSwitch).toBeChecked()
      await expectNoAxeViolations()
      await userEvent.keyboard(' ')
      expect(update).toHaveBeenLastCalledWith({ ruler: false })
    })

    it('opens with the ruler on when the reader turned it on before', async () => {
      await openSettings({ prefs: { ruler: true } })
      await expect.element(rulerSwitch).toBeChecked()
    })

    const autoScroll = dialog.getByRole('button', { name: 'Auto-scroll' })

    it('starts auto-scroll from its button, closing the settings', async () => {
      const onAutoScroll = vi.fn()
      await openSettings({ aids: { onAutoScroll } })
      await expect.element(autoScroll).toHaveAttribute('data-testid', 'reader-settings-auto-scroll')
      await expect.element(autoScroll).toBeEnabled()
      await expectNoAxeViolations()
      await autoScroll.click()
      expect(onAutoScroll).toHaveBeenCalledOnce()
      await expect.element(dialog).not.toBeInTheDocument()
    })

    it('keeps auto-scroll off while something plays, and says to pause it first', async () => {
      const onAutoScroll = vi.fn()
      await openSettings({ aids: { onAutoScroll, playing: true } })
      await expect.element(autoScroll).toBeDisabled()
      await expect.element(autoScroll).toHaveAccessibleDescription('Pause listening first.')
      await expectNoAxeViolations()
    })

    const speedRead = dialog.getByRole('button', { name: 'Speed read' })

    it('opens speed reading from its button, closing the settings', async () => {
      const onSpeedRead = vi.fn()
      await openSettings({ aids: { onAutoScroll: vi.fn(), onSpeedRead } })
      await expect.element(speedRead).toHaveAttribute('data-testid', 'reader-settings-speed-read')
      const buttons = dialog
        .getByRole('button')
        .elements()
        .map((b) => b.textContent)
      expect(buttons.indexOf('Speed read')).toBe(buttons.indexOf('Auto-scroll') + 1)
      await speedRead.click()
      expect(onSpeedRead).toHaveBeenCalledOnce()
      await expect.element(dialog).not.toBeInTheDocument()
    })

    it('keeps both auto-scroll and speed reading off while something plays', async () => {
      await openSettings({ aids: { onAutoScroll: vi.fn(), onSpeedRead: vi.fn(), playing: true } })
      for (const button of [autoScroll, speedRead]) {
        await expect.element(button).toBeDisabled()
        await expect.element(button).toHaveAccessibleDescription('Pause listening first.')
      }
    })

    it('keeps auto-scroll off while two columns show, which don’t scroll', async () => {
      await openSettings({ aids: { onAutoScroll: vi.fn(), onSpeedRead: vi.fn(), twoColumns: true } })
      await expect.element(autoScroll).toBeDisabled()
      await expect.element(autoScroll).toHaveAccessibleDescription('Not with two columns.')
      await expect.element(speedRead).toBeEnabled()
    })
  })

  describe('the e-ink display switch', () => {
    const einkSwitch = dialog.getByRole('switch', { name: 'E-ink display' })
    const note = dialog.getByTestId('reader-settings-eink-note')

    /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
    const turn = async () => {
      await einkSwitch.element().focus()
      await userEvent.keyboard(' ')
    }

    it('is off by default, under the Display heading after Reading aids, and says what it does', async () => {
      await openSettings()
      await expect.element(einkSwitch).toHaveAttribute('data-testid', 'reader-settings-eink')
      await expect.element(einkSwitch).not.toBeChecked()
      await expect
        .element(einkSwitch)
        .toHaveAccessibleDescription('Black on white, no animation, larger buttons. For Boox and other e-ink tablets.')
      const headings = [...dialog.element().querySelectorAll('p[id]')].map((p) => p.textContent)
      expect(headings.indexOf('Display')).toBe(headings.indexOf('Reading aids') + 1)
      await expect.element(note).not.toBeInTheDocument()
    })

    it('turns the e-ink display on and off, saying under Theme that pages are black on white while it is on', async () => {
      const update = await openSettings({ prefs: { theme: 'sepia' } })
      await turn()
      expect(update).toHaveBeenLastCalledWith({ eink: true })
      await expect.element(einkSwitch).toBeChecked()
      await expect.element(note).toHaveTextContent('E-ink display is on, so pages are black on white.')
      await expect.element(group('Theme').getByRole('radio', { name: 'Sepia' })).toBeChecked()
      await expectNoAxeViolations()
      await turn()
      expect(update).toHaveBeenLastCalledWith({ eink: false })
      await expect.element(note).not.toBeInTheDocument()
    })

    it('opens on, with the note, when the reader turned it on before', async () => {
      await openSettings({ prefs: { eink: true } })
      await expect.element(einkSwitch).toBeChecked()
      await expect.element(note).toBeVisible()
    })
  })

  describe('the recap offer switch', () => {
    const recapSwitch = dialog.getByRole('switch', { name: 'Offer a recap after a week away' })

    beforeEach(() => localStorage.removeItem('recap-offers'))

    /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
    const turn = async () => {
      await recapSwitch.element().focus()
      await userEvent.keyboard(' ')
    }

    it('is on by default for a signed-in reader, and turns the offer off and back on', async () => {
      await openSettings({ offersRecap: true })
      await expect.element(recapSwitch).toHaveAttribute('data-testid', 'reader-settings-recap')
      await expect.element(recapSwitch).toBeChecked()
      await turn()
      await expect.element(recapSwitch).not.toBeChecked()
      expect(localStorage.getItem('recap-offers')).toBe('off')
      await turn()
      await expect.element(recapSwitch).toBeChecked()
      expect(localStorage.getItem('recap-offers')).toBe('on')
      await expectNoAxeViolations()
    })

    it('opens off when the reader turned the offer off before', async () => {
      localStorage.setItem('recap-offers', 'off')
      await openSettings({ offersRecap: true })
      await expect.element(recapSwitch).not.toBeChecked()
    })

    it('is left out for a reader who is signed out', async () => {
      await openSettings({ offersRecap: false })
      await expect.element(recapSwitch).not.toBeInTheDocument()
    })
  })

  it('says which settings sync only when they sync', async () => {
    await openSettings({ syncs: true })
    /** Plain text in the dialog, with no role or name of its own to check. */
    await expect
      .element(dialog.getByText(/follow you to your other devices/))
      .toHaveTextContent(
        'Theme (with its custom colours), font, line spacing and page width follow you to your other devices. Your own font, text weight, spacing and margins stay on this device.',
      )
  })

  it('says nothing about syncing when settings stay on this device', async () => {
    await openSettings({ syncs: false })
    await expect.element(dialog.getByText(/follow you to your other devices/)).not.toBeInTheDocument()
  })
})

/**
 * The gap the popover keeps from the screen's edges, its `collisionPadding`, less the pixel it may lose when its place
 * is rounded to whole pixels.
 */
const SCREEN_EDGE = 12 - 1

const rectOf = (element: Element) => element.getBoundingClientRect()
const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/**
 * Opens the settings from a Settings button where the Reader puts it: at the right end of the bar across the top. The
 * popover's Tailwind classes cap its height at the room Base UI gives it and scroll the rest, and these tests don't
 * load Tailwind, so a stand-in for that rule keeps a list of settings taller than the screen inside it.
 */
async function openFromTopRight() {
  const style = document.createElement('style')
  style.textContent =
    '[data-testid="reader-settings-popover"] { max-height: var(--available-height); overflow-y: auto; }'
  document.head.append(style)
  onTestFinished(() => style.remove())
  mount(
    <div style={{ position: 'fixed', top: 8, right: 8 }}>
      <Harness initial={DEFAULT_PREFS} update={vi.fn()} showPanel syncs={false} />
    </div>,
  )
  await trigger.click()
  await expect.element(dialog).toBeVisible()
}

describe('SettingsPopover at phone and desktop widths', () => {
  it('opens below the Settings button at phone width, inside the left, top and bottom of the screen', async () => {
    await page.viewport(390, 844)
    await openFromTopRight()
    await expect.element(dialog).toHaveAttribute('data-side', 'bottom')
    const button = rectOf(trigger.element())
    await expect.poll(() => rectOf(dialog.element()).top).toBeGreaterThanOrEqual(button.bottom)
    const popup = rectOf(dialog.element())
    expect(popup.left).toBeGreaterThanOrEqual(SCREEN_EDGE)
    expect(popup.bottom).toBeLessThanOrEqual(window.innerHeight - SCREEN_EDGE)
    /**
     * The right edge isn't checked: the popover's width is its Tailwind class `w-[min(328px,calc(100vw-24px))]`, and
     * browser tests don't load Tailwind, so here it's as wide as its unstyled contents.
     */
    await expect.element(dialog.getByRole('button', { name: 'Increase font size' })).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: /Contents panel/ })).toBeVisible()
  })

  it('stays inside the screen at desktop width, clear of the Settings button', async () => {
    await page.viewport(1280, 800)
    await openFromTopRight()
    const button = rectOf(trigger.element())
    await expect.poll(() => overlap(rectOf(dialog.element()), button)).toBe(false)
    const popup = rectOf(dialog.element())
    expect(popup.left).toBeGreaterThanOrEqual(SCREEN_EDGE)
    expect(popup.right).toBeLessThanOrEqual(window.innerWidth - SCREEN_EDGE)
    expect(popup.top).toBeGreaterThanOrEqual(SCREEN_EDGE)
    expect(popup.bottom).toBeLessThanOrEqual(window.innerHeight - SCREEN_EDGE)
  })
})

/** Each way the settings show: with every part a signed-in reader with the panel gets, and with none of them. */
const SETTINGS_STATES: [string, Parameters<typeof openSettings>[0]][] = [
  ['signed in, beside the panel, with it shown', { showPanel: true, syncs: true, offersRecap: true }],
  [
    'signed in, beside the panel, with it hidden',
    { showPanel: true, syncs: true, offersRecap: true, prefs: { sidebarHidden: true } },
  ],
  ['signed out, with no panel', { showPanel: false, syncs: false, offersRecap: false }],
]

const popover = page.getByTestId('reader-settings-popover')

describe('the reading settings’ text', () => {
  beforeEach(() => localStorage.removeItem('recap-offers'))

  it.each(SETTINGS_STATES)('reads in English as it did before translation: %s', async (_state, options) => {
    await openSettings(options)
    expect(visibleText(popover.element() as HTMLElement)).toMatchSnapshot()
  })

  it.each(SETTINGS_STATES)('leaves no English in the pseudo-locale: %s', async (_state, options) => {
    await openSettings({ ...options, locale: 'en-XA' })
    /**
     * The fonts' names, the same in every language. Without the stylesheet the font tiles run together, so the names
     * are joined where one tile ends and the next begins.
     */
    const fonts = ['LiterataSource', 'SerifGeistAtkinson', 'HyperlegibleOpenDyslexic']
    expect(untranslatedWords(visibleText(popover.element() as HTMLElement), fonts)).toEqual([])
  })
})

describe('SettingsPopover for a vertical book', () => {
  /** Makes the device a touch screen, which matches no fine hovering pointer. */
  function touchScreen() {
    const realMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const list = realMatchMedia(query)
      if (query === '(hover: hover) and (pointer: fine)') Object.defineProperty(list, 'matches', { value: false })
      return list
    })
  }
  const aids = { verticalBook: true, onAutoScroll: vi.fn(), onSpeedRead: vi.fn() }
  const verticalText = dialog.getByRole('switch', { name: 'Vertical text' })
  /** Without the app's CSS the switch has no width to click, so it is turned from the keyboard. */
  const turn = async () => {
    await verticalText.element().focus()
    await userEvent.keyboard(' ')
  }
  const option = (name: string, choice: string) => group(name).getByRole('radio', { name: choice })

  it('offers vertical text for such a book alone', async () => {
    await openSettings({ aids: { ...aids, verticalBook: false } })
    await expect.element(dialog.getByRole('switch', { name: 'Justify text' })).toBeInTheDocument()
    await expect.element(verticalText).not.toBeInTheDocument()
    await expect.element(dialog.getByText(/always read in pages/)).not.toBeInTheDocument()
  })

  it('turns vertical text off and on, as it says what that leaves out', async () => {
    const update = await openSettings({ prefs: { layout: 'scroll', spread: true }, aids })
    await expect.element(verticalText).toBeChecked()
    const note = dialog.getByText('This book’s vertical text is always read in pages.')
    await expect.element(note).toBeInTheDocument()
    await expect.element(option('Reading mode', 'Pages')).toBeChecked()
    await expect.element(option('Reading mode', 'Scroll')).toBeDisabled()
    await expect.element(dialog.getByRole('switch', { name: 'Two columns on wide screens' })).not.toBeInTheDocument()
    await expect.element(dialog.getByText('Vertical text keeps its own margins.')).toBeInTheDocument()
    const autoScroll = dialog.getByRole('button', { name: 'Auto-scroll' })
    await expect.element(autoScroll).toBeDisabled()
    await expect.element(autoScroll).toHaveAccessibleDescription('Not with vertical text.')
    await expect.element(dialog.getByRole('button', { name: 'Speed read' })).toBeEnabled()

    await turn()
    expect(update).toHaveBeenCalledExactlyOnceWith({ vertical: false })
    await expect.element(note).not.toBeInTheDocument()
    await expect.element(option('Reading mode', 'Scroll')).toBeChecked()
    await expect.element(autoScroll).toBeEnabled()
    await turn()
    expect(update).toHaveBeenLastCalledWith({ vertical: true })
  })

  it('says what the ruler does beside upright lines', async () => {
    await openSettings({ aids })
    await expect
      .element(dialog.getByRole('switch', { name: 'Reading ruler' }))
      .toHaveAccessibleDescription('Dims the page on both sides of the line you read.')
  })

  it('says that the ruler doesn’t show on a touch screen', async () => {
    touchScreen()
    await openSettings({ aids })
    await expect
      .element(dialog.getByRole('switch', { name: 'Reading ruler' }))
      .toHaveAccessibleDescription('Not with vertical text on a touch screen.')
  })

  it('has no accessibility problems', async () => {
    await openSettings({ aids })
    await expectNoAxeViolations(document.body)
  })
})
