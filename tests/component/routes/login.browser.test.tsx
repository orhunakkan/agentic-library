import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { APP_CACHE_PREFIX, BOOKS_CACHE } from '~/client/features/offline/store'
import { episodeKey, writeEpisode } from '~/client/features/player/position-store'
import { Route } from '~/routes/login'
import { privateBookSlug } from '~/shared/content/book-slug'
import { offlineBookUrl } from '~/shared/offline/book'
import { encodeSummary, SUMMARY_HEADER } from '~/shared/offline/summary'
import { SHARE_CACHE, sharedFileUrl } from '~/shared/share/stash'
import type { SignupMode } from '~/shared/signup/signup'
import { BOOK_ID } from '../../fixtures/private-books'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../support/client/router'

/** What getSignInAvailable sends: whether sign-in, mail and sign-up are set up on this server. */
interface SignInAvailable {
  signIn: boolean
  mail: boolean
  signup: SignupMode
  sso: { name: string } | null
}

const server = vi.hoisted(() => ({ getSignInAvailable: vi.fn<() => Promise<SignInAvailable>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/account-actions', () => ({ handleLogin: vi.fn() }))

const SIGNED_OUT: TestRouteContext = { viewer: null }
const OPEN: SignInAvailable = { signIn: true, mail: true, signup: 'open', sso: null }

beforeEach(async () => {
  localStorage.clear()
  for (const name of await caches.keys())
    if (name === BOOKS_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
})

function openLogin(query = '', available: SignInAvailable = OPEN, context: TestRouteContext = SIGNED_OUT) {
  server.getSignInAvailable.mockResolvedValue(available)
  return mountRoute(Route, '/login', { sourceUrl: null }, { url: `/login${query}`, context })
}

const username = page.getByRole('textbox', { name: 'Username' })
const password = page.getByLabelText('Password')
const form = () => document.querySelector<HTMLFormElement>('form[action="/login"]')

describe('the sign-in page', () => {
  it('asks for a username and password, with a forgotten-password link and a way to sign up', async () => {
    await openLogin()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await expect.element(username).toHaveAttribute('autocomplete', 'username')
    await expect.element(password).toHaveAttribute('type', 'password')
    await expect.element(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect
      .element(page.getByRole('link', { name: 'Forgot your password?' }))
      .toHaveAttribute('href', '/forgot-password')
    await expect.element(page.getByText(/^New to Folio\? /)).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/signup')
    await expect.element(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
    expect(page.getByRole('alert').query()).toBeNull()
  })

  it('sends where to go after signing in with the form', async () => {
    await openLogin('?next=%2Faccount%2Fbooks')
    await expect.element(username).toBeVisible()
    expect(new FormData(form() ?? undefined).get('next')).toBe('/account/books')
  })

  it('sends a reader who is already signed in on to where they were going', async () => {
    const router = await openLogin('?next=%2Faccount%2Fbooks', OPEN, { viewer: { username: 'ada' } })
    expect(router.state.location.pathname).toBe('/account/books')
    expect(server.getSignInAvailable).not.toHaveBeenCalled()
  })

  it('sends a signed-in reader to the library when where they were going isn’t on this site', async () => {
    const router = await openLogin('?next=https%3A%2F%2Fexample.com%2F', OPEN, { viewer: { username: 'ada' } })
    expect(router.state.location.pathname).toBe('/library')
  })

  it('says sign-in isn’t available on a server with no database, with no passkey button', async () => {
    await openLogin('', { signIn: false, mail: false, signup: 'off', sso: null })
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('The database isn’t configured on this server, so signing in isn’t available.')
    expect(page.getByRole('button', { name: 'Sign in with a passkey' }).query()).toBeNull()
    expect(page.getByRole('link', { name: 'Forgot your password?' }).query()).toBeNull()
    await expect
      .element(page.getByText(/^Accounts are created by the site’s owner\./))
      .toHaveTextContent(
        'Accounts are created by the site’s owner. There is no sign-up, and the owner resets forgotten passwords.',
      )
    expect(page.getByRole('link', { name: 'Create an account' }).query()).toBeNull()
  })

  it('says accounts are by invitation, with no sign-up link', async () => {
    await openLogin('', { signIn: true, mail: true, signup: 'invite', sso: null })
    await expect
      .element(page.getByText('Accounts are by invitation: the site’s owner sends you a link to create one.'))
      .toBeVisible()
    expect(page.getByRole('link', { name: 'Create an account' }).query()).toBeNull()
  })
})

describe('the sign-in page’s accessibility', () => {
  it('has no accessibility problems in the empty form', async () => {
    await openLogin()
    await expect.element(username).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems in the form showing an error', async () => {
    await openLogin('?error=invalid')
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('single sign-on on the sign-in page', () => {
  const ssoButton = page.getByRole('button', { name: 'Sign in with Authentik' })

  it('isn’t offered unless the server has it', async () => {
    await openLogin()
    await expect.element(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
    expect(page.getByTestId('sign-in-sso').query()).toBeNull()
  })

  it('renders SSO above the passkey button with a single divider so hydration never shifts SSO', async () => {
    await openLogin('', { ...OPEN, sso: { name: 'Authentik' } })
    const passkeyButton = page.getByRole('button', { name: 'Sign in with a passkey' })
    await expect.element(ssoButton).toBeVisible()
    await expect.element(passkeyButton).toBeVisible()
    expect(ssoButton.element().compareDocumentPosition(passkeyButton.element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(page.getByText('or', { exact: true }).elements()).toHaveLength(1)
  })

  it('posts to the provider’s start, with where to go after', async () => {
    await openLogin('?next=%2Faccount%2Fbooks', { ...OPEN, sso: { name: 'Authentik' } })
    await expect.element(ssoButton).toBeVisible()
    await expect.element(page.getByTestId('sign-in-sso')).toHaveTextContent('Sign in with Authentik')
    const form = ssoButton.element().closest('form')
    expect([form?.getAttribute('method'), form?.getAttribute('action')]).toEqual(['post', '/oidc/start'])
    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({ intent: 'sign-in', next: '/account/books' })
  })

  const said = {
    'sso-unlinked':
      'No Folio account is linked to that sign-in. Sign in with your password, then link it on your account page.',
    'sso-failed': 'Single sign-on didn’t work. Try again, or sign in another way.',
    'sso-not-allowed': 'Your single sign-on account isn’t in a group allowed to use Folio.',
    'sso-taken': 'That single sign-on account is already linked to another Folio account.',
  }
  for (const [error, text] of Object.entries(said))
    it(`says why single sign-on didn’t sign the reader in: ${error}`, async () => {
      await openLogin(`?error=${error}`, { ...OPEN, sso: { name: 'Authentik' } })
      await expect.element(page.getByRole('alert')).toHaveTextContent(text)
      await expect.element(username).not.toHaveAttribute('aria-invalid')
    })
})

describe('the sign-in page’s notices', () => {
  it('marks both fields for a wrong username or password', async () => {
    await openLogin('?error=invalid')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Username or password is incorrect.')
    await expect.element(username).toHaveAttribute('aria-invalid', 'true')
    await expect.element(username).toHaveAccessibleDescription('Username or password is incorrect.')
    await expect.element(password).toHaveAttribute('aria-invalid', 'true')
  })

  it('says sign-in isn’t working, described on the fields but not marking them', async () => {
    await openLogin('?error=unavailable')
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Signing in isn’t working right now. Try again in a few minutes.')
    await expect.element(username).not.toHaveAttribute('aria-invalid')
    await expect
      .element(username)
      .toHaveAccessibleDescription('Signing in isn’t working right now. Try again in a few minutes.')
  })

  it('says the password was reset', async () => {
    await openLogin('?status=password-reset')
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Your password has been changed and every session signed out. Sign in with the new one.')
  })

  it('says the account was deleted, and clears what this browser kept for it', async () => {
    const slug = privateBookSlug(BOOK_ID)
    writeEpisode(localStorage, slug, '1', 30_000, Date.now())
    const cache = await caches.open(BOOKS_CACHE)
    const summary = encodeSummary({
      slug,
      title: 'Notes',
      author: 'Ada',
      owner: 'ada',
      bytes: 10,
      savedAt: 1,
      start: `/read/${slug}`,
    })
    await cache.put(offlineBookUrl(slug), new Response('{}', { headers: { [SUMMARY_HEADER]: summary } }))
    await (await caches.open(SHARE_CACHE)).put(sharedFileUrl(BOOK_ID, 0), new Response('book'))
    await openLogin('?status=account-deleted')
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Your account and everything in it have been deleted.')
    expect(localStorage.getItem(episodeKey(slug, '1'))).toBeNull()
    await expect
      .poll(
        async () =>
          (await caches.has(BOOKS_CACHE)) && (await (await caches.open(BOOKS_CACHE)).match(offlineBookUrl(slug))),
      )
      .toBeFalsy()
    await expect.poll(() => caches.has(SHARE_CACHE)).toBe(false)
  })

  it('keeps what this browser holds when the account wasn’t deleted', async () => {
    const slug = privateBookSlug(BOOK_ID)
    writeEpisode(localStorage, slug, '1', 30_000, Date.now())
    await openLogin('?status=password-reset')
    await expect.element(page.getByRole('status')).toBeVisible()
    expect(localStorage.getItem(episodeKey(slug, '1'))).not.toBeNull()
  })
})

/**
 * Every state the page shows, for its text in English and in the pseudo-locale. The provider's name is accented, as
 * data a reader typed or a server named stays as it is in every language.
 */
const STATES: [string, string, SignInAvailable][] = [
  ['asking to sign in', '', OPEN],
  ['with single sign-on', '', { ...OPEN, sso: { name: 'Ķéýçłóåķ' } }],
  ['by invitation, with mail', '', { ...OPEN, signup: 'invite' }],
  ['by invitation, without mail', '', { ...OPEN, mail: false, signup: 'invite' }],
  ['with no sign-up, with mail', '', { ...OPEN, signup: 'off' }],
  ['with no sign-up, without mail', '', { ...OPEN, mail: false, signup: 'off' }],
  ['without a database', '', { ...OPEN, signIn: false }],
  ...['invalid', 'unavailable', 'expired', 'sso-unlinked', 'sso-failed', 'sso-not-allowed', 'sso-taken'].map(
    (error): [string, string, SignInAvailable] => [`after the error ${error}`, `?error=${error}`, OPEN],
  ),
  ['after deleting the account', '?status=account-deleted', OPEN],
  ['after a password reset', '?status=password-reset', OPEN],
]

describe('the sign-in page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, query, available) => {
    const router = await openLogin(query, available)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (available.signIn) await expect.element(page.getByTestId('passkey-sign-in')).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, query, available) => {
    const router = await openLogin(query, available, { viewer: null, locale: 'en-XA' })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (available.signIn) await expect.element(page.getByTestId('passkey-sign-in')).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
