import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/forgot-password'
import type { SignupMode } from '~/shared/signup/signup'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute } from '../../support/client/router'

const server = vi.hoisted(() => ({
  getSignInAvailable: vi.fn<() => Promise<{ signIn: boolean; mail: boolean; signup: SignupMode }>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/email/actions', () => ({ handleForgotPassword: vi.fn() }))

function openForgot(query = '', mail = true, locale: 'en' | 'en-XA' = 'en') {
  server.getSignInAvailable.mockResolvedValue({ signIn: true, mail, signup: 'open' })
  return mountRoute(
    Route,
    '/forgot-password',
    { sourceUrl: null },
    { url: `/forgot-password${query}`, context: { viewer: null, locale } },
  )
}

const field = page.getByRole('textbox', { name: 'Username or email address' })
const alert = page.getByRole('alert')
const back = page.getByRole('link', { name: 'Back to sign in' })

describe('the forgot-password page', () => {
  it('has no accessibility problems', async () => {
    await openForgot()
    await expect.element(field).toBeVisible()
    await expectNoAxeViolations()
  })

  it('asks for a username or email address, with a way back to sign in', async () => {
    await openForgot()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeVisible()
    await expect.element(page.getByText(/^Enter your username or your account’s email address\./)).toBeVisible()
    await expect.element(field).toHaveAttribute('autocomplete', 'username')
    await expect.element(page.getByRole('button', { name: 'Send reset link' })).toBeVisible()
    await expect.element(back).toHaveAttribute('href', '/login')
    expect(alert.query()).toBeNull()
  })

  it('says a link is on its way, if the account has a confirmed address', async () => {
    await openForgot('?status=sent')
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent(
        'If that account has a confirmed email address, a link is on its way. It works once, for 30 minutes. Check your spam folder if it doesn’t arrive.',
      )
  })

  it('marks the field when it was left empty', async () => {
    await openForgot('?error=invalid')
    await expect.element(alert).toHaveTextContent('Enter your username or email address.')
    await expect.element(field).toHaveAttribute('aria-invalid', 'true')
    await expect.element(field).toHaveAccessibleDescription('Enter your username or email address.')
  })

  it('says too many requests came from this network, without marking the field', async () => {
    await openForgot('?error=limited')
    await expect.element(alert).toHaveTextContent('Too many reset requests from this network. Try again in an hour.')
    await expect.element(field).not.toHaveAttribute('aria-invalid')
  })

  it('says reset by email isn’t set up on this server, with no form', async () => {
    await openForgot('', false)
    await expect
      .element(alert)
      .toHaveTextContent(
        'Password reset by email isn’t set up on this server. Ask the site’s owner to reset your password.',
      )
    expect(field.query()).toBeNull()
    await expect.element(back).toBeVisible()
  })
})

/** Every state the page shows, for its text in English and in the pseudo-locale. */
const STATES: [string, string, boolean][] = [
  ['asking for an account', '', true],
  ['without mail', '', false],
  ['after the link was sent', '?status=sent', true],
  ...['invalid', 'limited', 'unavailable'].map((error): [string, string, boolean] => [
    `after the error ${error}`,
    `?error=${error}`,
    true,
  ]),
]

describe('the forgot-password page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, query, mail) => {
    const router = await openForgot(query, mail)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, query, mail) => {
    const router = await openForgot(query, mail, 'en-XA')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
