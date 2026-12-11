import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/signup'
import type { SignupPage } from '~/server/signup/actions'
import type { SignupMode } from '~/shared/signup/signup'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute } from '../../support/client/router'

const server = vi.hoisted(() => ({
  getSignupPage: vi.fn<(input: { data: { token?: string } }) => Promise<SignupPage>>(),
  getSignInAvailable: vi.fn<() => Promise<{ signIn: boolean; mail: boolean; signup: SignupMode }>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/signup/actions', () => ({ handleSignup: vi.fn() }))

function openSignup(state: SignupPage, query = '', signup: SignupMode = 'open', locale: 'en' | 'en-XA' = 'en') {
  server.getSignupPage.mockResolvedValue(state)
  server.getSignInAvailable.mockResolvedValue({ signIn: true, mail: true, signup })
  return mountRoute(
    Route,
    '/signup',
    { sourceUrl: null },
    { url: `/signup${query}`, context: { viewer: null, locale } },
  )
}

const heading = page.getByRole('heading', { level: 1, name: 'Create an account' })
const alert = page.getByRole('alert')
const emailField = page.getByRole('textbox', { name: 'Email address' })
const usernameField = page.getByRole('textbox', { name: 'Username' })
const passwordField = page.getByLabelText('Password', { exact: true })
const confirmField = page.getByLabelText('Confirm password')
const signIn = page.getByRole('link', { name: 'Sign in' })

describe('the sign-up page, asking for a link', () => {
  it('asks for an email address, with what Folio keeps and links to the terms', async () => {
    await openSignup({ state: 'request' })
    await expect.element(heading).toBeVisible()
    expect(server.getSignupPage).toHaveBeenCalledWith({ data: { token: undefined } })
    await expect.element(page.getByText(/^Reading and listening need no account\./)).toBeVisible()
    await expect.element(emailField).toHaveAttribute('type', 'email')
    await expect.element(emailField).toHaveAccessibleDescription(/^Folio mails you a link to finish signing up\./)
    await expect.element(page.getByRole('button', { name: 'Send sign-up link' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    await expect.element(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
    await expect.element(signIn).toHaveAttribute('href', '/login')
    /** The trap for bots is hidden from people, so it has no role a reader meets. */
    expect(page.getByTestId('sign-up-website').element().closest('[hidden]')).not.toBeNull()
  })

  it('says the link was sent, with a way to use another address', async () => {
    await openSignup({ state: 'request' }, '?status=sent')
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent(
        'Check your inbox. If the address can receive mail, a link to finish signing up is on its way. It works for 24 hours.',
      )
    await expect.element(page.getByRole('link', { name: 'Use a different address' })).toHaveAttribute('href', '/signup')
    expect(emailField.query()).toBeNull()
  })

  it('marks the address field for an address that won’t do', async () => {
    await openSignup({ state: 'request' }, '?error=invalid')
    await expect.element(alert).toHaveTextContent('Enter an email address, like name@example.com.')
    await expect.element(emailField).toHaveAttribute('aria-invalid', 'true')
  })

  it('says too many requests came from this network, without marking the field', async () => {
    await openSignup({ state: 'request' }, '?error=limited')
    await expect.element(alert).toHaveTextContent('Too many sign-up requests from this network. Try again in an hour.')
    await expect.element(emailField).not.toHaveAttribute('aria-invalid')
    await expect
      .element(emailField)
      .toHaveAccessibleDescription(/Too many sign-up requests from this network\. Try again in an hour\./)
  })

  it('leaves out an error that belongs to the last step', async () => {
    await openSignup({ state: 'request' }, '?error=taken')
    await expect.element(emailField).toBeVisible()
    expect(alert.query()).toBeNull()
  })
})

describe('the sign-up page’s accessibility', () => {
  it('has no accessibility problems in the empty address form', async () => {
    await openSignup({ state: 'request' })
    await expect.element(emailField).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems in the address form showing an error', async () => {
    await openSignup({ state: 'request' }, '?error=invalid')
    await expect.element(alert).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems in the empty account form', async () => {
    await openSignup({ state: 'ready', kind: 'email', email: 'ada@example.com' }, '?token=t1')
    await expect.element(usernameField).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems in the account form showing an error', async () => {
    await openSignup({ state: 'ready', kind: 'invite', email: null }, '?token=t1&error=mismatch')
    await expect.element(alert).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('the sign-up page’s other states', () => {
  it('tells a reader who is signed in to sign out first', async () => {
    await openSignup({ state: 'signed-in', username: 'ada' })
    await expect
      .element(page.getByText(/^You’re signed in as/))
      .toHaveTextContent('You’re signed in as ada. Sign out first to create another account.')
    await expect.element(page.getByRole('link', { name: 'Your account' })).toHaveAttribute('href', '/account')
    expect(page.getByText(/^Reading and listening need no account\./).query()).toBeNull()
  })

  it('says sign-up is off on this server', async () => {
    await openSignup({ state: 'off' })
    await expect
      .element(page.getByText('Sign-up is closed on this server. Accounts are created by the site’s owner.'))
      .toBeVisible()
    await expect.element(signIn).toHaveAttribute('href', '/login')
    expect(emailField.query()).toBeNull()
  })

  it('says accounts are by invitation', async () => {
    await openSignup({ state: 'invite-only' })
    await expect.element(page.getByText(/^Accounts on Folio are by invitation\./)).toBeVisible()
    await expect.element(signIn).toBeVisible()
  })

  it('says sign-up closed while a link was open', async () => {
    await openSignup({ state: 'closed' }, '?token=t1')
    await expect
      .element(alert)
      .toHaveTextContent('Sign-up is closed on this server. Accounts are created by the site’s owner.')
    expect(server.getSignupPage).toHaveBeenCalledWith({ data: { token: 't1' } })
  })

  it('says sign-up isn’t working', async () => {
    await openSignup({ state: 'unavailable' })
    await expect.element(alert).toHaveTextContent('Sign-up isn’t working right now. Try again in a few minutes.')
  })

  it('offers a new link for an old one where anyone can sign up', async () => {
    await openSignup({ state: 'invalid' }, '?token=old', 'open')
    await expect.element(alert).toHaveTextContent('This link has expired or was already used.')
    await expect.element(page.getByRole('link', { name: 'Ask for a new one' })).toHaveAttribute('href', '/signup')
  })

  it('sends an old invite back to the site’s owner', async () => {
    await openSignup({ state: 'invalid' }, '?token=old', 'invite')
    await expect.element(page.getByText('Ask the site’s owner for a new invite.')).toBeVisible()
    expect(page.getByRole('link', { name: 'Ask for a new one' }).query()).toBeNull()
  })
})

describe('the sign-up page, finishing', () => {
  it('asks for a username and password for the address the link was sent to', async () => {
    await openSignup({ state: 'ready', kind: 'email', email: 'ada@example.com' }, '?token=t1')
    await expect.element(page.getByText(/^For ada@example\.com/)).toBeVisible()
    await expect
      .element(usernameField)
      .toHaveAccessibleDescription('3 to 32 characters: lowercase letters, digits, - and _. It can’t be changed later.')
    await expect.element(passwordField).toHaveAccessibleDescription('15 to 256 characters.')
    await expect.element(confirmField).toHaveAttribute('type', 'password')
    await expect.element(page.getByRole('button', { name: 'Create account' })).toBeVisible()
    const form = document.querySelector<HTMLFormElement>('form[action="/signup"]')
    expect(new FormData(form ?? undefined).get('token')).toBe('t1')
    expect(page.getByText(/^Reading and listening need no account\./).query()).toBeNull()
  })

  it('welcomes an invited reader, keeping the username they typed', async () => {
    await openSignup({ state: 'ready', kind: 'invite', email: null }, '?token=t1&error=taken&username=ada')
    await expect.element(page.getByText('You’ve been invited to Folio.')).toBeVisible()
    await expect.element(usernameField).toHaveValue('ada')
    await expect.element(alert).toHaveTextContent('That username isn’t available. Try another.')
    await expect.element(usernameField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(usernameField).toHaveAccessibleDescription(/That username isn’t available\. Try another\.$/)
    await expect.element(passwordField).not.toHaveAttribute('aria-invalid')
  })

  it('marks both password fields when they didn’t match', async () => {
    await openSignup({ state: 'ready', kind: 'invite', email: null }, '?token=t1&error=mismatch')
    await expect.element(passwordField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(confirmField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(confirmField).toHaveAccessibleDescription(alert.element().textContent ?? '')
    await expect.element(usernameField).not.toHaveAttribute('aria-invalid')
  })

  it('says why a password was refused, marking only the password', async () => {
    await openSignup({ state: 'ready', kind: 'invite', email: null }, '?token=t1&error=policy&reason=short')
    await expect.element(alert).toHaveTextContent('Use at least 15 characters.')
    await expect.element(passwordField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(confirmField).not.toHaveAttribute('aria-invalid')
  })

  it('leaves out an error that belongs to the first step', async () => {
    await openSignup({ state: 'ready', kind: 'invite', email: null }, '?token=t1&error=limited')
    await expect.element(usernameField).toBeVisible()
    expect(alert.query()).toBeNull()
  })
})

/** A reader's own address and name stay as they are in every language, so they're accented here. */
const READY: SignupPage = { state: 'ready', kind: 'email', email: 'émïlé@éxàmplé.org' }

/** Every state the page shows, for its text in English and in the pseudo-locale. */
const STATES: [string, SignupPage, string, SignupMode][] = [
  ['signed in', { state: 'signed-in', username: 'émïlé' }, '', 'open'],
  ['sign-up off', { state: 'off' }, '', 'off'],
  ['by invitation only', { state: 'invite-only' }, '', 'invite'],
  ['asking for a link', { state: 'request' }, '', 'open'],
  ['after the link was sent', { state: 'request' }, '?status=sent', 'open'],
  ...['invalid', 'limited', 'busy', 'unavailable'].map((error): [string, SignupPage, string, SignupMode] => [
    `asking for a link after the error ${error}`,
    { state: 'request' },
    `?error=${error}`,
    'open',
  ]),
  ['closed', { state: 'closed' }, '', 'invite'],
  ['unavailable', { state: 'unavailable' }, '', 'open'],
  ['with a dead link, sign-up open', { state: 'invalid' }, '', 'open'],
  ['with a dead link, by invitation', { state: 'invalid' }, '', 'invite'],
  ['finishing from an email', READY, '', 'open'],
  ['finishing from an invite', { state: 'ready', kind: 'invite', email: null }, '', 'invite'],
  ...['username', 'taken', 'mismatch', 'unavailable'].map((error): [string, SignupPage, string, SignupMode] => [
    `finishing after the error ${error}`,
    READY,
    `?error=${error}`,
    'open',
  ]),
  ...['', 'short', 'long', 'username'].map((reason): [string, SignupPage, string, SignupMode] => [
    `finishing after a refused password ${reason}`,
    READY,
    `?error=policy&reason=${reason}`,
    'open',
  ]),
]

describe('the sign-up page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, state, query, mode) => {
    const router = await openSignup(state, query, mode)
    await expect.element(heading).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state, query, mode) => {
    const router = await openSignup(state, query, mode, 'en-XA')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    /** `org` ends the reader's own address, which is data, not text to translate. */
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio', 'org'])).toEqual([])
  })
})
