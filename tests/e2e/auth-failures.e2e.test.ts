import { randomBytes } from 'node:crypto'
import { generatePassword } from '../../src/server/passwords.ts'
import type { StubFault } from '../stubs/oidc-stub.ts'
import { expect, test, waitForHydrated } from './support/fixtures.ts'

const SSO_FAILURE_FAULTS: readonly StubFault[] = [
  'error',
  'bad-signature',
  'expired',
  'wrong-audience',
  'wrong-nonce',
  'userinfo-down',
]

test.describe('OIDC SSO faults and UserInfo fallback', () => {
  for (const fault of SSO_FAILURE_FAULTS) {
    test(`refuses OIDC SSO on fault "${fault}" without creating a user or session`, async ({
      page,
      oidcStub,
      oidcIdentityOf,
    }) => {
      const suffix = randomBytes(6).toString('hex')
      const sub = `oidc-fault-${fault}-${suffix}`
      const claims =
        fault === 'userinfo-down'
          ? { sub, preferred_username: `fault-${suffix}` }
          : {
              sub,
              email: `fault-${suffix}@e2e.test`,
              email_verified: true,
              preferred_username: `fault-${suffix}`,
            }

      await oidcStub.configure({ claims, fault })

      await page.goto('/login')
      await page.getByRole('button', { name: 'Sign in with Stub SSO' }).click()

      await expect(page).toHaveURL(/\/login\?error=sso-failed(?:&|$)/)
      await expect(page.getByText('Single sign-on didn’t work. Try again, or sign in another way.')).toBeVisible()

      /** Verify no session was granted and no OIDC identity was persisted in Postgres. */
      await page.goto('/account')
      await expect(page).toHaveURL(/\/login\?next=%2Faccount/)
      expect(await oidcIdentityOf(sub)).toBeNull()
    })
  }

  test('falls back to UserInfo when the ID token omits email', async ({ page, oidcStub, oidcIdentityOf }) => {
    const suffix = randomBytes(6).toString('hex')
    const sub = `oidc-userinfo-${suffix}`
    const preferredUsername = `userinfo-${suffix}`
    const uniqueEmail = `${preferredUsername}@e2e.test`

    await oidcStub.configure({
      claims: { sub, preferred_username: preferredUsername },
      userinfo: { email: uniqueEmail, email_verified: true },
      fault: 'no-email-in-token',
    })

    await page.goto('/login')
    await page.getByRole('button', { name: 'Sign in with Stub SSO' }).click()

    await expect(page).toHaveURL(/\/account\?status=welcome/)
    await expect(page.getByText(`Welcome to Folio, ${preferredUsername}. Your account is ready.`)).toBeVisible()

    /** Verify the UserInfo email was persisted and the session survives reload on /library. */
    const identity = await oidcIdentityOf(sub)
    expect(identity).toEqual(expect.objectContaining({ subject: sub, email: uniqueEmail }))

    await page.goto('/library')
    await page.reload()
    await expect(
      page
        .getByRole('complementary', { name: 'Site navigation' })
        .getByLabel(`Account menu, signed in as ${preferredUsername}`),
    ).toBeVisible()
  })
})

