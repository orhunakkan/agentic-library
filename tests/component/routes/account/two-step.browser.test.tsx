import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/two-step'
import type { TwoStepShown } from '~/server/totp/actions'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/totp/actions', () => ({ handleTwoStep: vi.fn() }))

const SECRET = 'ABCD'.repeat(8)
const setup = (wrong = false): TwoStepShown => ({
  step: 'setup',
  secret: SECRET,
  qr: { size: 10, path: 'M4 4h2v1h-2z' },
  wrong,
})
const CODES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((letter) => `${letter}BCDE-FGHIJ`)
const codes = (renewed = false): TwoStepShown => ({ step: 'codes', codes: CODES, renewed })

/** Opens the page as the answer to a form does, with what the handler gave it to show. */
const open = (shown?: TwoStepShown, context: TestRouteContext = { viewer: { username: 'ada' } }) =>
  mountRoute(Route, '/account/two-step', { sourceUrl: null }, { context, serverContext: shown && { twoStep: shown } })

describe('the two-step page', () => {
  it('goes back to the account page’s section when it has nothing to show', async () => {
    const router = await open()
    expect(router.state.location.pathname).toBe('/account')
    expect(router.state.location.hash).toBe('two-step')
  })

  it('sends a signed-out visitor to sign in', async () => {
    const router = await open(undefined, { viewer: null })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account' })
  })

  it('shows the QR code, the secret to type instead, and a field for the app’s code', async () => {
    await open(setup())
    await expect.element(page.getByRole('heading', { level: 1, name: 'Two-step sign-in' })).toBeVisible()
    const qr = page.getByRole('img', { name: 'QR code for your authenticator app' })
    await expect.element(qr).toBeVisible()
    await expect.element(qr).toHaveAttribute('viewBox', '0 0 10 10')
    await expect.element(page.getByTestId('two-step-secret')).toHaveTextContent(Array(8).fill('ABCD').join(' '))
    const code = page.getByLabelText('Code from the app')
    await expect.element(code).toHaveAttribute('autocomplete', 'one-time-code')
    await expect.element(code).toHaveAttribute('inputmode', 'numeric')
    const form = code.element().closest('form') as HTMLFormElement
    expect([form.getAttribute('method'), form.getAttribute('action')]).toEqual(['post', '/account/two-step'])
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'confirm', secret: SECRET, code: '' })
    expect(page.getByRole('alert').query()).toBeNull()
    await expectNoAxeViolations()
  })

  it('keeps the QR code dark on white in every theme, so a phone can read it', async () => {
    document.documentElement.classList.add('dark')
    try {
      await open(setup())
      const qr = page.getByRole('img', { name: 'QR code for your authenticator app' }).element()
      expect(getComputedStyle(qr.querySelector('rect') as Element).fill).toBe('rgb(255, 255, 255)')
      expect(getComputedStyle(qr.querySelector('path') as Element).fill).toBe('rgb(0, 0, 0)')
      expect(getComputedStyle(qr).forcedColorAdjust).toBe('none')
    } finally {
      document.documentElement.classList.remove('dark')
    }
  })

  it('says a code was wrong, on its field', async () => {
    await open(setup(true))
    const code = page.getByLabelText('Code from the app')
    await expect.element(code).toHaveAttribute('aria-invalid', 'true')
    await expect
      .element(code)
      .toHaveAccessibleDescription(
        'That code doesn’t match. Check that your phone’s clock is right, then type the code it shows now.',
      )
  })

  it('shows the recovery codes once two-step is on, and a way back', async () => {
    await open(codes())
    await expect.element(page.getByRole('status')).toHaveTextContent('Two-step sign-in is on.')
    const list = page.getByTestId('two-step-recovery-codes')
    expect([...list.element().querySelectorAll('li')].map((item) => item.textContent)).toEqual(CODES)
    await expect.element(page.getByText(/Folio can’t show them again/)).toBeVisible()
    await expect
      .element(page.getByRole('link', { name: 'I’ve saved them' }))
      .toHaveAttribute('href', '/account#two-step')
    await expectNoAxeViolations()
  })

  it('says renewed codes replace the old ones', async () => {
    await open(codes(true))
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('These are your new recovery codes. The old ones no longer work.')
  })

  it.each([
    ['the setup', setup()],
    ['the setup after a wrong code', setup(true)],
    ['the recovery codes', codes()],
    ['the renewed codes', codes(true)],
  ])('leaves no English in the pseudo-locale: %s', async (_state, shown) => {
    const router = await open(shown, { viewer: { username: 'ada' }, locale: 'en-XA' })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    const data = [...(SECRET.match(/.{4}/g) ?? []), ...CODES].flatMap((text) => text.match(/[A-Z]+/g) ?? [])
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio', ...data])).toEqual([])
  })
})
