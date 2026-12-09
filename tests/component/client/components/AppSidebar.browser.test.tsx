import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { type NavData, SidebarContent } from '~/client/components/AppSidebar'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { mountAt } from '../../../support/client/router'

/** The search button's palette loads its indexes from server functions, which never run in the browser. */
vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn() }))
vi.mock('~/server/account-functions', () => ({ getMySearchIndex: vi.fn() }))

const NAV = { stats: { audiobooks: 0 }, collections: [], featured: [] } as unknown as NavData
const VIEWER = { username: 'ada', role: 'member' as const }

const main = page.getByRole('navigation', { name: 'Main' })

describe('SidebarContent', () => {
  it('shows Notes after Highlights to a signed-in reader, and marks it on a note', async () => {
    await mountAt('/account/notes/new', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = main
      .getByRole('link')
      .elements()
      .map((link) => link.textContent)
    expect(names.indexOf('Notes')).toBe(names.indexOf('Highlights') + 1)
    const notes = main.getByRole('link', { name: 'Notes' })
    await expect.element(notes).toHaveAttribute('href', '/account/notes')
    await expect.element(notes).toHaveAttribute('aria-current', 'page')
  })

  it('shows Journal after Notes to a signed-in reader, and marks it on the Journal page', async () => {
    await mountAt('/account/journal', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = main
      .getByRole('link')
      .elements()
      .map((link) => link.textContent)
    expect(names.indexOf('Journal')).toBe(names.indexOf('Notes') + 1)
    const journal = main.getByRole('link', { name: 'Journal' })
    await expect.element(journal).toHaveAttribute('href', '/account/journal')
    await expect.element(journal).toHaveAttribute('aria-current', 'page')
  })

  it('shows Feed after Articles to a signed-in reader, and marks it on the Feed page', async () => {
    await mountAt('/account/feed', <SidebarContent nav={NAV} viewer={VIEWER} />, { viewer: VIEWER })
    const names = main
      .getByRole('link')
      .elements()
      .map((link) => link.textContent)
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
