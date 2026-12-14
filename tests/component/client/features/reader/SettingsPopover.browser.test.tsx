import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DEFAULT_PREFS, FONT_SIZES, type ReaderPrefs } from '~/client/features/reader/prefs'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

function Harness({
  initial,
  update,
  showPanel,
  syncs,
  offersRecap = false,
}: {
  initial: ReaderPrefs
  update: (patch: Partial<ReaderPrefs>) => void
  showPanel: boolean
  syncs: boolean
  offersRecap?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [prefs, setPrefs] = useState(initial)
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
      open={open}
      onOpenChange={setOpen}
      trigger={<button type="button">Settings</button>}
    />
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
  locale,
}: {
  prefs?: Partial<ReaderPrefs>
  showPanel?: boolean
  syncs?: boolean
  offersRecap?: boolean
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
    />,
    { locale },
  )
  await trigger.click()
  await expect.element(page.getByTestId('reader-settings-popover')).toBeVisible()
  return update
}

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

  it('offers five themes, the high-contrast pair among them, and chooses black on white', async () => {
    const update = await openSettings()
    const themes = group('Theme')
    expect(themes.getByRole('radio').elements()).toHaveLength(5)
    await expect.element(themes.getByRole('radio', { name: 'White on black' })).toBeVisible()
    await themes.getByRole('radio', { name: 'Black on white' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'contrast-light' })
  })

  it('changes the font when a font is chosen', async () => {
    const update = await openSettings()
    await group('Font').getByRole('radio', { name: 'OpenDyslexic' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ font: 'opendyslexic' })
  })

  it('changes the line spacing when a spacing is chosen', async () => {
    const update = await openSettings()
    await group('Line spacing').getByRole('radio', { name: 'Compact' }).click()
    expect(update).toHaveBeenCalledExactlyOnceWith({ leading: 'compact' })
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
    await expect.element(dialog.getByText(/follow you to your other devices/)).toBeVisible()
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

/** Opens the settings from a Settings button where the Reader puts it: at the right end of the bar across the top. */
async function openFromTopRight() {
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
