import '~/client/styles/app.css'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { NavData } from '~/client/components/AppSidebar'
import { CommandPaletteProvider } from '~/client/components/CommandPalette'
import { TopBar } from '~/client/components/TopBar'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

/** The palette and the sidebar's search button load indexes from server functions, which never run in the browser. */
vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn(() => new Promise(() => {})) }))
vi.mock('~/server/account-functions', () => ({ getMySearchIndex: vi.fn(() => new Promise(() => {})) }))

/**
 * The nav as the server sends it. A collection's and a series' title, and a series' line, are the catalogue's data,
 * which stays as it is in every language, so they're accented here.
 */
const NAV = {
  stats: { books: 6, series: 2, audiobooks: 2 },
  collections: [
    {
      slug: 'classics',
      title: 'Çłàşşìçş óƒ Ŵìşđóm',
      kind: 'chapter',
      hue: 'violet',
      bookCount: 4,
      href: '/library?filter=classics',
    },
  ],
  featured: [{ slug: 'emerson', title: 'Éméŕşóñ', volumes: 2, label: 'Éşşàýş' }],
} as unknown as NavData

/** A reader's name stays as it is in every language, so it's accented here. */
const VIEWER = { username: 'émïlé', role: 'member' as const }

afterEach(() => {
  document.documentElement.classList.remove('dark')
})

/** The top bar as the app shell holds it, with the palette's provider around it, in a dark or light theme. */
async function openTopBar({
  locale,
  signedIn,
  dark = true,
}: {
  locale: TestLocale
  signedIn: boolean
  dark?: boolean
}) {
  document.documentElement.classList.toggle('dark', dark)
  const viewer = signedIn ? VIEWER : null
  await mountAt(
    '/library',
    <CommandPaletteProvider>
      <TopBar nav={NAV} viewer={viewer} alwaysShown />
    </CommandPaletteProvider>,
    { viewer, locale },
  )
  await expect.element(page.getByTestId('brand-link')).toBeVisible()
}

/** Every state of the frame's top bar, its drawer and its palette, for a wide screen and a phone. */
const STATES: [string, { signedIn: boolean; dark?: boolean; width: number; act?: () => Promise<void> }][] = [
  ['signed out, wide, dark', { signedIn: false, width: 1280 }],
  ['signed in, wide, light', { signedIn: true, dark: false, width: 1280 }],
  ['signed out, phone', { signedIn: false, width: 390 }],
  [
    'signed in, phone, with the menu open',
    {
      signedIn: true,
      width: 390,
      act: async () => {
        await userEvent.click(page.getByTestId('nav-menu-open'))
        await expect.element(page.getByTestId('nav-menu-close')).toBeVisible()
      },
    },
  ],
  [
    'signed out, phone, with the menu open',
    {
      signedIn: false,
      width: 390,
      act: async () => {
        await userEvent.click(page.getByTestId('nav-menu-open'))
        await expect.element(page.getByTestId('nav-menu-close')).toBeVisible()
      },
    },
  ],
  [
    'signed out, phone, with search open',
    {
      signedIn: false,
      width: 390,
      act: async () => {
        await userEvent.click(page.getByTestId('search-open').first())
        await expect.element(page.getByTestId('search-loading')).toBeVisible()
      },
    },
  ],
]

describe('the top bar’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, state) => {
    await page.viewport(state.width, 800)
    await openTopBar({ locale: 'en', signedIn: state.signedIn, dark: state.dark })
    await state.act?.()
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    await page.viewport(state.width, 800)
    await openTopBar({ locale: 'en-XA', signedIn: state.signedIn, dark: state.dark })
    await state.act?.()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})

describe('the top bar’s menu', () => {
  it('has no accessibility problems with the menu open', async () => {
    await page.viewport(390, 800)
    await openTopBar({ locale: 'en', signedIn: true })
    await userEvent.click(page.getByTestId('nav-menu-open'))
    const drawer = page.getByRole('dialog', { name: 'Menu' })
    await expect.element(drawer).toBeVisible()
    /** The menu slides in from off the screen, and axe reads no colours on an element that isn't on it yet. */
    await expect.poll(() => drawer.element().getBoundingClientRect().x).toBe(0)
    await expectNoAxeViolations(document.body)
  })
})
