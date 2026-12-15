import { describe, expect, it } from 'vitest'
import {
  keyStep,
  type PageKey,
  PRESSABLE,
  type ReaderOverlays,
  SIDE_PANEL,
  TYPING_OR_DIALOG,
} from '~/client/features/reader/page-keys'

const NONE_OPEN: ReaderOverlays = {
  settings: false,
  contents: false,
  footnote: false,
  askSheet: false,
  popover: false,
  lookup: false,
  picture: false,
  runCode: false,
  speedReading: false,
}

const PAGES = { layout: 'pages', progression: 'ltr' } as const
const SCROLL = { layout: 'scroll', progression: 'ltr' } as const
const RTL_PAGES = { layout: 'pages', progression: 'rtl' } as const
const RTL_SCROLL = { layout: 'scroll', progression: 'rtl' } as const

/** A key target whose `closest` finds an ancestor for each of `inside`, as an element within them would. */
const targetIn = (...inside: string[]) =>
  ({
    closest: (selectors: string) => (inside.includes(selectors) ? {} : null),
  }) as unknown as EventTarget

const press = (key: string, extra: Partial<PageKey> = {}): PageKey => ({
  key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  target: targetIn(),
  ...extra,
})

const NEXT_PAGE = { direction: 'next', by: 'page' }
const PREV_PAGE = { direction: 'prev', by: 'page' }
const NEXT_SCREEN = { direction: 'next', by: 'screen' }
const PREV_SCREEN = { direction: 'prev', by: 'screen' }

describe('keyStep', () => {
  it.each([PAGES, SCROLL])('turns a whole page on ArrowRight and ArrowLeft in the $layout layout', (options) => {
    expect(keyStep(press('ArrowRight'), NONE_OPEN, options)).toEqual(NEXT_PAGE)
    expect(keyStep(press('ArrowLeft'), NONE_OPEN, options)).toEqual(PREV_PAGE)
  })

  it.each([RTL_PAGES, RTL_SCROLL])(
    'turns the other way in a right-to-left book: ArrowLeft is next in the $layout layout',
    (options) => {
      expect(keyStep(press('ArrowLeft'), NONE_OPEN, options)).toEqual(NEXT_PAGE)
      expect(keyStep(press('ArrowRight'), NONE_OPEN, options)).toEqual(PREV_PAGE)
    },
  )

  it('keeps PageDown and Space forward, and PageUp and Shift+Space back, in a right-to-left book', () => {
    expect(keyStep(press('PageDown'), NONE_OPEN, RTL_PAGES)).toEqual(NEXT_SCREEN)
    expect(keyStep(press(' '), NONE_OPEN, RTL_PAGES)).toEqual(NEXT_SCREEN)
    expect(keyStep(press('PageUp'), NONE_OPEN, RTL_PAGES)).toEqual(PREV_SCREEN)
    expect(keyStep(press(' ', { shiftKey: true }), NONE_OPEN, RTL_PAGES)).toEqual(PREV_SCREEN)
  })

  it('moves forward one screen on PageDown and Space, and back on PageUp and Shift+Space', () => {
    expect(keyStep(press('PageDown'), NONE_OPEN, PAGES)).toEqual(NEXT_SCREEN)
    expect(keyStep(press(' '), NONE_OPEN, PAGES)).toEqual(NEXT_SCREEN)
    expect(keyStep(press('PageUp'), NONE_OPEN, PAGES)).toEqual(PREV_SCREEN)
    expect(keyStep(press(' ', { shiftKey: true }), NONE_OPEN, PAGES)).toEqual(PREV_SCREEN)
  })

  it('leaves the screen keys to the browser in the scroll layout, where it scrolls the column', () => {
    for (const key of ['PageDown', 'PageUp', ' ']) expect(keyStep(press(key), NONE_OPEN, SCROLL), key).toBeNull()
    expect(keyStep(press(' ', { shiftKey: true }), NONE_OPEN, SCROLL)).toBeNull()
  })

  it('ignores keys that neither turn nor move a screen', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'Enter', 'Home', 'End', 'j'])
      expect(keyStep(press(key), NONE_OPEN, PAGES), key).toBeNull()
  })

  it('allows Shift only with Space', () => {
    for (const key of ['PageDown', 'PageUp', 'ArrowRight', 'ArrowLeft'])
      expect(keyStep(press(key, { shiftKey: true }), NONE_OPEN, PAGES), key).toBeNull()
  })

  it.each(['altKey', 'ctrlKey', 'metaKey'] as const)('ignores every key pressed with %s', (modifier) => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' '])
      expect(keyStep(press(key, { [modifier]: true }), NONE_OPEN, PAGES), key).toBeNull()
  })

  it.each(Object.keys(NONE_OPEN) as (keyof ReaderOverlays)[])('ignores every key while %s is open', (overlay) => {
    const overlays = { ...NONE_OPEN, [overlay]: true }
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' '])
      expect(keyStep(press(key), overlays, PAGES), key).toBeNull()
  })

  it('ignores every key while typing in a field or working in a dialog', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' '])
      expect(keyStep(press(key, { target: targetIn(TYPING_OR_DIALOG) }), NONE_OPEN, PAGES), key).toBeNull()
  })

  it('leaves Space and Shift+Space to a focused button, link or tab, so they still press it', () => {
    const target = targetIn(PRESSABLE)
    expect(keyStep(press(' ', { target }), NONE_OPEN, PAGES)).toBeNull()
    expect(keyStep(press(' ', { target, shiftKey: true }), NONE_OPEN, PAGES)).toBeNull()
  })

  it('still moves on PageDown and PageUp, and turns on the arrows, from a focused button', () => {
    const target = targetIn(PRESSABLE)
    expect(keyStep(press('PageDown', { target }), NONE_OPEN, PAGES)).toEqual(NEXT_SCREEN)
    expect(keyStep(press('PageUp', { target }), NONE_OPEN, PAGES)).toEqual(PREV_SCREEN)
    expect(keyStep(press('ArrowRight', { target }), NONE_OPEN, PAGES)).toEqual(NEXT_PAGE)
  })

  it('leaves the screen keys to the Ask and Notes panels, so they scroll the panel and not the book', () => {
    const target = targetIn(SIDE_PANEL)
    for (const key of ['PageDown', 'PageUp', ' '])
      expect(keyStep(press(key, { target }), NONE_OPEN, PAGES), key).toBeNull()
    expect(keyStep(press(' ', { target, shiftKey: true }), NONE_OPEN, PAGES)).toBeNull()
  })

  it('moves when the key has no target', () => {
    expect(keyStep(press('ArrowRight', { target: null }), NONE_OPEN, PAGES)).toEqual(NEXT_PAGE)
    expect(keyStep(press('PageDown', { target: null }), NONE_OPEN, PAGES)).toEqual(NEXT_SCREEN)
  })

  it('counts form fields, editable text, dialogs and menus as typing or dialog', () => {
    const selectors = ['input', 'textarea', 'select', '[contenteditable="true"]', '[role="dialog"]', 'dialog']
    for (const selector of [...selectors, '[role="menu"]']) expect(TYPING_OR_DIALOG, selector).toContain(selector)
  })

  it('counts buttons, links, disclosure summaries, sliders and tabs as what Space presses', () => {
    for (const selector of ['button', 'a', 'summary', '[role="button"]', '[role="slider"]', '[role="tab"]'])
      expect(PRESSABLE, selector).toContain(selector)
  })
})
