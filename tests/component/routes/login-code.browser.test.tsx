import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/login-code'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../support/client/router'

/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/totp/sign-in', () => ({ handleSignInCode: vi.fn() }))

const openCode = (query = '', context: TestRouteContext = { viewer: null }) =>
  mountRoute(Route, '/login-code', { sourceUrl: null }, { url: `/login-code${query}`, context })

const code = page.getByRole('textbox', { name: 'Code' })

describe('the two-step code page', () => {
  it('asks for a code, which the browser can fill in, and posts it to itself', async () => {
    await openCode()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible()
    await expect.element(code).toHaveAttribute('autocomplete', 'one-time-code')
    await expect.element(code).toHaveFocus()
    const form = code.element().closest('form') as HTMLFormElement
    expect([form.getAttribute('method'), form.getAttribute('action')]).toEqual(['post', '/login-code'])
    expect(Object.fromEntries(new FormData(form))).toEqual({ code: '' })
    await expect.element(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    expect(page.getByRole('alert').query()).toBeNull()
  })

  it('says a recovery code works too, and what to do without either', async () => {
    await openCode()
    await expect.element(page.getByText(/^No phone\? Use a recovery code/)).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
  })

  it('says the code was wrong, on its field', async () => {
    await openCode('?error=wrong')
    await expect.element(page.getByRole('alert')).toHaveTextContent('That code is incorrect, or was already used.')
    await expect.element(code).toHaveAttribute('aria-invalid', 'true')
    await expect.element(code).toHaveAccessibleDescription('That code is incorrect, or was already used.')
  })

  it('sends a reader who is already signed in to the library', async () => {
    const router = await openCode('', { viewer: { username: 'ada' } })
    expect(router.state.location.pathname).toBe('/library')
  })

  it.each(['', '?error=wrong'])('has no accessibility problems: %s', async (query) => {
    await openCode(query)
    await expect.element(code).toBeVisible()
    await expectNoAxeViolations()
  })

  it.each(['', '?error=wrong', '?error=nonsense'])('leaves no English in the pseudo-locale: %s', async (query) => {
    const router = await openCode(query, { viewer: null, locale: 'en-XA' })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
