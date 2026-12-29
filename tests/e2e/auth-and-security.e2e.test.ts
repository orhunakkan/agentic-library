import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { generatePassword } from '../../src/server/passwords.ts'
import { expect, selectPassage, test, waitForHydrated } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const TOTP_STEP_SECONDS = 30
const TOTP_DIGITS = 6
const EXPORT_HIGHLIGHT_TEXT = 'Second thoughts arrive'
const EXPORT_HIGHLIGHT_NOTE = 'Verify this highlight appears in the JSON export'

/** Decodes an unpadded RFC 4648 base32 secret, ignoring spaces added for readability. */
function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.replace(/\s+/g, '').toUpperCase()
  const bytes: number[] = []
  let bits = 0
  let pending = 0
  for (const character of cleaned) {
    const index = BASE32_ALPHABET.indexOf(character)
    if (index < 0) throw new Error(`Invalid base32 character "${character}" in TOTP secret`)
    pending = (pending << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push(pending >> bits)
      pending &= (1 << bits) - 1
    }
  }
  return Buffer.from(bytes)
}

/** Computes a 6-digit RFC 6238 HMAC-SHA-1 TOTP code for `secret` at a specific 30-second `step`. */
function computeTotp(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', secret).update(counter).digest()
  const offset = digest.readUInt8(digest.length - 1) & 0x0f
  const code = digest.readUInt32BE(offset) & 0x7fffffff
  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0')
}

/** Picks a 6-digit code guaranteed not to match any accepted step around `baseStep`. */
function invalidTotpCode(secret: Buffer, baseStep: number): string {
  const accepted = new Set([
    computeTotp(secret, baseStep - 1),
    computeTotp(secret, baseStep),
    computeTotp(secret, baseStep + 1),
    computeTotp(secret, baseStep + 2),
  ])
  for (const candidate of ['000000', '111111', '222222', '333333', '444444']) {
    if (!accepted.has(candidate)) return candidate
  }
  throw new Error('Could not find an invalid 6-digit TOTP code')
}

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

