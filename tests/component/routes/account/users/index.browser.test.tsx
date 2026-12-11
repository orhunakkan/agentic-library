import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/users/index'
import type { AdminUserView, InviteView } from '~/shared/admin/users'
import { formatShortDate } from '~/shared/i18n/intl-format'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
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

/**
 * The accounts and invites the text tests show. The usernames and notes are accented, so data never reads as English
 * left untranslated in the pseudo-locale. Between them they hold every status, role, email state and session count.
 */
const TEXT_USERS = [
  user('ādā', { sessions: 2, hasKey: true, email: 'confirmed', lastActiveAt: '2026-12-10T09:30:00.000Z' }),
  user('bōss', { role: 'admin', you: true, sessions: 1, email: 'bounced', lastActiveAt: '2026-12-10T08:00:00.000Z' }),
  user('dōrā', { status: 'disabled' }),
  user('rēadēr', { role: 'auditor', status: 'locked', lockedUntil: '2026-12-10T10:00:00.000Z', sessions: 3 }),
]
const TEXT_INVITES: InviteView[] = [
  { ...OPEN_INVITE, note: 'Fōr Bēn', by: 'bōss' },
  { ...OPEN_INVITE, id: '1c8e7d3f-4a6b-4d2e-8f9a-8b7a6f5e4d3c', note: null, by: null },
]
const ADMIN_VIEWER: TestRouteContext = { viewer: { username: 'bōss', role: 'admin' } }
const AUDITOR_VIEWER: TestRouteContext = { viewer: { username: 'rēadēr', role: 'auditor' } }

/** An answer from a user or invite endpoint, as `src/server/admin/actions.ts` and `invites.ts` send it. */
const answer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The endpoints answer each request with `body`, at `status`. */
const answerWith = (status: number, body: Record<string, unknown>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer(status, body))

/** The element with `key` among those `testId` marks that a reader can see, as a locator to act on. */
function visibleKeyed(testId: string, key: string) {
  const element = page
    .getByTestId(testId)
    .elements()
    .find((found) => found.getAttribute('data-key') === key && found.checkVisibility())
  if (!element) throw new Error(`No visible ${testId} for ${key}`)
  return page.elementLocator(element)
}

/** Opens the row menu of `username`'s account, on whichever of the table or the cards is showing. */
async function openMenu(username: string) {
  await visibleKeyed('user-actions', username).click()
  await expect.element(page.getByRole('menu')).toBeVisible()
}

/** Opens `username`'s row menu and chooses `action` in it. */
async function chooseAction(username: string, action: string) {
  await openMenu(username)
  await visibleKeyed('user-action', action).click()
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull()
}

const dialog = () => page.getByRole('dialog')

const WIDE = [1280, 800] as const
const PHONE = [390, 844] as const

const AUDITOR_ANSWER: Partial<UsersAnswer> = {
  users: TEXT_USERS.map((u) => ({ ...u, you: u.username === 'rēadēr' })),
  invites: [],
  manage: { users: false, invites: false },
}

/** Opens the Users page at a screen size, as the admin, or as the auditor when `change` says they may manage nothing. */
async function showUsers(
  context: TestRouteContext,
  [w, h]: readonly [number, number],
  change: Partial<UsersAnswer> = {},
): Promise<AnyRouter> {
  await page.viewport(w, h)
  const viewer = change.manage?.users === false ? AUDITOR_VIEWER : ADMIN_VIEWER
  const router = await openUsers({ users: TEXT_USERS, invites: TEXT_INVITES, ...change }, { ...viewer, ...context })
  await expect.element(page.getByTestId('users-title')).toBeVisible()
  return router
}

/** Opens the page as the admin on a wide screen, then takes `steps` there. */
async function adminThen(context: TestRouteContext, steps: () => Promise<void>): Promise<AnyRouter> {
  const router = await showUsers(context, WIDE)
  await steps()
  return router
}

/**
 * Every state of the Users page, each reached as a reader reaches it: the list as an admin and an auditor, on a wide
 * screen and a phone, the invites' states, the row menu, each dialog and the notices after a change.
 */
