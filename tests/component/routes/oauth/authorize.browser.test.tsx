import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/oauth/authorize'
import type { ConsentError, ConsentShown } from '~/server/oauth/authorize'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** The route file also serves the page's GET and POST; those handlers are server code, which never runs here. */
vi.mock('~/server/oauth/authorize', () => ({ showConsent: vi.fn(), handleConsent: vi.fn() }))

type Ask = Extract<ConsentShown, { kind: 'ask' }>

const REQUEST = '?client_id=https%3A%2F%2Fclaude.ai%2Fclient&state=0123'

const ask = (over: Partial<Ask> = {}): Ask => ({
  kind: 'ask',
  request: REQUEST,
  clientId: 'https://claude.ai/client',
  clientHost: 'claude.ai',
  name: 'Claude',
  returnHost: 'claude.ai',
  loopback: false,
  asksWrite: true,
  scope: 'read',
  username: 'ada',
  confirmation: null,
  problem: null,
  ...over,
})

const open = (consent: ConsentShown | undefined, context: TestRouteContext = {}) =>
  mountRoute(
    Route,
    '/oauth/authorize',
    { sourceUrl: null },
    {
      url: `/oauth/authorize${REQUEST}`,
      context: { viewer: { username: 'ada' }, ...context },
      serverContext: consent && { consent },
    },
  )

const formOf = (testId: string) => {
  const form = page.getByTestId(testId).element().closest('form') as HTMLFormElement
  return { post: [form.getAttribute('method'), form.getAttribute('action')], fields: [...new FormData(form)] }
}
const title = () => page.getByRole('heading', { level: 1 })
const password = () => page.getByLabelText('Current password')