test.describe('auth and account security', () => {
  test('@smoke signs up, confirms email, persists session across reload, and signs out', async ({
    page,
    waitForMail,
  }) => {
    const suffix = randomBytes(6).toString('hex')
    const username = `u-sign-${suffix}`
    const initialEmail = `signup-${suffix}@e2e.test`
    const confirmedEmail = `confirm-${suffix}@e2e.test`
    const password = generatePassword(24)

    /** Request a sign-up link and finish creating the account from the captured mail. */
    await page.goto('/signup')
    await page.getByLabel('Email address').fill(initialEmail)
    await page.getByRole('button', { name: 'Send sign-up link' }).click()
    await expect(page.getByText(/Check your inbox\./)).toBeVisible()

    const signupMail = await waitForMail(initialEmail, { kind: 'signup' })
    const signupLink = signupMail.extractLink()
    expect(signupLink).toContain('/signup?token=')

    await page.goto(signupLink)
    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password').fill(password)
    await page.getByRole('button', { name: 'Create account' }).click()

    await expect(page).toHaveURL(/\/account\?status=welcome/)
    await expect(page.getByText(`Welcome to Folio, ${username}. Your account is ready.`)).toBeVisible()

    /** Exercise /confirm-email by updating the account's email address and confirming via captured mail. */
    const emailSection = page.getByRole('region', { name: 'Email' })
    await emailSection.getByLabel('Email address').fill(confirmedEmail)
    await emailSection.getByLabel('Current password').fill(password)
    await emailSection.getByRole('button', { name: 'Send confirmation link' }).click()
    await expect(page.getByText('Check your inbox: the confirmation link works for 24 hours.')).toBeVisible()

    const confirmMail = await waitForMail(confirmedEmail, { kind: 'confirm' })
    const confirmLink = confirmMail.extractLink()
    expect(confirmLink).toContain('/confirm-email?token=')

    await page.goto(confirmLink)
    await expect(page.getByRole('heading', { level: 1, name: 'Confirm your email address' })).toBeVisible()
    await page.getByRole('button', { name: 'Confirm address' }).click()
    await expect(page).toHaveURL(/\/account\?status=email-confirmed/)
    await expect(page.getByText('Your email address is confirmed.')).toBeVisible()
    await expect(emailSection.getByText(confirmedEmail)).toBeVisible()

    /** Sign out, sign in on /login, verify landing on /library and persistence across reload. */
    await signOutFromAccount(page)

    await page.goto('/login')
    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expectSignedInOnLibrary(page, username)

    await page.reload()
    await expectSignedInOnLibrary(page, username)

    /** Sign out and verify protected /account redirects back to /login. */
    await signOutFromAccount(page)
    await page.goto('/account')
    await expect(page).toHaveURL(/\/login\?next=%2Faccount/)
  })

  test('rejects invalid credentials and completes email password reset', async ({ page, seedUser, waitForMail }) => {
    const user = await seedUser()
    const newPassword = generatePassword(24)

    /** Wrong password shows an error without establishing a session. */
    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(`wrong-${user.password}`)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText('Username or password is incorrect.')).toBeVisible()

    await page.goto('/account')
    await expect(page).toHaveURL(/\/login/)

    /** Request a password reset email and follow the captured /reset-password link. */
    await page.goto('/forgot-password')
    await page.getByLabel('Username or email address').fill(user.email)
    await page.getByRole('button', { name: 'Send reset link' }).click()
    await expect(page.getByText(/If that account has a confirmed email address, a link is on its way\./)).toBeVisible()

    const resetMail = await waitForMail(user.email, { kind: 'reset' })
    const resetLink = resetMail.extractLink()
    expect(resetLink).toContain('/reset-password?token=')

    await page.goto(resetLink)
    await expect(page.getByRole('heading', { level: 1, name: 'Choose a new password' })).toBeVisible()
    await page.getByLabel('New password', { exact: true }).fill(newPassword)
    await page.getByLabel('Confirm new password').fill(newPassword)
    await page.getByRole('button', { name: 'Change password' }).click()

    await expect(page).toHaveURL(/\/login\?status=password-reset/)
    await expect(
      page.getByText('Your password has been changed and every session signed out. Sign in with the new one.'),
    ).toBeVisible()

    /** Old password is rejected and new password signs in cleanly. */
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Username or password is incorrect.')).toBeVisible()

    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(newPassword)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expectSignedInOnLibrary(page, user.username)
  })

  test('enables TOTP two-factor authentication, verifies codes, and enforces single-use recovery codes', async ({
    page,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Enable TOTP 2FA on /account and confirm with a real RFC 6238 code computed in Node. */
    await page.goto('/account')
    const twoStepSection = page.getByRole('region', { name: 'Two-step sign-in' })
    await twoStepSection.getByLabel('Current password').fill(user.password)
    await twoStepSection.getByRole('button', { name: 'Turn on' }).click()

    const setupRegion = page.getByRole('region', { name: 'Connect your authenticator app' })
    await expect(setupRegion).toBeVisible()
    const displayedSecret = (await setupRegion.getByText(/^[A-Z2-7]{4}(?: [A-Z2-7]{4})+$/).textContent()) ?? ''
    const secretBytes = decodeBase32(displayedSecret)

    const setupStep = Math.floor(Date.now() / (TOTP_STEP_SECONDS * 1000))
    const setupCode = computeTotp(secretBytes, setupStep)
    await setupRegion.getByLabel('Code from the app').fill(setupCode)
    await setupRegion.getByRole('button', { name: 'Turn on two-step sign-in' }).click()

    /** Capture the one-time recovery codes before leaving the page. */
    const codesRegion = page.getByRole('region', { name: 'Save your recovery codes' })
    await expect(codesRegion.getByText('Two-step sign-in is on.')).toBeVisible()
    const recoveryCodes = (await codesRegion.getByRole('listitem').allTextContents()).map((code) => code.trim())
    expect(recoveryCodes).toHaveLength(10)
    const firstRecoveryCode = recoveryCodes[0]
    if (!firstRecoveryCode) throw new Error('Expected at least one recovery code')

    await waitForHydrated(page)
    await codesRegion.getByRole('link', { name: 'I’ve saved them' }).click()
    await expect(page).toHaveURL(/\/account(?:[?#]|$)/)
    await expect(twoStepSection.getByText('10', { exact: true })).toBeVisible()

    /** Sign out, then verify /login-code rejects an invalid 6-digit code and accepts the next valid step. */
    await signOutFromAccount(page)

    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login-code/)
    await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible()

    await page.getByLabel('Code').fill(invalidTotpCode(secretBytes, setupStep))
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login-code\?error=wrong/)
    await expect(page.getByText('That code is incorrect, or was already used.')).toBeVisible()

    /** Step `setupStep + 1` is strictly greater than `last_step` and within the ±1 step window for 60 seconds. */
    const loginCode = computeTotp(secretBytes, setupStep + 1)
    await page.getByLabel('Code').fill(loginCode)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expectSignedInOnLibrary(page, user.username)

    /** Sign out and sign in using a recovery code, then confirm the same recovery code cannot be reused. */
    await signOutFromAccount(page)

    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login-code/)

    await page.getByLabel('Code').fill(firstRecoveryCode)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expectSignedInOnLibrary(page, user.username)

    await page.goto('/account')
    await expect(twoStepSection.getByText('9', { exact: true })).toBeVisible()
    await signOutFromAccount(page)

    await page.goto('/login')
    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login-code/)

    await page.getByLabel('Code').fill(firstRecoveryCode)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login-code\?error=wrong/)
    await expect(page.getByText('That code is incorrect, or was already used.')).toBeVisible()
  })

  test('signs in via OIDC stub single sign-on and lands signed in on /library', async ({ page, oidcStub }) => {
    const suffix = randomBytes(6).toString('hex')
    const preferredUsername = `sso-${suffix}`
    await oidcStub.configure({
      claims: {
        sub: `oidc-${suffix}`,
        email: `${preferredUsername}@e2e.test`,
        email_verified: true,
        preferred_username: preferredUsername,
      },
    })

    await page.addInitScript(() => {
      interface ShiftSource {
        node?: Node | null
        previousRect?: DOMRectReadOnly
        currentRect?: DOMRectReadOnly
      }
      interface ShiftEntry extends PerformanceEntry {
        value: number
        hadRecentInput: boolean
        sources?: ShiftSource[]
      }
      const win = window as unknown as {
        __e2eSsoDownwardCls?: number
        __e2eSsoDownwardShifts?: { value: number; fromY: number; toY: number }[]
        __e2eInitialSsoY?: number | null
        __e2ePrePasskeyPostFontSsoY?: number | null
      }
      win.__e2eSsoDownwardCls = 0
      win.__e2eSsoDownwardShifts = []
      win.__e2eInitialSsoY = null
      win.__e2ePrePasskeyPostFontSsoY = null

      const findButton = (pattern: RegExp) =>
        Array.from(document.getElementsByTagName('button')).find((button) => pattern.test(button.textContent ?? '')) ??
        null

      document.addEventListener('DOMContentLoaded', () => {
        const ssoButton = findButton(/Stub SSO/)
        if (ssoButton) win.__e2eInitialSsoY = ssoButton.getBoundingClientRect().y
        void document.fonts?.ready.then(() => {
          if (findButton(/Sign in with a passkey/)) return
          const button = findButton(/Stub SSO/)
          if (button) win.__e2ePrePasskeyPostFontSsoY = button.getBoundingClientRect().y
        })
      })

      try {
        const observer = new PerformanceObserver((list) => {
          const ssoButton = findButton(/Stub SSO/)
          if (!ssoButton) return
          for (const rawEntry of list.getEntries()) {
            const entry = rawEntry as ShiftEntry
            if (entry.hadRecentInput) continue
            for (const source of entry.sources ?? []) {
              const node = source.node
              if (!node) continue
              const touchesSso = node === ssoButton || node.contains(ssoButton) || ssoButton.contains(node)
              const fromY = source.previousRect?.y
              const toY = source.currentRect?.y
              if (touchesSso && fromY !== undefined && toY !== undefined && toY > fromY + 0.5) {
                win.__e2eSsoDownwardCls = (win.__e2eSsoDownwardCls ?? 0) + entry.value
                win.__e2eSsoDownwardShifts?.push({ value: entry.value, fromY, toY })
              }
            }
          }
        })
        observer.observe({ type: 'layout-shift', buffered: true })
      } catch {
        /** Layout-shift observation unsupported. */
      }
    })

    /** First SSO sign-in clicks SSO as soon as it is visible without waiting for PasskeySignIn. */
    await page.goto('/login')
    await page.getByRole('button', { name: /Stub SSO/ }).click()
    await expect(page).toHaveURL(/\/account\?status=welcome/)
    await expect(page.getByText(`Welcome to Folio, ${preferredUsername}. Your account is ready.`)).toBeVisible()

    /** Sign out, return to /login, verify SSO does not shift as PasskeySignIn mounts, then sign in again. */
    await signOutFromAccount(page)

    await page.goto('/login')
    const ssoButton = page.getByRole('button', { name: /Stub SSO/ })
    await expect(ssoButton).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()

    const metrics = await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const win = window as unknown as {
        __e2eSsoDownwardCls?: number
        __e2eSsoDownwardShifts?: { value: number; fromY: number; toY: number }[]
        __e2eInitialSsoY?: number | null
        __e2ePrePasskeyPostFontSsoY?: number | null
      }
      return {
        ssoDownwardCls: win.__e2eSsoDownwardCls ?? 0,
        ssoDownwardShifts: win.__e2eSsoDownwardShifts ?? [],
        initialSsoY: win.__e2eInitialSsoY ?? null,
        prePasskeyPostFontSsoY: win.__e2ePrePasskeyPostFontSsoY ?? null,
      }
    })
    const afterBox = await ssoButton.boundingBox()
    expect(metrics.initialSsoY, 'SSO button must be present in SSR HTML before hydration').not.toBeNull()
    expect(afterBox, 'SSO button must have a bounding box after PasskeySignIn mounts').not.toBeNull()
    expect(
      metrics.ssoDownwardCls,
      `SSO button must have 0 downward layout shift when PasskeySignIn mounts (shifts: ${JSON.stringify(metrics.ssoDownwardShifts)})`,
    ).toBe(0)
    expect(
      afterBox?.y,
      'SSO button y-coordinate must not move downward after PasskeySignIn mounts',
    ).toBeLessThanOrEqual((metrics.initialSsoY as number) + 0.5)
    if (metrics.prePasskeyPostFontSsoY !== null) {
      expect(
        afterBox?.y,
        'SSO button y-coordinate must stay fixed once fonts settle and PasskeySignIn mounts',
      ).toBeCloseTo(metrics.prePasskeyPostFontSsoY, 0)
    }

    await ssoButton.click()
    await expectSignedInOnLibrary(page, preferredUsername)
  })

  test('exports account data with imported book and highlight, then deletes the account', async ({
    page,
    seedUser,
    highlightsOf,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Import field-notes.epub and create a highlight so the export includes real user data. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
    await expect(page.getByRole('button', { name: 'Save to my shelf' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    await page.goto('/library')
    await page
      .getByRole('link', { name: /Field Notes/ })
      .first()
      .click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Page navigation' })
      .getByRole('link', { name: 'Second Thoughts' })
      .click()
    await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()

    await selectPassage(page, EXPORT_HIGHLIGHT_TEXT)

    await page.getByRole('button', { name: 'Note', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(EXPORT_HIGHLIGHT_NOTE)
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect
      .poll(() => highlightsOf(user.id))
      .toEqual([expect.objectContaining({ exact: EXPORT_HIGHLIGHT_TEXT, note: EXPORT_HIGHLIGHT_NOTE })])

    /** Trigger account data export on /account and verify the downloaded JSON archive. */
    await page.goto('/account')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download your data' }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(
      new RegExp(`^folio-account-${user.username}-\\d{4}-\\d{2}-\\d{2}\\.json$`),
    )

    const downloadPath = await download.path()
    expect(downloadPath).not.toBeNull()
    const rawExport = readFileSync(downloadPath as string, 'utf8')
    expect(rawExport.length).toBeGreaterThan(0)

    const parsedExport: unknown = JSON.parse(rawExport)
    expect(
      parsedExport,
      'account export download must be a folio-account JSON object with privateBooks and highlights',
    ).toMatchObject({
      format: 'folio-account',
      account: { username: user.username },
      privateBooks: expect.arrayContaining([expect.objectContaining({ title: 'Field Notes' })]),
      highlights: expect.arrayContaining([
        expect.objectContaining({ text: EXPORT_HIGHLIGHT_TEXT, note: EXPORT_HIGHLIGHT_NOTE }),
      ]),
    })

    /** Follow /delete-account to /account#delete, confirm password, and delete the account. */
    await page.goto('/delete-account')
    await expect(page.getByRole('heading', { level: 1, name: 'Delete your Folio account' })).toBeVisible()
    await page.getByRole('link', { name: 'Delete account on your account page' }).click()
    await expect(page).toHaveURL(/\/account#delete/)

    const deleteSection = page.getByRole('region', { name: 'Delete account' })
    await deleteSection.getByLabel('Current password').fill(user.password)
    await deleteSection.getByRole('button', { name: 'Delete my account' }).click()

    await expect(page).toHaveURL(/\/login\?status=account-deleted/)
    await expect(page.getByText('Your account and everything in it have been deleted.')).toBeVisible()

    /** Verify the session is invalidated and signing in with the deleted credentials fails. */
    await page.goto('/account')
    await expect(page).toHaveURL(/\/login/)

    await page.getByLabel('Username').fill(user.username)
    await page.getByLabel('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText('Username or password is incorrect.')).toBeVisible()
  })
})
