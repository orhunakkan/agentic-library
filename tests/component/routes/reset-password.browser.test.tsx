import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/reset-password'
import type { ResetPage } from '~/server/email/actions'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute } from '../../support/client/router'

const server = vi.hoisted(() => ({
  getResetPage: vi.fn<(input: { data: { token?: string } }) => Promise<ResetPage>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/email/actions', () => ({ handleResetPassword: vi.fn() }))

function openReset(state: ResetPage, query = '?token=t1', locale: 'en' | 'en-XA' = 'en') {
  server.getResetPage.mockResolvedValue(state)
  return mountRoute(
    Route,
    '/reset-password',
    { sourceUrl: null },
    { url: `/reset-password${query}`, context: { viewer: null, locale } },
  )
}

const READY: ResetPage = { state: 'ready', username: 'ada', twoStep: false }
const alert = page.getByRole('alert')
const newPassword = page.getByLabelText('New password')
const confirm = page.getByLabelText('Confirm new password')

describe('the reset-password page', () => {
  it('has no accessibility problems', async () => {
    await openReset(READY)
    await expect.element(newPassword).toBeVisible()
    await expectNoAxeViolations()
  })

  it('asks for a new password twice for the account the link is for', async () => {
    await openReset(READY)
    await expect.element(page.getByRole('heading', { level: 1, name: 'Choose a new password' })).toBeVisible()
    expect(server.getResetPage).toHaveBeenCalledWith({ data: { token: 't1' } })
    await expect
      .element(page.getByText(/^For the account/))
      .toHaveTextContent('For the account ada. Changing it signs you out everywhere.')
    await expect.element(newPassword).toHaveAccessibleDescription('15 to 256 characters.')
    await expect.element(confirm).toHaveAttribute('type', 'password')
    await expect.element(page.getByRole('button', { name: 'Change password' })).toBeVisible()
    const form = new FormData(document.querySelector<HTMLFormElement>('form[action="/reset-password"]') ?? undefined)
    expect(form.get('token')).toBe('t1')
    expect(form.get('username')).toBe('ada')
    expect(alert.query()).toBeNull()
  })

  it('says the two-step code will still be asked for, when it is on', async () => {
    await openReset({ ...READY, twoStep: true })
    await expect
      .element(page.getByTestId('reset-password-two-step'))
      .toHaveTextContent(
        'Two-step sign-in stays on: you’ll still need a code from your authenticator app, or a recovery code, to sign in.',
      )
  })

  it('marks both fields when the passwords didn’t match', async () => {
    await openReset(READY, '?token=t1&error=mismatch')
    await expect.element(alert).toHaveTextContent('The new passwords don’t match.')
    await expect.element(newPassword).toHaveAttribute('aria-invalid', 'true')
    await expect.element(confirm).toHaveAttribute('aria-invalid', 'true')
    await expect.element(confirm).toHaveAccessibleDescription('The new passwords don’t match.')
  })

  it('says why a new password was refused, marking only the first field', async () => {
    await openReset(READY, '?token=t1&error=policy&reason=short')
    await expect.element(alert).toHaveTextContent('Use at least 15 characters.')
    await expect.element(newPassword).toHaveAttribute('aria-invalid', 'true')
    await expect.element(newPassword).toHaveAccessibleDescription('15 to 256 characters. Use at least 15 characters.')
    await expect.element(confirm).not.toHaveAttribute('aria-invalid')
  })

  it('says reset isn’t working after a form was refused, keeping the form', async () => {
    await openReset(READY, '?token=t1&error=unavailable')
    await expect.element(alert).toHaveTextContent('Password reset isn’t working right now. Try again in a few minutes.')
    await expect.element(newPassword).not.toHaveAttribute('aria-invalid')
  })

  it('says reset by email isn’t set up on this server', async () => {
    await openReset({ state: 'off' })
    await expect
      .element(alert)
      .toHaveTextContent(
        'Password reset by email isn’t set up on this server. Ask the site’s owner to reset your password.',
      )
    expect(newPassword.query()).toBeNull()
  })

  it('says reset isn’t working', async () => {
    await openReset({ state: 'unavailable' })
    await expect.element(alert).toHaveTextContent('Password reset isn’t working right now. Try again in a few minutes.')
    expect(newPassword.query()).toBeNull()
  })

  it('says an old link is no good, with a way to ask for a new one', async () => {
    await openReset({ state: 'invalid' }, '')
    expect(server.getResetPage).toHaveBeenCalledWith({ data: { token: undefined } })
    await expect.element(alert).toHaveTextContent('This link has expired or was already used.')
    await expect
      .element(page.getByRole('link', { name: 'Ask for a new one' }))
      .toHaveAttribute('href', '/forgot-password')
  })
})

/** A reader's name stays as it is in every language, so it's accented here. */
const ACCENTED: ResetPage = { state: 'ready', username: 'émïlé', twoStep: false }

/** Every state the page shows, for its text in English and in the pseudo-locale. */
const STATES: [string, ResetPage, string][] = [
  ['without mail', { state: 'off' }, ''],
  ['unavailable', { state: 'unavailable' }, ''],
  ['with a dead link', { state: 'invalid' }, ''],
  ['asking for a new password', ACCENTED, '?token=t1'],
  ['with two-step sign-in on', { ...ACCENTED, twoStep: true }, '?token=t1'],
  ['after the passwords differed', ACCENTED, '?token=t1&error=mismatch'],
  ['after the reset failed', ACCENTED, '?token=t1&error=unavailable'],
  ...['', 'short', 'long', 'username'].map((reason): [string, ResetPage, string] => [
    `after a refused password ${reason}`,
    ACCENTED,
    `?token=t1&error=policy&reason=${reason}`,
  ]),
]

describe('the reset-password page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, state, query) => {
    const router = await openReset(state, query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, state, query) => {
    const router = await openReset(state, query, 'en-XA')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
