import { expect, it } from 'vitest'
import { menuPopup, narrowMenuPopup } from '~/client/components/menu-styles'

/** The classes that set a width: with two of them, the stylesheet's order decides, not the menu's. */
const widths = (classes: string) => classes.split(' ').filter((name) => name.startsWith('w-'))

it('gives a narrow menu one width, its own', () => {
  expect(widths(menuPopup)).toEqual(['w-[min(320px,calc(100vw-24px))]'])
  expect(widths(narrowMenuPopup)).toEqual(['w-[min(240px,calc(100vw-24px))]'])
})
