import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/users/index'
import type { AdminUserView, InviteView } from '~/shared/admin/users'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'

/** What getUsersPage sends: every account, the open invites, sign-up's mode and what the viewer may change. */
type UsersAnswer = Awaited<ReturnType<typeof import('~/server/account-functions').getUsersPage>>

const server = vi.hoisted(() => ({ getUsersPage: vi.fn<() => Promise<UsersAnswer>>() }))
vi.mock('~/server/account-functions', () => server)
/**
 * The row menu borrows the player's menu styles, and the player module brings the browser's read aloud, whose server
 * functions can't load in a browser test.
 */
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({ browserReadAloud: () => () => null }))

const user = (username: string, change: Partial<AdminUserView> = {}): AdminUserView => ({
  username,
  role: 'member',
  status: 'active',
  lockedUntil: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  lastActiveAt: null,
  sessions: 0,
  hasKey: false,
  email: 'none',
  you: false,
  ...change,
})

const OPEN_INVITE: InviteView = {
  id: '0b9d6c2e-3f5a-4c1d-9e8b-7a6f5e4d3c2b',
  note: 'For Ben',
  by: 'boss',
  createdAt: '2026-11-02T00:00:00.000Z',
  expiresAt: '2026-11-09T00:00:00.000Z',
}

const USERS = [user('ada'), user('boss', { role: 'admin' }), user('reader', { role: 'auditor' })]

function openUsers(answer: Partial<UsersAnswer>, context: TestRouteContext) {
  server.getUsersPage.mockResolvedValue({
    users: USERS,
    invites: [],
    signup: 'invite',
    manage: { users: true, invites: true },
    ...answer,
  })
  return mountRoute(Route, '/account/users/', { sourceUrl: null }, { context })
}

/** The wide screen's table rows: tests run without the app's CSS, so the phone's cards are on the page too. */
const rows = () =>
  page
    .getByTestId('user')
    .elements()
    .filter((row) => row.tagName === 'TR')
const menusIn = (row: Element) => row.querySelectorAll('[data-testid="user-actions"]').length
const tabs = () =>
  page
    .getByTestId('account-tab')
    .elements()
    .map((tab) => tab.getAttribute('data-key'))

describe('the Users page', () => {
  it('gives an admin every control, and the roles by name', async () => {
    await openUsers(
      { users: USERS.map((u) => (u.username === 'boss' ? { ...u, you: true } : u)), invites: [OPEN_INVITE] },
      { viewer: { username: 'boss', role: 'admin' } },
    )
    await expect.element(page.getByTestId('users-add')).toBeVisible()
    expect(document.querySelector('main noscript')).not.toBeNull()
    expect(rows().map((row) => row.querySelector('td')?.textContent)).toEqual(['Member', 'Admin', 'Auditor'])
    expect(rows().map(menusIn)).toEqual([1, 0, 1])
    await expect.element(page.getByText('For Ben')).toBeVisible()
    expect(tabs()).toContain('users')
  })

  it('shows an auditor every account, with nothing to change one and no invites', async () => {
    await openUsers(
      {
        users: USERS.map((u) => (u.username === 'reader' ? { ...u, you: true } : u)),
        manage: { users: false, invites: false },
      },
      { viewer: { username: 'reader', role: 'auditor' } },
    )
    await expect.element(page.getByTestId('users-title')).toBeVisible()
    expect(rows()).toHaveLength(3)
    await expect.element(page.getByText(/you can look at every account here, but not change one/i)).toBeVisible()
    await expect.element(page.getByTestId('users-add')).not.toBeInTheDocument()
    expect(document.querySelector('main noscript')).toBeNull()
    expect(page.getByTestId('user-actions').elements()).toHaveLength(0)
    await expect.element(page.getByRole('region', { name: 'Invites' })).not.toBeInTheDocument()
    expect(tabs()).toContain('users')
    await expectNoAxeViolations()
  })

  it('links to the Activity page, which links back to each account’s row', async () => {
    await openUsers({ manage: { users: false, invites: false } }, { viewer: { username: 'reader', role: 'auditor' } })
    await expect
      .element(page.getByTestId('users-activity').getByRole('link', { name: 'Activity page' }))
      .toHaveAttribute('href', '/account/activity')
    expect(rows().map((row) => row.id)).toEqual(['user-ada', 'user-boss', 'user-reader'])
  })

  it('has no Users tab for a member', async () => {
    await openUsers({}, { viewer: { username: 'ada', role: 'member' } })
    expect(tabs()).not.toContain('users')
  })
})
