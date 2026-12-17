import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { AccountMenu, SignInLink } from '~/client/components/AccountMenu'
import '~/client/styles/app.css'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

const VIEWER = { username: 'ada', role: 'member' as const }

/**
 * The menu as the top bar holds it: in a sticky bar of the site nav's height, opening down, above a page long enough
 * to scroll, so the bar stays at the top as the page moves. The app's stylesheet is loaded so the menu is laid out as
 * it is in the app.
 */
async function openInTopBar() {
  await mountAt(
    '/library',
    <div className="min-h-[300vh]">
      <header className="sticky top-0 flex h-[var(--site-nav-h)] items-center justify-end px-4">
        <AccountMenu viewer={VIEWER} placement="down" />
      </header>
    </div>,
    { viewer: VIEWER },
  )
  await userEvent.click(page.getByTestId('account-menu'))
}

describe('AccountMenu in the top bar', () => {
  it('lets Sign out be scrolled into view on a phone held sideways', async () => {
    await page.viewport(876, 427)
    await openInTopBar()
    const signOut = page.getByTestId('account-sign-out')
    signOut.element().scrollIntoView({ block: 'nearest' })
    await expect.poll(() => signOut.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
  })
})

describe('AccountMenu’s links', () => {
  it('lists Organise after Highlights', async () => {
    await openInTopBar()
    const links = page.getByTestId('account-menu-link').elements()
    const keys = links.map((link) => link.dataset.key)
    expect(keys.indexOf('organise')).toBe(keys.indexOf('highlights') + 1)
    expect(links[keys.indexOf('organise')]?.getAttribute('href')).toBe('/account/organise')
  })

  it('lists Feed after Articles', async () => {
    await openInTopBar()
    const links = page.getByTestId('account-menu-link').elements()
    const keys = links.map((link) => link.dataset.key)
    expect(keys.indexOf('feed')).toBe(keys.indexOf('articles') + 1)
    const feed = links.find((link) => link.dataset.key === 'feed')
    expect(feed?.getAttribute('href')).toBe('/account/feed')
    expect(feed?.textContent).toBe('Feed')
  })
})

/** A reader's name stays as it is in every language, so it's accented here. */
const ACCENTED = { username: 'émïlé', role: 'member' as const }

async function openMenu(locale: TestLocale) {
  await mountAt('/library', <AccountMenu viewer={ACCENTED} placement="down" />, { viewer: ACCENTED, locale })
  await userEvent.click(page.getByTestId('account-menu'))
  await expect.element(page.getByTestId('account-sign-out')).toBeVisible()
}

describe('AccountMenu’s text', () => {
  it('reads in English as it did before translation', async () => {
    await openMenu('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale', async () => {
    await openMenu('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})

describe('SignInLink’s text', () => {
  it.each(['en', 'en-XA'] as const)('says Sign in, in the page’s locale: %s', async (locale) => {
    await mountAt('/library', <SignInLink />, { viewer: null, locale })
    const text = visibleText(document.body)
    expect(locale === 'en' ? text : untranslatedWords(text)).toEqual(locale === 'en' ? ['Sign in'] : [])
  })

  it.each([
    ['/account/books', '/login?next=%2Faccount%2Fbooks'],
    ['/login', '/login'],
    ['/login-code', '/login'],
  ])('comes back to the page it is on, but not to a sign-in page: %s', async (at, href) => {
    await mountAt(at, <SignInLink />, { viewer: null })
    await expect.element(page.getByTestId('sign-in-link')).toHaveAttribute('href', href)
  })
})
