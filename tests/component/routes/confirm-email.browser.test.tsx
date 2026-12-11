import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/confirm-email'
import type { ConfirmPage } from '~/server/email/actions'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute } from '../../support/client/router'

const server = vi.hoisted(() => ({
  getConfirmPage: vi.fn<(input: { data: { token?: string } }) => Promise<ConfirmPage>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/email/actions', () => ({ handleConfirmEmail: vi.fn() }))

function openConfirm(state: ConfirmPage, query = '?token=t1') {
  server.getConfirmPage.mockResolvedValue(state)
  return mountRoute(
    Route,
    '/confirm-email',
    { sourceUrl: null },
    { url: `/confirm-email${query}`, context: { viewer: null } },
  )
}

const alert = page.getByRole('alert')
const confirmButton = page.getByRole('button', { name: 'Confirm address' })

describe('the confirm-email page', () => {
  it('has no accessibility problems', async () => {
    await openConfirm({ state: 'ready', email: 'ada@example.com' })
    await expect.element(confirmButton).toBeVisible()
    await expectNoAxeViolations()
  })

  it('asks to confirm the address the link was sent to', async () => {
    await openConfirm({ state: 'ready', email: 'ada@example.com' })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Confirm your email address' })).toBeVisible()
    expect(server.getConfirmPage).toHaveBeenCalledWith({ data: { token: 't1' } })
    await expect
      .element(page.getByText(/^Use /))
      .toHaveTextContent('Use ada@example.com as your account’s email address?')
    await expect.element(confirmButton).toBeVisible()
    const form = new FormData(document.querySelector<HTMLFormElement>('form[action="/confirm-email"]') ?? undefined)
    expect(form.get('token')).toBe('t1')
  })

  it('asks a reader who is signed out to sign in, and come back to this link', async () => {
    await openConfirm({ state: 'signed-out' }, '?token=a%20b')
    await expect
      .element(
        page.getByText('Sign in to confirm this address. The link only works for the account that asked for it.'),
      )
      .toBeVisible()
    await expect
      .element(page.getByRole('link', { name: 'Sign in' }))
      .toHaveAttribute('href', '/login?next=%2Fconfirm-email%3Ftoken%3Da%20b')
    expect(confirmButton.query()).toBeNull()
  })

  it('says the link is another account’s', async () => {
    await openConfirm({ state: 'other-account' })
    await expect.element(alert).toHaveTextContent('This link is for a different account. Sign out, then open it again.')
  })

  it('says an old link is no good, with a way to send a new one', async () => {
    await openConfirm({ state: 'invalid' }, '')
    expect(server.getConfirmPage).toHaveBeenCalledWith({ data: { token: undefined } })
    await expect.element(alert).toHaveTextContent('This link has expired or was already used.')
    await expect
      .element(page.getByRole('link', { name: 'Send a new one from your account' }))
      .toHaveAttribute('href', '/account#email')
  })

  it('says email isn’t set up on this server', async () => {
    await openConfirm({ state: 'off' })
    await expect.element(alert).toHaveTextContent('Email isn’t set up on this server, so there is nothing to confirm.')
    expect(confirmButton.query()).toBeNull()
  })

  it('says confirming isn’t working', async () => {
    await openConfirm({ state: 'unavailable' })
    await expect.element(alert).toHaveTextContent('Confirming isn’t working right now. Try again in a few minutes.')
  })
})

const CONFIRM_STATES: [state: string, answer: ConfirmPage][] = [
  ['ready', { state: 'ready', email: 'ádá@éxámƥļé.çóm' }],
  ['email off', { state: 'off' }],
  ['unavailable', { state: 'unavailable' }],
  ['a dead link', { state: 'invalid' }],
  ['signed out', { state: 'signed-out' }],
  ['another account', { state: 'other-account' }],
]

describe('the confirm-email page’s text', () => {
  it.each(CONFIRM_STATES)('reads in English as it did before translation: %s', async (_state, answer) => {
    const router = await openConfirm(answer)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })
})

describe('the confirm-email page in the pseudo-locale', () => {
  it.each(CONFIRM_STATES)('leaves no English: %s', async (_state, answer) => {
    server.getConfirmPage.mockResolvedValue(answer)
    const router = await mountRoute(
      Route,
      '/confirm-email',
      { sourceUrl: null },
      { url: '/confirm-email?token=t1', context: { viewer: null, locale: 'en-XA' } },
    )
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
