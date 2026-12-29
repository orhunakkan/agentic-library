import type { Page } from '@playwright/test'
import { attachVirtualAuthenticator, expect, test, waitForHydrated } from './support/fixtures.ts'

/** Signs out from `/account` and waits until the browser leaves `/account`. */
async function signOutFromAccount(page: Page): Promise<void> {
  if (!/\/account(?:[?#]|$)/.test(page.url())) await page.goto('/account')
  await waitForHydrated(page)
  await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).not.toHaveURL(/\/account(?:[?#]|$)/)
}

/** Asserts that `username` is visibly signed in on `/library` via the sidebar account menu label. */
async function expectSignedInOnLibrary(page: Page, username: string): Promise<void> {
  await expect(page).toHaveURL(/\/library(?:[?#]|$)/)
  await expect(
    page.getByRole('complementary', { name: 'Site navigation' }).getByLabel(`Account menu, signed in as ${username}`),
  ).toBeVisible()
}

test.describe('passkeys', () => {
  test('registers, signs in with, and removes a passkey', async ({ page, seedUser, passkeysOf }) => {
    const user = await seedUser()
    await attachVirtualAuthenticator(page)

    /** Sign in with password and register a passkey on /account#passkeys. */
    await user.signIn(page)
    await page.goto('/account#passkeys')
    await waitForHydrated(page)

    const passkeysRegion = page.getByRole('region', { name: 'Passkeys' })
    await passkeysRegion.getByRole('button', { name: 'Add a passkey' }).click()
    await passkeysRegion.getByLabel('Current password').fill(user.password)
    await passkeysRegion.getByRole('button', { name: 'Continue' }).click()

    await expect(passkeysRegion.getByText('Passkey added.')).toBeVisible()
    const passkeyList = passkeysRegion.getByRole('list', { name: 'Your passkeys' })
    await expect(passkeyList).toBeVisible()
    await expect(passkeyList.getByRole('listitem')).toHaveCount(1)
    await expect.poll(() => passkeysOf(user.id)).toHaveLength(1)

    /** Sign out, sign back in with the passkey, and verify the session survives reload. */
    await signOutFromAccount(page)
    await page.goto('/login')
    await waitForHydrated(page)
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
    await expectSignedInOnLibrary(page, user.username)

    await page.reload()
    await expectSignedInOnLibrary(page, user.username)

    /** Remove the passkey on /account#passkeys and verify both UI and Postgres reflect removal. */
    await page.goto('/account#passkeys')
    await waitForHydrated(page)
    await passkeysRegion.getByRole('button', { name: /^Remove / }).click()
    await expect(passkeysRegion.getByText('Passkey removed.')).toBeVisible()
    await expect(passkeysRegion.getByText('No passkeys yet.')).toBeVisible()
    await expect.poll(() => passkeysOf(user.id)).toHaveLength(0)

    /** Sign out and verify the same virtual authenticator can no longer sign in. */
    await signOutFromAccount(page)
    await page.goto('/login')
    await waitForHydrated(page)
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
    await expect(page.getByText('That passkey didn’t work. Try again, or sign in with your password.')).toBeVisible()
    await expect(page).toHaveURL(/\/login(?:[?#]|$)/)

    await page.goto('/account')
    await expect(page).toHaveURL(/\/login\?next=%2Faccount/)
  })

  test('refuses passkey sign-in from a different virtual authenticator', async ({
    page,
    seedUser,
    newContext,
    passkeysOf,
  }) => {
    const user = await seedUser()
    await attachVirtualAuthenticator(page)

    /** Register a passkey for the user in Context A. */
    await user.signIn(page)
    await page.goto('/account#passkeys')
    await waitForHydrated(page)

    const passkeysRegion = page.getByRole('region', { name: 'Passkeys' })
    await passkeysRegion.getByRole('button', { name: 'Add a passkey' }).click()
    await passkeysRegion.getByLabel('Current password').fill(user.password)
    await passkeysRegion.getByRole('button', { name: 'Continue' }).click()
    await expect(passkeysRegion.getByText('Passkey added.')).toBeVisible()
    await expect.poll(() => passkeysOf(user.id)).toHaveLength(1)

    /** Open Context B with a fresh, distinct virtual authenticator and verify sign-in fails with no session. */
    const otherContext = await newContext()
    const otherPage = await otherContext.newPage()
    await attachVirtualAuthenticator(otherPage)

    await otherPage.goto('/login')
    await waitForHydrated(otherPage)
    const signInButton = otherPage.getByRole('button', { name: 'Sign in with a passkey' })
    await signInButton.click()
    await expect(signInButton).toBeEnabled()
    await expect(otherPage).toHaveURL(/\/login(?:[?#]|$)/)

    await otherPage.goto('/account')
    await expect(otherPage).toHaveURL(/\/login\?next=%2Faccount/)
  })
})