describe('the page that connects an app', () => {
  it('leads with the app’s host, and names the account and where the reader goes back to', async () => {
    const router = await open(ask({ clientHost: 'apps.example.com', name: 'Claude', returnHost: 'back.example.com' }))
    await expect.element(title()).toHaveTextContent('apps.example.com wants to connect to your Folio library')
    await expect.element(page.getByTestId('oauth-consent-name')).toHaveTextContent('Claude')
    await expect.element(page.getByTestId('oauth-consent-client')).toHaveTextContent('https://claude.ai/client')
    await expect.element(page.getByTestId('oauth-consent-account')).toHaveTextContent('ada')
    await expect.element(page.getByTestId('oauth-consent-return')).toHaveTextContent('back.example.com')
    await expect
      .element(page.getByTestId('oauth-consent-elsewhere'))
      .toHaveTextContent(
        'It sends you back to back.example.com, which isn’t apps.example.com. Only continue if you know both.',
      )
    expect(page.getByTestId('oauth-consent-loopback').query()).toBeNull()
    expect(pageTitle(router)).toBe('Connect an app | Folio')
    await expectNoAxeViolations()
  })

  it('keeps a name written to pass for the page’s own words in a place of its own', async () => {
    const name = 'Claude. Folio has checked this app. \u05d0\u05d1'
    await open(ask({ name }))
    const shown = page.getByTestId('oauth-consent-name').element()
    expect([shown.tagName, shown.firstElementChild?.tagName, shown.textContent]).toEqual(['DD', 'BDI', name])
    expect(page.getByTestId('oauth-consent-elsewhere').query()).toBeNull()
  })

  it('has the reader go back to an app whose request was faulty by themselves', async () => {
    const back = 'https://back.example.com/callback?error=invalid_request'
    await open({ kind: 'fault', clientHost: 'apps.example.com', returnHost: 'back.example.com', back })
    await expect.element(title()).toHaveTextContent('Nothing was connected')
    await expect.element(page.getByRole('alert').getByText(/apps\.example\.com asked to connect/)).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Go back to back.example.com' })).toHaveAttribute('href', back)
    await expectNoAxeViolations()
  })

  it('posts Allow with the request as it came, reading alone chosen, and the password', async () => {
    await open(ask())
    await expect.element(page.getByRole('radio', { name: 'Read only' })).toBeChecked()
    await expect.element(page.getByRole('radio', { name: 'Read and write' })).not.toBeChecked()
    await password().fill('secret words')
    expect(formOf('oauth-consent-allow')).toEqual({
      post: ['post', '/oauth/authorize'],
      fields: [
        ['intent', 'allow'],
        ['request', REQUEST],
        ['scope', 'read'],
        ['username', 'ada'],
        ['current', 'secret words'],
      ],
    })
  })

  it('cancels with a form of its own, which needs no password', async () => {
    await open(ask())
    expect(formOf('oauth-consent-cancel')).toEqual({
      post: ['post', '/oauth/authorize'],
      fields: [
        ['intent', 'cancel'],
        ['request', REQUEST],
      ],
    })
  })

  it('offers no writing to an app that didn’t ask for it', async () => {
    await open(ask({ asksWrite: false }))
    await expect.element(page.getByRole('radio', { name: 'Read only' })).toBeChecked()
    expect(page.getByRole('radio').elements()).toHaveLength(1)
  })

  it('warns when the app is on this computer', async () => {
    await open(ask({ loopback: true, returnHost: 'localhost:53123' }))
    await expect
      .element(page.getByTestId('oauth-consent-loopback'))
      .toHaveTextContent('Only continue if you started this from an app on this computer.')
    await expect.element(page.getByTestId('oauth-consent-return')).toHaveTextContent('localhost:53123')
    await expectNoAxeViolations()
  })

  it('says a password was wrong on its field, and keeps the choice', async () => {
    await open(ask({ problem: 'current', scope: 'write' }))
    await expect.element(password()).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password()).toHaveAccessibleDescription(/password/i)
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(page.getByRole('radio', { name: 'Read and write' })).toBeChecked()
    await expectNoAxeViolations()
  })

  it('says the username is locked, which is no fault of the password’s', async () => {
    await open(ask({ problem: 'locked' }))
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Too many wrong passwords. Try again in 15 minutes.')
    await expect.element(password()).not.toHaveAttribute('aria-invalid')
  })

  it('has an account with no password confirm first, and come back to this request', async () => {
    await open(ask({ confirmation: { name: 'Authentik', confirmed: false } }))
    expect(formOf('oauth-consent-confirm')).toEqual({
      post: ['post', '/oidc/start'],
      fields: [
        ['intent', 'confirm'],
        ['next', `/oauth/authorize${REQUEST}`],
      ],
    })
    expect(page.getByTestId('oauth-consent-allow').query()).toBeNull()
    await expect.element(page.getByTestId('oauth-consent-cancel')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('then lets it allow with no password, and says when the confirmation ran out', async () => {
    await open(ask({ confirmation: { name: 'Authentik', confirmed: true }, problem: 'current' }))
    expect(formOf('oauth-consent-allow').fields.map(([name]) => name)).toEqual(['intent', 'request', 'scope'])
    await expect.element(page.getByRole('alert')).toHaveTextContent('Your confirmation ran out. Confirm again first.')
  })

  it('sends an account with no way to confirm to an admin', async () => {
    await open(ask({ confirmation: { name: null, confirmed: false } }))
    await expect.element(page.getByText(/Ask an admin to set a password/)).toBeVisible()
  })

  const ERRORS: [ConsentError, RegExp][] = [
    ['request', /Go back to the app/],
    ['too-long', /too long/],
    ['limited', /Wait 15 minutes/],
    ['unavailable', /./],
  ]

  it.each(ERRORS)('says why nothing was connected, and offers no form: %s', async (problem, message) => {
    await open({ kind: 'error', problem })
    await expect.element(title()).toHaveTextContent('Nothing was connected')
    await expect.element(page.getByRole('alert').getByText(message)).toBeVisible()
    expect(document.querySelector('form')).toBeNull()
    await expectNoAxeViolations()
  })

  it('shows an error when opened with no request, as by the browser’s own navigation', async () => {
    await open(undefined)
    await expect.element(page.getByTestId('oauth-consent-error')).toBeVisible()
  })

  it.each<[string, ConsentShown]>([
    ['asking', ask({ clientId: '0', clientHost: '1.2', name: '3', returnHost: '4.5', username: '6', loopback: true })],
    [
      'confirming',
      ask({
        clientId: '0',
        clientHost: '1.2',
        name: '3',
        returnHost: '4.5',
        username: '6',
        confirmation: { name: '7', confirmed: false },
      }),
    ],
    ['refused', { kind: 'error', problem: 'request' }],
    ['faulty', { kind: 'fault', clientHost: '1.2', returnHost: '3.4', back: 'https://1.2/' }],
  ])('leaves no English in the pseudo-locale: %s', async (_what, shown) => {
    const router = await open(shown, { locale: 'en-XA' })
    await expect.element(title()).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
