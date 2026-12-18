import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ACCOUNT_ERRORS, ACCOUNT_STATUSES } from '~/client/features/account/account-messages'
import { Route } from '~/routes/account/index'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { privateAudiobook } from '../../../fixtures/private-books'
import { clearAudioCopies, keepAudioCopy } from '../../../support/client/audio-copies'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { pageText, shownText } from '../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** What getAccountPage sends: the reader, their email, passkeys, sessions, access tokens and storage. */
type AccountAnswer = Awaited<ReturnType<typeof import('~/server/account-functions').getAccountPage>>

const server = vi.hoisted(() => ({ getAccountPage: vi.fn<() => Promise<AccountAnswer>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/account-actions', () => ({ handleAccount: vi.fn() }))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

const THIS_DEVICE = {
  current: true,
  browser: 'Chrome',
  os: 'Linux',
  ip: '203.0.113.7',
  createdAt: '2026-03-01T09:00:00Z',
  lastSeenAt: '2026-03-14T12:00:00Z',
}
const PHONE = {
  ...THIS_DEVICE,
  current: false,
  browser: 'Safari',
  os: 'iPhone',
  ip: null,
  createdAt: '2026-02-01T09:00:00Z',
}

const ACCOUNT: AccountAnswer = {
  username: 'ada',
  role: 'member',
  hasPassword: true,
  language: { locale: null, choices: [{ locale: 'en', name: 'English' }], report: null },
  confirmed: false,
  email: { confirmed: null, bounced: false, pending: null },
  twoStep: { since: null, recoveryCodesLeft: 0 },
  passkeys: [],
  passkeyMax: 10,
  sso: null,
  sessions: [THIS_DEVICE],
  accessTokens: [],
  apps: { url: 'https://folio.example/api/mcp', connected: [] },
  opds: { url: 'https://folio.example/opds', syncUrl: 'https://folio.example/koreader', keys: [] },
  storage: {
    bookCount: 2,
    articleCount: 0,
    audioBytes: 0,
    pictureBytes: 0,
    audiobooks: false,
    limits: DEFAULT_LIMITS,
  },
}

const LINKED_SSO = {
  name: 'Keycloak',
  identity: { email: null, createdAt: '2026-03-01T09:00:00Z', lastUsedAt: '2026-03-14T12:00:00Z' },
}

const CONFIRMED = { email: 'ada@example.com', verifiedAt: '2026-03-10T08:00:00Z' }

function openAccount(query = '', account: Partial<AccountAnswer> = {}, context: TestRouteContext = SIGNED_IN) {
  server.getAccountPage.mockResolvedValue({ ...ACCOUNT, ...account })
  return mountRoute(Route, '/account/', { sourceUrl: null }, { url: `/account${query}`, context })
}

const section = (name: string) => page.getByRole('region', { name, exact: true })
const email = section('Email')
const password = section('Change password')
const sessions = section('Sessions')
const deleteSection = section('Delete account')
/** The page's own notices sit above its first section. */
const main = page.getByRole('main')

describe('the account page', () => {
  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await openAccount('', {}, { viewer: null })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account' })
    expect(server.getAccountPage).not.toHaveBeenCalled()
  })

  it('shows the reader’s name and role, their sessions, and their data', async () => {
    await openAccount()
    await expect.element(page.getByRole('heading', { level: 1, name: 'ada' })).toBeVisible()
    const profile = section('Profile')
    await expect.element(profile.getByRole('definition').nth(0)).toHaveTextContent('ada')
    await expect.element(profile.getByRole('definition').nth(1)).toHaveTextContent('Member')
    await expect.element(sessions.getByText(/^Chrome on Linux/)).toBeVisible()
    await expect.element(sessions.getByText('This device')).toBeVisible()
    await expect.element(sessions.getByText(/· 203\.0\.113\.7$/)).toBeVisible()
    expect(sessions.getByRole('button', { name: 'Sign out everywhere else' }).query()).toBeNull()
    await expect.element(main.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
    await expect
      .element(section('Your data').getByRole('link', { name: 'Download your data' }))
      .toHaveAttribute('href', '/account/export')
    await expect
      .element(section('Your data').getByRole('link', { name: 'Highlights' }))
      .toHaveAttribute('href', '/account/highlights')
    await expect
      .element(section('Your data'))
      .toMatchTextContent(
        'Your books’ text, pictures and audio aren’t in this file: download each book as an EPUB, and each audiobook’s files, from its page.',
      )
    await expect.element(section('Your data')).not.toMatchTextContent('you have the files you imported')
    await expect.element(section('Storage')).toBeVisible()
    await expect.element(section('Passkeys')).toBeVisible()
    await expect.element(section('Access tokens')).toBeVisible()
  })

  it('offers the language choice right after Profile, with the saved choice selected, and says when it’s saved', async () => {
    await openAccount('?status=language-saved', {
      language: { locale: 'en', choices: [{ locale: 'en', name: 'English' }], report: null },
    })
    await expect.element(section('Language').getByRole('combobox', { name: 'Language' })).toHaveValue('en')
    await expect.element(page.getByTestId('account-saved')).toHaveTextContent('Language saved.')
    const order = [...document.querySelectorAll('section')].map((s) => s.id)
    expect(order.indexOf('language')).toBe(order.indexOf('profile') + 1)
  })

  it('names an admin’s role', async () => {
    await openAccount('', { role: 'admin' })
    await expect.element(section('Profile').getByRole('definition').nth(1)).toHaveTextContent('Admin')
  })

  it('offers to sign out the other sessions when there are some', async () => {
    await openAccount('', { sessions: [THIS_DEVICE, PHONE] })
    await expect.element(sessions.getByRole('listitem')).toHaveLength(2)
    await expect.element(sessions.getByText(/^Safari on iPhone/)).toBeVisible()
    await expect.element(sessions.getByRole('button', { name: 'Sign out everywhere else' })).toBeVisible()
  })

  it('has no single sign-on section while the server has none', async () => {
    await openAccount()
    await expect.element(section('Passkeys')).toBeVisible()
    expect(section('Single sign-on').query()).toBeNull()
  })

  it('has no two-step section for an account with no password, or a server without a KEK', async () => {
    await openAccount('', { twoStep: null })
    await expect.element(section('Passkeys')).toBeVisible()
    expect(section('Two-step sign-in').query()).toBeNull()
  })

  it('says two-step sign-in went wrong in its section, not at the top', async () => {
    await openAccount('?error=two-step-expired')
    await expect.element(section('Two-step sign-in').getByRole('alert')).toBeVisible()
    expect(page.getByTestId('account-error').query()).toBeNull()
  })

  it('shows single sign-on after Two-step sign-in and before Sessions, with its own notices', async () => {
    await openAccount('?status=sso-linked', {
      sso: { name: 'Authentik', identity: { email: null, createdAt: '2026-11-01T10:00:00Z', lastUsedAt: null } },
    })
    const sso = section('Single sign-on')
    await expect
      .element(sso.getByTestId('account-sso-status'))
      .toHaveTextContent('Single sign-on is linked. You can sign in with it now.')
    expect(main.getByTestId('account-saved').query()).toBeNull()
    const order = [...document.querySelectorAll('section')].map((s) => s.id)
    expect(order.indexOf('two-step')).toBe(order.indexOf('passkeys') + 1)
    expect(order.indexOf('sso')).toBe(order.indexOf('two-step') + 1)
    expect(order.indexOf('sessions')).toBe(order.indexOf('sso') + 1)
  })

  it('lists what this device keeps offline right after Storage, once a download is kept', async () => {
    await keepAudioCopy(privateAudiobook({ files: [{ n: 1, bytes: 4096, mediaType: 'audio/mp4' }], audioBytes: 4096 }))
    onTestFinished(clearAudioCopies)
    await openAccount()
    await expect.element(section('On this device').getByText('The Waves')).toBeVisible()
    const order = [...document.querySelectorAll('section')].map((s) => s.id)
    expect(order.indexOf('device')).toBe(order.indexOf('storage') + 1)
  })

  it('has no accessibility problems with an email, a passkey, single sign-on, sessions, a token and an e-reader key', async () => {
    await openAccount('', {
      email: { confirmed: CONFIRMED, bounced: false, pending: null },
      passkeys: [
        {
          id: '2b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
          name: 'Laptop',
          createdAt: '2026-03-01T09:00:00Z',
          lastUsedAt: '2026-03-14T12:00:00Z',
          backedUp: true,
        },
      ],
      sso: LINKED_SSO,
      sessions: [THIS_DEVICE, PHONE],
      accessTokens: [
        {
          id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
          name: 'Reader script',
          createdAt: '2026-03-01T09:00:00Z',
          lastUsedAt: null,
          expiresAt: '2026-03-31T09:00:00Z',
          current: false,
          scope: 'read',
        },
      ],
      opds: {
        url: 'https://folio.example/opds',
        syncUrl: 'https://folio.example/koreader',
        keys: [
          {
            id: '1b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
            name: 'Kobo',
            createdAt: '2026-11-01T09:00:00Z',
            lastUsedAt: null,
            sync: true,
          },
        ],
      },
    })
    await expect.element(page.getByRole('heading', { level: 1, name: 'ada' })).toBeVisible()
    await expect.element(section('E-readers (OPDS)').getByTestId('opds-key')).toBeVisible()
    await expect.element(section('Passkeys').getByText('Laptop')).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('the account page’s notices', () => {
  it('welcomes a new reader, and asks for an email address when they have none', async () => {
    await openAccount('?status=welcome')
    const welcome = main.getByRole('status').filter({ hasText: 'Welcome to Folio' })
    await expect
      .element(welcome)
      .toHaveTextContent(
        'Welcome to Folio, ada. Your account is ready. Add an email address below so you can reset a forgotten password.',
      )
    await expect
      .element(welcome.getByRole('link', { name: 'Add an email address below' }))
      .toHaveAttribute('href', '#email')
  })

  it('doesn’t ask for an address the reader has confirmed, or on a server with no email', async () => {
    await openAccount('?status=welcome', { email: { confirmed: CONFIRMED, bounced: false, pending: null } })
    await expect
      .element(main.getByRole('status').filter({ hasText: 'Welcome to Folio' }))
      .toHaveTextContent('Welcome to Folio, ada. Your account is ready.')
    document.body.replaceChildren()
    await openAccount('?status=welcome', { email: null })
    await expect.element(main.getByText('Welcome to Folio,', { exact: false })).toBeVisible()
    expect(main.getByRole('link', { name: 'Add an email address below' }).query()).toBeNull()
  })

  it('says what was saved', async () => {
    await openAccount('?status=password-changed')
    await expect
      .element(page.getByTestId('account-saved'))
      .toHaveTextContent('Password changed. Every other session has been signed out.')
    await expect.element(page.getByTestId('account-saved')).toHaveRole('status')
  })

  it('says a passkey was removed in the Passkeys section, not at the top', async () => {
    await openAccount('?status=passkey-removed')
    await expect.element(section('Passkeys').getByText('Passkey removed.')).toBeVisible()
    expect(page.getByTestId('account-saved').query()).toBeNull()
  })

  it('says a token was revoked in the Access tokens section', async () => {
    await openAccount('?status=token-revoked')
    await expect.element(section('Access tokens').getByRole('status')).toBeVisible()
    expect(page.getByTestId('account-saved').query()).toBeNull()
  })

  it('says what each access token may do', async () => {
    const token = {
      id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
      name: 'Reader script',
      createdAt: '2026-03-01T09:00:00Z',
      lastUsedAt: null,
      expiresAt: '2026-03-31T09:00:00Z',
      current: false,
    }
    await openAccount('', {
      accessTokens: [
        { ...token, scope: 'read' },
        { ...token, id: '1b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f', name: 'Shelf script', scope: 'write' },
      ],
    })
    const scopes = section('Access tokens').getByTestId('account-token-scope')
    await expect.element(scopes.nth(0)).toHaveTextContent('Read only')
    await expect.element(scopes.nth(1)).toHaveTextContent('Read and write')
  })

  it('offers to make a token in the Access tokens section', async () => {
    await openAccount()
    await expect.element(section('Access tokens').getByRole('button', { name: 'Make a token' })).toBeVisible()
  })

  it('has the Connected apps section after Access tokens, with the address and the reader’s apps', async () => {
    await openAccount('', {
      apps: {
        url: 'https://folio.example/api/mcp',
        connected: [
          {
            id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
            name: 'Claude',
            host: 'claude.ai',
            scope: 'read',
            connectedAt: '2026-12-16T09:00:00Z',
            lastUsedAt: null,
          },
        ],
      },
    })
    const apps = section('Connected apps')
    await expect.element(apps.getByTestId('connected-apps-url')).toHaveTextContent('https://folio.example/api/mcp')
    await expect.element(apps.getByTestId('connected-app')).toMatchTextContent(/claude\.ai/)
    const ids = [...document.querySelectorAll('section[id]')].map((element) => element.id)
    expect(ids.indexOf('connected-apps')).toBe(ids.indexOf('access-tokens') + 1)
  })

  it('says an app was disconnected in its section, not at the top', async () => {
    await openAccount('?status=app-disconnected')
    await expect.element(section('Connected apps').getByRole('status')).toHaveTextContent('App disconnected.')
    expect(page.getByTestId('account-saved').query()).toBeNull()
  })

  it('has the E-readers (OPDS) section after Connected apps, with the address and the reader’s keys', async () => {
    await openAccount('', {
      opds: {
        url: 'https://folio.example/opds',
        syncUrl: 'https://folio.example/koreader',
        keys: [
          {
            id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
            name: 'Kobo',
            createdAt: '2026-11-01T09:00:00Z',
            lastUsedAt: null,
            sync: true,
          },
        ],
      },
    })
    const readers = section('E-readers (OPDS)')
    await expect.element(readers).toBeVisible()
    expect(readers.element().id).toBe('e-readers')
    const ids = [...document.querySelectorAll('section[id]')].map((element) => element.id)
    expect(ids.indexOf('e-readers')).toBe(ids.indexOf('connected-apps') + 1)
    await expect.element(readers.getByTestId('opds-url')).toHaveTextContent('https://folio.example/opds')
    await expect.element(readers.getByTestId('opds-username')).toHaveTextContent('ada')
    await expect.element(readers.getByTestId('opds-key')).toMatchTextContent(/Kobo/)
  })

  it('says an e-reader key was revoked in its section, not at the top', async () => {
    await openAccount('?status=opds-key-revoked')
    await expect.element(section('E-readers (OPDS)').getByRole('status')).toHaveTextContent('E-reader key revoked.')
    expect(page.getByTestId('account-saved').query()).toBeNull()
  })

  it('shows an error no section owns at the top of the page', async () => {
    await openAccount('?error=unavailable')
    await expect
      .element(page.getByTestId('account-error'))
      .toHaveTextContent('Something went wrong. Try again in a few minutes.')
    await expect.element(page.getByTestId('account-error')).toHaveRole('alert')
    expect(password.getByRole('alert').query()).toBeNull()
  })
})

describe('the account page’s email section', () => {
  it('says the server can’t send mail, with no form', async () => {
    await openAccount('', { email: null })
    await expect.element(email.getByText(/^Email isn’t set up on this server/)).toBeVisible()
    expect(email.getByRole('textbox').query()).toBeNull()
  })

  it('asks for an address when the reader has none', async () => {
    await openAccount()
    await expect.element(email.getByText(/^Add an email address so you can reset your password/)).toBeVisible()
    await expect.element(email.getByRole('textbox', { name: 'Email address' })).toBeVisible()
    await expect.element(email.getByLabelText('Current password')).toHaveAttribute('type', 'password')
    await expect.element(email.getByRole('button', { name: 'Send confirmation link' })).toBeVisible()
    expect(email.getByRole('heading', { level: 3 }).query()).toBeNull()
  })

  it('shows a confirmed address, a form to change it and a way to remove it', async () => {
    await openAccount('', { email: { confirmed: CONFIRMED, bounced: false, pending: null } })
    await expect.element(email.getByRole('definition').nth(0)).toHaveTextContent('ada@example.com')
    /** The time of day is the browser's own zone's, so only the date is checked. */
    await expect
      .element(
        email
          .getByRole('definition')
          .nth(1)
          .getByText(/^10 Mar 2026, /),
      )
      .toBeVisible()
    await expect.element(email.getByRole('heading', { level: 3, name: 'Change address' })).toBeVisible()
    await expect
      .element(email.getByText('Your current address stays in use until you confirm the new one.'))
      .toBeVisible()
    await expect.element(email.getByRole('button', { name: 'Remove address' })).toBeVisible()
  })

  it('shows an address waiting for confirmation, with Send it again and Cancel', async () => {
    await openAccount('', {
      email: { confirmed: null, bounced: false, pending: { email: 'ada@new.example', bounced: false } },
    })
    await expect
      .element(email.getByText(/^Waiting for confirmation:/))
      .toHaveTextContent(
        'Waiting for confirmation: ada@new.example. Open the link we sent within 24 hours, while signed in.',
      )
    await expect.element(email.getByRole('button', { name: 'Send it again' })).toBeVisible()
    await expect.element(email.getByRole('button', { name: 'Cancel' })).toBeVisible()
    await expect.element(email.getByRole('heading', { level: 3, name: 'Use a different address' })).toBeVisible()
    expect(email.getByRole('button', { name: 'Remove address' }).query()).toBeNull()
    expect(email.getByText(/^Add an email address so you can reset/).query()).toBeNull()
  })

  it('says mail bounced from an address, and offers no resend to it', async () => {
    await openAccount('', {
      email: { confirmed: CONFIRMED, bounced: true, pending: { email: 'ada@new.example', bounced: true } },
    })
    const bounced = email.getByRole('alert')
    await expect.element(bounced).toHaveLength(2)
    await expect.element(bounced.nth(0).getByText(/^Mail to ada@example\.com bounced/)).toBeVisible()
    await expect.element(bounced.nth(1).getByText(/^Mail to ada@new\.example bounced/)).toBeVisible()
    expect(email.getByRole('button', { name: 'Send it again' }).query()).toBeNull()
  })

  it('marks the address field for an address that won’t do', async () => {
    await openAccount('?error=email-invalid')
    const field = email.getByRole('textbox', { name: 'Email address' })
    await expect.element(field).toHaveAttribute('aria-invalid', 'true')
    await expect.element(field).toHaveAccessibleDescription('Enter an email address like name@example.com.')
    await expect.element(email.getByLabelText('Current password')).not.toHaveAttribute('aria-invalid')
  })

  it('marks the address field for the address already confirmed', async () => {
    await openAccount('?error=email-same', { email: { confirmed: CONFIRMED, bounced: false, pending: null } })
    const field = email.getByRole('textbox', { name: 'Email address' })
    await expect.element(field).toHaveAttribute('aria-invalid', 'true')
    await expect.element(field).toHaveAccessibleDescription('That’s already your confirmed address.')
  })

  it('marks the password field for a wrong password', async () => {
    await openAccount('?error=email-current')
    await expect.element(email.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(email.getByRole('textbox', { name: 'Email address' })).not.toHaveAttribute('aria-invalid')
    await expect.element(email.getByRole('alert')).toHaveTextContent('Your password is incorrect.')
  })

  it('says a sending limit without marking either field', async () => {
    await openAccount('?error=email-limit')
    await expect
      .element(email.getByRole('alert'))
      .toHaveTextContent('You’ve asked for 5 links in the last hour. Try again later.')
    await expect.element(email.getByRole('textbox', { name: 'Email address' })).not.toHaveAttribute('aria-invalid')
    expect(page.getByTestId('account-error').query()).toBeNull()
  })
})

describe('the account page’s password and delete sections', () => {
  it('asks for the current password, a new one twice, and says what changing it does', async () => {
    await openAccount()
    await expect.element(password.getByLabelText('Current password')).toBeVisible()
    await expect
      .element(password.getByLabelText('New password'))
      .toHaveAccessibleDescription('At least 15 characters. A few unrelated words make a good one.')
    await expect.element(password.getByLabelText('Repeat new password')).toBeVisible()
    await expect.element(password.getByText('Changing it signs out every other session.')).toBeVisible()
  })

  it('says an account with no password signs in with single sign-on only, with no form to change one', async () => {
    await openAccount('', { hasPassword: false })
    const passwordless = section('Password')
    await expect.element(passwordless.getByText('Signs in with single sign-on only.')).toBeVisible()
    expect(passwordless.getByLabelText('Current password').query()).toBeNull()
    expect(passwordless.getByLabelText('New password').query()).toBeNull()
    expect(password.query()).toBeNull()
  })

  it('asks an account with no password to confirm with single sign-on before it deletes itself', async () => {
    await openAccount('', { hasPassword: false, twoStep: null, sso: LINKED_SSO })
    const confirm = deleteSection.getByRole('button', { name: 'Confirm with Keycloak' })
    await expect.element(confirm).toBeVisible()
    const form = confirm.element().closest('form')
    expect(form?.getAttribute('action')).toBe('/oidc/start')
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'confirm', next: '/account#delete' })
    expect(deleteSection.getByLabelText('Current password').query()).toBeNull()
    expect(deleteSection.getByRole('button', { name: 'Delete my account' }).query()).toBeNull()
  })

  it('lets an account with no password, once confirmed, delete itself, change its email and set a password', async () => {
    await openAccount('', { hasPassword: false, twoStep: null, confirmed: true, sso: LINKED_SSO })
    await expect.element(deleteSection.getByRole('button', { name: 'Delete my account' })).toBeVisible()
    expect(deleteSection.getByLabelText('Current password').query()).toBeNull()
    await expect.element(email.getByRole('button', { name: 'Send confirmation link' })).toBeVisible()
    expect(email.getByLabelText('Current password').query()).toBeNull()
    const passwordless = section('Password')
    await expect.element(passwordless.getByLabelText('New password')).toBeVisible()
    await expect.element(passwordless.getByRole('button', { name: 'Set password' })).toBeVisible()
    expect(passwordless.getByLabelText('Current password').query()).toBeNull()
    expect(page.getByRole('button', { name: 'Confirm with Keycloak' }).query()).toBeNull()
  })

  it('asks an account with no password to confirm before it changes its email or sets a password', async () => {
    await openAccount('', { hasPassword: false, twoStep: null, sso: LINKED_SSO })
    await expect.element(email.getByRole('button', { name: 'Confirm with Keycloak' })).toBeVisible()
    expect(email.getByLabelText('Email address').query()).toBeNull()
    await expect.element(section('Password').getByRole('button', { name: 'Confirm with Keycloak' })).toBeVisible()
  })

  it('says to ask an admin when an account has no password and the server no single sign-on', async () => {
    await openAccount('', { hasPassword: false, twoStep: null, sso: null })
    await expect
      .element(
        deleteSection.getByText(
          'Your account has no password, and this server has no single sign-on now. Ask an admin to set a password.',
        ),
      )
      .toBeVisible()
    expect(deleteSection.getByRole('button').query()).toBeNull()
  })

  it('marks the current password when it was wrong', async () => {
    await openAccount('?error=current')
    const current = password.getByLabelText('Current password')
    await expect.element(current).toHaveAttribute('aria-invalid', 'true')
    await expect.element(current).toHaveAccessibleDescription('Your current password is incorrect.')
    await expect.element(password.getByLabelText('New password')).not.toHaveAttribute('aria-invalid')
  })

  it('marks both new fields when they didn’t match', async () => {
    await openAccount('?error=mismatch')
    await expect.element(password.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password.getByLabelText('Repeat new password')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password.getByLabelText('Current password')).not.toHaveAttribute('aria-invalid')
  })

  it('says why a new password was refused, marking only the new one', async () => {
    await openAccount('?error=policy&reason=short')
    await expect.element(password.getByRole('alert')).toHaveTextContent('Use at least 15 characters.')
    await expect.element(password.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password.getByLabelText('Repeat new password')).not.toHaveAttribute('aria-invalid')
  })

  it('marks the delete section’s password when it was wrong', async () => {
    await openAccount('?error=delete-current')
    const current = deleteSection.getByLabelText('Current password')
    await expect.element(current).toHaveAttribute('aria-invalid', 'true')
    await expect
      .element(current)
      .toHaveAccessibleDescription(deleteSection.getByRole('alert').element().textContent ?? '')
    expect(password.getByRole('alert').query()).toBeNull()
  })

  it('says the only admin can’t delete their account, without marking the password', async () => {
    await openAccount('?error=last-admin', { role: 'admin' })
    await expect
      .element(deleteSection.getByRole('alert'))
      .toHaveTextContent('You’re the only admin. Make someone else an admin on the Users page first.')
    await expect.element(deleteSection.getByLabelText('Current password')).not.toHaveAttribute('aria-invalid')
    await expect.element(deleteSection.getByRole('button', { name: 'Delete my account' })).toBeVisible()
  })
})

/** An account with every section filled, its names and addresses accented so no data reads as English. */
const FULL: Partial<AccountAnswer> = {
  username: 'ádá',
  role: 'admin',
  email: { confirmed: { email: 'ádá@éxámƥļé.çóm', verifiedAt: '2026-03-10T10:00:00Z' }, bounced: false, pending: null },
  passkeys: [
    {
      id: '2b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
      name: 'Ļáƥţóƥ',
      createdAt: '2026-03-01T10:00:00Z',
      lastUsedAt: '2026-03-14T12:00:00Z',
      backedUp: true,
    },
    {
      id: '3b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
      name: 'Ƥĥóñé',
      createdAt: '2026-04-01T10:00:00Z',
      lastUsedAt: null,
      backedUp: false,
    },
  ],
  twoStep: { since: '2026-12-15T10:00:00Z', recoveryCodesLeft: 9 },
  sso: {
    name: 'Ķéýçļóáķ',
    identity: { email: 'ádá@ŝŝó.éxámƥļé', createdAt: '2026-03-01T10:00:00Z', lastUsedAt: '2026-03-14T12:00:00Z' },
  },
  sessions: [
    { ...THIS_DEVICE, createdAt: '2026-03-01T10:00:00Z' },
    { ...PHONE, createdAt: '2026-02-01T10:00:00Z' },
  ],
  accessTokens: [
    {
      id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
      name: 'Ŝçŕíƥţ',
      createdAt: '2026-03-01T10:00:00Z',
      lastUsedAt: null,
      expiresAt: '2026-03-31T10:00:00Z',
      current: false,
      scope: 'read',
    },
    {
      id: '1b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
      name: 'Áĝéñţ',
      createdAt: '2026-03-02T10:00:00Z',
      lastUsedAt: '2026-03-05T10:00:00Z',
      expiresAt: '2026-04-01T10:00:00Z',
      current: false,
      scope: 'write',
    },
  ],
  apps: {
    url: 'https://ƒóļíó.éxámƥļé/api/mcp',
    connected: [
      {
        id: '5b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
        name: 'Áƥƥ',
        host: 'áƥƥ.éxámƥļé',
        scope: 'write',
        connectedAt: '2026-03-01T09:00:00Z',
        lastUsedAt: '2026-03-14T12:00:00Z',
      },
    ],
  },
  opds: {
    url: 'https://ƒóļíó.éxámƥļé/opds',
    syncUrl: 'https://ƒóļíó.éxámƥļé/koreader',
    keys: [
      {
        id: '4b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
        name: 'Ķóbó',
        createdAt: '2026-11-01T10:00:00Z',
        lastUsedAt: '2026-11-03T10:00:00Z',
        sync: true,
      },
      {
        id: '5b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
        name: 'Bóóẋ',
        createdAt: '2026-10-01T10:00:00Z',
        lastUsedAt: null,
        sync: false,
      },
    ],
  },
  storage: {
    bookCount: 26,
    articleCount: 1,
    audioBytes: 412 * 1024 * 1024,
    pictureBytes: 3 * 1024,
    audiobooks: true,
    limits: DEFAULT_LIMITS,
  },
  language: {
    locale: null,
    choices: [
      { locale: 'en', name: 'English' },
      { locale: 'en-XA', name: 'Ƥśéúđó' },
    ],
    report: 'https://github.com/example/folio/issues/new?template=translation.yml',
  },
}

/** Each state of the account page, as a query and what getAccountPage sends. */
const STATES: [state: string, query: string, account: Partial<AccountAnswer>, context?: TestRouteContext][] = [
  ['a new account', '?status=welcome', { username: 'ádá' }],
  ['every section filled, for an admin', '', FULL, { viewer: { username: 'ádá', role: 'admin' } }],
  ['single sign-on only, not confirmed', '', { ...FULL, hasPassword: false, twoStep: null, confirmed: false }],
  ['single sign-on only, confirmed', '', { ...FULL, hasPassword: false, twoStep: null, confirmed: true }],
  ['no password and no single sign-on', '', { ...FULL, hasPassword: false, twoStep: null, sso: null }],
  ['a server with no email', '?status=welcome', { ...FULL, email: null }],
  [
    'an address waiting for confirmation',
    '',
    { ...FULL, email: { confirmed: null, bounced: false, pending: { email: 'ńéŵ@éxámƥļé.çóm', bounced: false } } },
  ],
  [
    'addresses that bounced',
    '',
    {
      ...FULL,
      email: {
        confirmed: { email: 'ádá@éxámƥļé.çóm', verifiedAt: '2026-03-10T10:00:00Z' },
        bounced: true,
        pending: { email: 'ńéŵ@éxámƥļé.çóm', bounced: true },
      },
    },
  ],
  ['single sign-on not linked', '', { ...FULL, sso: { name: 'Ķéýçļóáķ', identity: null } }],
  [
    'single sign-on not linked, no password',
    '',
    { ...FULL, hasPassword: false, twoStep: null, confirmed: true, sso: { name: 'Ķéýçļóáķ', identity: null } },
  ],
  ['no passkeys, tokens or keys', '', { ...FULL, passkeys: [], accessTokens: [], opds: { ...ACCOUNT.opds, keys: [] } }],
]

/** Waits for the page, and for the Passkeys section, which learns in an effect whether the browser makes passkeys. */
async function settled() {
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect.poll(() => document.querySelector('#passkeys .border-t')?.childElementCount ?? 0).toBeGreaterThan(0)
}

/** The text of the page's notices, in its sections too. */
const noticeText = () =>
  [...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')].flatMap((notice) => shownText(notice))

describe('the account page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, query, account, context) => {
    const router = await openAccount(query, account, context)
    await settled()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(ACCOUNT_STATUSES)('says each status in English as before: %s', async (status) => {
    await openAccount(`?status=${status}`, FULL)
    await settled()
    expect(noticeText()).toMatchSnapshot()
  })

  it.each([
    ...ACCOUNT_ERRORS.map((error) => `?error=${error}`),
    '?error=policy&reason=short',
    '?error=policy&reason=long',
    '?error=policy&reason=username',
  ])('says each error in English as before: %s', async (query) => {
    await openAccount(query, FULL)
    await settled()
    expect(noticeText()).toMatchSnapshot()
  })
})

/**
 * Words that stay as they are in every language: the site's name, the browsers and systems a session names, the
 * language's own name, and the words of the server's addresses.
 */
const NAMES = [
  'Folio',
  'Chrome',
  'Linux',
  'Safari',
  'iPhone',
  'English',
  'https',
  'folio',
  'example',
  'api',
  'mcp',
  'opds',
  'koreader',
]

const PSEUDO = (role?: TestRouteContext) => ({
  ...role,
  viewer: role?.viewer ?? { username: 'ádá' },
  locale: 'en-XA' as const,
})

describe('the account page in the pseudo-locale', () => {
  it.each(STATES)('leaves no English: %s', async (_state, query, account, context) => {
    const router = await openAccount(query, account, PSEUDO(context))
    await settled()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], NAMES)).toEqual([])
  })

  it.each(ACCOUNT_STATUSES)('leaves no English in a status: %s', async (status) => {
    await openAccount(`?status=${status}`, FULL, PSEUDO())
    await settled()
    expect(untranslatedWords(noticeText(), NAMES)).toEqual([])
  })

  it.each([...ACCOUNT_ERRORS.map((error) => `?error=${error}`), '?error=policy&reason=long'])(
    'leaves no English in an error: %s',
    async (query) => {
      await openAccount(query, FULL, PSEUDO())
      await settled()
      expect(untranslatedWords(noticeText(), NAMES)).toEqual([])
    },
  )
})