const USERS_STATES: [string, (context: TestRouteContext) => Promise<AnyRouter>][] = [
  ['an admin, on a wide screen', (context) => showUsers(context, WIDE)],
  ['an admin, on a phone', (context) => showUsers(context, PHONE)],
  ['an auditor, on a wide screen', (context) => showUsers(context, WIDE, AUDITOR_ANSWER)],
  ['an auditor, on a phone', (context) => showUsers(context, PHONE, AUDITOR_ANSWER)],
  ['sign-up turned off', (context) => showUsers(context, WIDE, { signup: 'off' })],
  ['no open invites', (context) => showUsers(context, WIDE, { invites: [] })],
  ['a row’s menu', (context) => adminThen(context, () => openMenu('rēadēr'))],
  [
    'adding a user',
    (context) =>
      adminThen(context, async () => {
        await page.getByTestId('users-add').click()
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'adding a user whose name is taken',
    (context) =>
      adminThen(context, async () => {
        answerWith(409, { error: 'taken' })
        await page.getByTestId('users-add').click()
        await page.getByTestId('add-user-username').fill('ādā')
        await page.getByTestId('add-user-confirm').click()
        await expect.element(page.getByTestId('users-dialog-error')).toBeVisible()
      }),
  ],
  [
    'disabling a user',
    (context) =>
      adminThen(context, async () => {
        await chooseAction('ādā', 'disable')
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'resetting a password',
    (context) =>
      adminThen(context, async () => {
        await chooseAction('ādā', 'reset-password')
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'a new password',
    (context) =>
      adminThen(context, async () => {
        answerWith(200, { user: TEXT_USERS[0], password: 'ūñgūēśśāblē-pāśśwōrd' })
        await chooseAction('ādā', 'reset-password')
        await page.getByTestId('user-action-confirm').click()
        await expect.element(page.getByTestId('user-password')).toBeVisible()
      }),
  ],
  [
    'deleting a user',
    (context) =>
      adminThen(context, async () => {
        await chooseAction('ādā', 'delete')
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'inviting someone',
    (context) =>
      adminThen(context, async () => {
        await page.getByTestId('invite-open').click()
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'an invite link',
    (context) =>
      adminThen(context, async () => {
        answerWith(201, {
          invite: { ...OPEN_INVITE, id: '2d9f8e4a-5b7c-4e3f-9a0b-9c8b7a6f5e4d', note: null, by: 'bōss' },
          link: 'https://ēxāmplē.ōrg/signup?invite=ābc',
        })
        await page.getByTestId('invite-open').click()
        await page.getByTestId('invite-confirm').click()
        await expect.element(page.getByTestId('invite-link')).toBeVisible()
      }),
  ],
  [
    'revoking an invite',
    (context) =>
      adminThen(context, async () => {
        await page.getByTestId('invite-revoke').first().click()
        await expect.element(dialog()).toBeVisible()
      }),
  ],
  [
    'a change made',
    (context) =>
      adminThen(context, async () => {
        answerWith(200, { user: { ...TEXT_USERS[3], status: 'active', lockedUntil: null } })
        await chooseAction('rēadēr', 'unlock')
        await expect.element(page.getByTestId('users-status')).toBeVisible()
      }),
  ],
  [
    'signed out during a change',
    (context) =>
      adminThen(context, async () => {
        answerWith(401, { error: 'signed_out' })
        await chooseAction('rēadēr', 'sign-out')
        await expect.element(page.getByTestId('users-sign-in')).toBeVisible()
      }),
  ],
]

/**
 * The page's text with each time the accounts' rows show written as its ISO timestamp. Those times are in the zone of
 * whoever renders them, which differs between machines; the account pages' own tests check how they're written.
 */
function usersText(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('[data-testid="user"] time'))
    time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('the Users page’s text', () => {
  it.each(USERS_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    const router = await show({})
    expect({ title: pageTitle(router), text: usersText() }).toMatchSnapshot()
  })

  it.each(USERS_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    const router = await show({ locale: 'en-XA' })
    expect(untranslatedWords([pageTitle(router), ...textWithoutTimes()], ['Folio'])).toEqual([])
  })

  it('writes an invite’s expiry in the page’s locale', async () => {
    await showUsers({ locale: 'en-XA' }, WIDE)
    await expect
      .element(page.getByTestId('invite').first().getByRole('time'))
      .toHaveTextContent(formatShortDate('en-XA', OPEN_INVITE.expiresAt))
  })

  it('writes a thousand sessions or more without grouping, as it did before translation', async () => {
    await showUsers({}, PHONE, { users: [user('ādā', { sessions: 1200 })] })
    expect(
      page
        .getByTestId('user')
        .elements()
        .map((row) => row.textContent),
    ).toContainEqual(expect.stringContaining('1200 sessions'))
  })

  it('writes a September expiry in English as Sep, as it did before translation', async () => {
    await showUsers({}, WIDE, { invites: [{ ...OPEN_INVITE, expiresAt: '2026-09-05T00:00:00.000Z' }] })
    await expect.element(page.getByTestId('invite').first().getByRole('time')).toHaveTextContent('5 Sep 2026')
  })
})

/**
 * The page's text with every time written as its ISO timestamp. Intl writes a date in the page's locale with words of
 * its own, such as a month's name, which the pseudo-locale's catalogue doesn't accent.
 */
function textWithoutTimes(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
  return visibleText(document.body)
}