test.describe('username lockout, email token misuse, and session revocation', () => {
  test('locks out a username after 5 wrong passwords without leaking lockout state', async ({
    page,
    seedUser,
    auditEventsOf,
  }) => {
    const user = await seedUser()

    for (let attempt = 1; attempt <= 5; attempt++) {
      await page.goto('/login')
      await page.getByLabel('Username').fill(user.username)
      await page.getByLabel('Password').fill(`wrong-attempt-${attempt}-${user.password}`)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()

      await expect(page).toHaveURL(/\/login\?error=invalid(?:&|$)/)
      await expect(page.getByText('Username or password is incorrect.')).toBeVisible()
    }

    /** The 6th attempt uses the real password and must still be refused with the same generic error. */
    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await expect(page).toHaveURL(/\/login\?error=invalid(?:&|$)/)
    await expect(page.getByText('Username or password is incorrect.')).toBeVisible()

    /** Verify no session was granted and a `login.locked` audit event was recorded for the user. */
    await page.goto('/account')
    await expect(page).toHaveURL(/\/login\?next=%2Faccount/)

    const events = await auditEventsOf(user.id)
    expect(events.some((event) => event.event === 'login.locked')).toBe(true)
  })

  test('rejects a reused email confirmation link', async ({ page, seedUser, waitForMail }) => {
    const user = await seedUser()
    const nextEmail = `reconfirm-${randomBytes(6).toString('hex')}@e2e.test`
    await user.signIn(page)

    await page.goto('/account#email')
    const emailSection = page.getByRole('region', { name: 'Email' })
    await emailSection.getByLabel('Email address').fill(nextEmail)
    await emailSection.getByLabel('Current password').fill(user.password)
    await emailSection.getByRole('button', { name: 'Send confirmation link' }).click()
    await expect(page.getByText('Check your inbox: the confirmation link works for 24 hours.')).toBeVisible()

    const confirmMail = await waitForMail(nextEmail, { kind: 'confirm' })
    const confirmLink = confirmMail.extractLink()
    expect(confirmLink).toContain('/confirm-email?token=')

    await page.goto(confirmLink)
    await page.getByRole('button', { name: 'Confirm address' }).click()
    await expect(page).toHaveURL(/\/account\?status=email-confirmed/)
    await expect(page.getByText('Your email address is confirmed.')).toBeVisible()

    /** Opening the exact same confirmation link again must report it as expired or already used. */
    await page.goto(confirmLink)
    await expect(page.getByText('This link has expired or was already used.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Send a new one from your account' })).toBeVisible()
  })

  test('rejects a reused password reset link', async ({ page, seedUser, waitForMail }) => {
    const user = await seedUser()
    const newPassword = generatePassword(24)

    await page.goto('/forgot-password')
    await page.getByLabel('Username or email address').fill(user.email)
    await page.getByRole('button', { name: 'Send reset link' }).click()
    await expect(page.getByText(/If that account has a confirmed email address, a link is on its way\./)).toBeVisible()

    const resetMail = await waitForMail(user.email, { kind: 'reset' })
    const resetLink = resetMail.extractLink()
    expect(resetLink).toContain('/reset-password?token=')

    await page.goto(resetLink)
    await page.getByLabel('New password', { exact: true }).fill(newPassword)
    await page.getByLabel('Confirm new password').fill(newPassword)
    await page.getByRole('button', { name: 'Change password' }).click()
    await expect(page).toHaveURL(/\/login\?status=password-reset/)

    /** Re-opening the used reset link must refuse it and offer a link to request a new one. */
    await page.goto(resetLink)
    await expect(page.getByText('This link has expired or was already used.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ask for a new one' })).toBeVisible()

    /** Verify the password change stuck by signing in with the new password. */
    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(newPassword)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/library(?:[?#]|$)/)
  })

  test('rejects an expired password reset link and leaves the original password working', async ({
    page,
    seedUser,
    waitForMail,
    expireEmailTokens,
  }) => {
    const user = await seedUser()

    await page.goto('/forgot-password')
    await page.getByLabel('Username or email address').fill(user.email)
    await page.getByRole('button', { name: 'Send reset link' }).click()
    await expect(page.getByText(/If that account has a confirmed email address, a link is on its way\./)).toBeVisible()

    const resetMail = await waitForMail(user.email, { kind: 'reset' })
    const resetLink = resetMail.extractLink()
    expect(resetLink).toContain('/reset-password?token=')

    await expireEmailTokens(user.id)

    await page.goto(resetLink)
    await expect(page.getByText('This link has expired or was already used.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ask for a new one' })).toBeVisible()

    /** Verify the user's original password still signs in cleanly. */
    await user.signIn(page)
    await expect(page).toHaveURL(/\/library(?:[?#]|$)/)
  })

  test('signs out every other session while keeping the current session active', async ({
    page,
    seedUser,
    newContext,
  }) => {
    const user = await seedUser()

    /** Sign in on Context A (default `page`) and Context B. */
    await user.signIn(page)
    const contextB = await newContext()
    const pageB = await contextB.newPage()
    await user.signIn(pageB)
    await pageB.goto('/account')
    await expect(pageB).toHaveURL(/\/account(?:[?#]|$)/)

    /** From Context A, revoke every other session on /account#sessions. */
    await page.goto('/account#sessions')
    await waitForHydrated(page)
    const sessionsRegion = page.getByRole('region', { name: 'Sessions' })
    await sessionsRegion.getByRole('button', { name: 'Sign out everywhere else' }).click()
    await expect(page.getByText('Every other session has been signed out.')).toBeVisible()

    /** Context B must now be signed out when navigating to /account. */
    await pageB.goto('/account')
    await expect(pageB).toHaveURL(/\/login\?next=%2Faccount/)

    /** Context A must remain signed in across a reload on /library. */
    await page.goto('/library')
    await page.reload()
    await expect(
      page
        .getByRole('complementary', { name: 'Site navigation' })
        .getByLabel(`Account menu, signed in as ${user.username}`),
    ).toBeVisible()
  })
})
