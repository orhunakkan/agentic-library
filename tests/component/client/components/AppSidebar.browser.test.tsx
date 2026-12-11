import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { AppSidebar, type NavData, SidebarContent } from '~/client/components/AppSidebar'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

/** The search button's palette loads its indexes from server functions, which never run in the browser. */
vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn() }))
vi.mock('~/server/account-functions', () => ({ getMySearchIndex: vi.fn() }))

const NAV = { stats: { audiobooks: 0 }, collections: [], featured: [] } as unknown as NavData
const VIEWER = { username: 'ada', role: 'member' as const }

const main = page.getByRole('navigation', { name: 'Main' })

/** The main navigation's links' text, in order. */
const linkNames = () =>
  main
    .getByRole('link')
    .elements()
    .map((link) => link.textContent)

describe('SidebarContent', () => {
  it('shows Notes after Highlights to a signed-in reader, and marks it on a note', async () => {
    await mountAt('/account/notes/new', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = linkNames()
    expect(names.indexOf('Notes')).toBe(names.indexOf('Highlights') + 1)
    const notes = main.getByRole('link', { name: 'Notes' })
    await expect.element(notes).toHaveAttribute('href', '/account/notes')
    await expect.element(notes).toHaveAttribute('aria-current', 'page')
  })

  it('shows Journal after Notes to a signed-in reader, and marks it on the Journal page', async () => {
    await mountAt('/account/journal', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = linkNames()
    expect(names.indexOf('Journal')).toBe(names.indexOf('Notes') + 1)
    const journal = main.getByRole('link', { name: 'Journal' })
    await expect.element(journal).toHaveAttribute('href', '/account/journal')
    await expect.element(journal).toHaveAttribute('aria-current', 'page')
  })

  it('shows Feed after Articles to a signed-in reader, and marks it on the Feed page', async () => {
    await mountAt('/account/feed', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = linkNames()
    expect(names.indexOf('Feed')).toBe(names.indexOf('Articles') + 1)
    const feed = main.getByRole('link', { name: 'Feed' })
    await expect.element(feed).toHaveAttribute('href', '/account/feed')
    await expect.element(feed).toHaveAttribute('aria-current', 'page')
  })

  it('leaves Notes out for a visitor who is signed out', async () => {
    await mountAt('/library', <SidebarContent nav={NAV} viewer={null} />, { viewer: null })
    await expect.element(main.getByRole('link', { name: 'Library' })).toBeVisible()
    expect(main.getByRole('link', { name: 'Notes' }).query()).toBeNull()
    expect(main.getByRole('link', { name: 'Journal' }).query()).toBeNull()
    expect(main.getByRole('link', { name: 'Feed' }).query()).toBeNull()
  })

  it('has no accessibility problems for a signed-in reader', async () => {
    await mountAt('/account/notes/new', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    await expect.element(main.getByRole('link', { name: 'Notes' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems for a visitor who is signed out', async () => {
    await mountAt('/library', <SidebarContent nav={NAV} viewer={null} />, { viewer: null })
    await expect.element(main.getByRole('link', { name: 'Library' })).toBeVisible()
    await expectNoAxeViolations()
  })
})

/**
 * The nav as the server sends it, with audiobooks, a collection and a featured series. A collection's and a series'
 * title, and a series' line, are the catalogue's data, which stays as it is in every language, so they're accented.
 */
const FULL_NAV = {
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
const ACCENTED = { username: 'émïlé', role: 'member' as const }

const SIDEBAR_STATES: [string, typeof ACCENTED | null][] = [
  ['signed out', null],
  ['signed in', ACCENTED],
]

async function openSidebar(locale: TestLocale, viewer: typeof ACCENTED | null) {
  await mountAt('/library', <AppSidebar nav={FULL_NAV} viewer={viewer} />, { viewer, locale })
  await expect.element(page.getByTestId('brand-link')).toBeVisible()
}

describe('the sidebar’s text', () => {
  it.each(SIDEBAR_STATES)('reads in English as it did before translation: %s', async (_state, viewer) => {
    await openSidebar('en', viewer)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(SIDEBAR_STATES)('leaves no English in the pseudo-locale: %s', async (_state, viewer) => {
    await openSidebar('en-XA', viewer)
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
