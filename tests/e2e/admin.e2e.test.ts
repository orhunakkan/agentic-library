import { randomBytes } from 'node:crypto'
import { generatePassword } from '../../src/server/passwords.ts'
import { expect, test } from './support/fixtures.ts'

test.describe('admin invites and role boundaries', () => {
  test('admin creates an invite link and invitee creates a member account in a separate browser context', async ({
    page,
    browser,
    seedUser,
    db,
  }) => {
    const admin = await seedUser({ role: 'admin' })
    const suffix = randomBytes(6).toString('hex')
    const inviteeUsername = `u-inv-${suffix}`
    const inviteePassword = generatePassword(24)

    await admin.signIn(page)
    await page.goto('/account/users')
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()

    /** Create an invite link from /account/users and read the shown-once URL. */
    await page.getByRole('button', { name: 'Invite someone' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Invite someone' })).toBeVisible()
    await dialog.getByLabel('Note (optional)').fill(`Invite for ${inviteeUsername}`)
    await dialog.getByRole('button', { name: 'Create link' }).click()

    const inviteLinkInput = dialog.getByRole('textbox', { name: 'Invite link' })
    await expect(inviteLinkInput).toBeVisible()
    const inviteLink = await inviteLinkInput.inputValue()
    expect(inviteLink).toContain('/signup?token=')
    await dialog.getByRole('button', { name: 'Done' }).click()

    /** Open the invite link in a separate browser context and create the invited member account. */
    const appOrigin = new URL(page.url()).origin
    const inviteeContext = await browser.newContext({ baseURL: appOrigin })
    try {
      const inviteePage = await inviteeContext.newPage()
      await inviteePage.goto(inviteLink)
      await expect(inviteePage.getByText('You’ve been invited to Folio.')).toBeVisible()

      await inviteePage.getByLabel('Username').fill(inviteeUsername)
      await inviteePage.getByLabel('Password', { exact: true }).fill(inviteePassword)
      await inviteePage.getByLabel('Confirm password').fill(inviteePassword)
      await inviteePage.getByRole('button', { name: 'Create account' }).click()

      await expect(inviteePage).toHaveURL(/\/account\?status=welcome/)
      await expect(inviteePage.getByText(`Welcome to Folio, ${inviteeUsername}. Your account is ready.`)).toBeVisible()
      await expect(inviteePage.getByRole('region', { name: 'Profile' }).getByText('Member')).toBeVisible()

      /** Navigate to /library and verify the new member is signed in with the member role in Postgres. */
      await inviteePage
        .getByRole('complementary', { name: 'Site navigation' })
        .getByRole('link', { name: 'Library' })
        .click()
      await expect(inviteePage).toHaveURL(/\/library(?:[?#]|$)/)
      await expect(
        inviteePage
          .getByRole('complementary', { name: 'Site navigation' })
          .getByLabel(`Account menu, signed in as ${inviteeUsername}`),
      ).toBeVisible()

      const rows = await db<{ username: string; role: string }[]>`
        select username, role from users where username = ${inviteeUsername}`
      expect(rows).toEqual([{ username: inviteeUsername, role: 'member' }])
    } finally {
      await inviteeContext.close()
    }
  })

  test('refuses member access to /account/users and /account/system', async ({ page, seedUser }) => {
    const member = await seedUser({ role: 'member' })
    await member.signIn(page)

    const usersResponse = await page.goto('/account/users')
    expect(usersResponse?.status()).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: 'This page isn’t on our shelves' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toHaveCount(0)

    const systemResponse = await page.goto('/account/system')
    expect(systemResponse?.status()).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: 'This page isn’t on our shelves' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'System' })).toHaveCount(0)

    const origin = new URL(page.url()).origin
    const inviteResponse = await page.request.post('/account/users/invites/new', {
      headers: { origin },
      data: { note: 'member-should-not-create' },
    })
    expect(inviteResponse.status()).toBe(404)
  })

  test('gives auditor read-only access to /account/users and /account/system without mutation controls', async ({
    page,
    seedUser,
  }) => {
    const auditor = await seedUser({ role: 'auditor' })
    const targetMember = await seedUser({ role: 'member' })
    await auditor.signIn(page)

    /** Auditor can view /account/users in read-only mode with zero mutation controls rendered. */
    await page.goto('/account/users')
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
    await expect(page.getByText(/You can look at every account here, but not change one\./)).toBeVisible()
    await expect(page.getByRole('row', { name: new RegExp(targetMember.username) })).toBeVisible()

    await expect(page.getByRole('button', { name: 'Add user' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Invite someone' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Invites' })).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Actions for / })).toHaveCount(0)

    /** Server-side mutation endpoints also refuse the auditor's requests. */
    const origin = new URL(page.url()).origin
    const roleChangeResponse = await page.request.post(`/account/users/${targetMember.username}`, {
      headers: { origin },
      data: { intent: 'role', role: 'admin' },
    })
    expect(roleChangeResponse.status()).toBe(404)

    const deleteUserResponse = await page.request.post(`/account/users/${targetMember.username}`, {
      headers: { origin },
      data: { intent: 'delete' },
    })
    expect(deleteUserResponse.status()).toBe(404)

    const createInviteResponse = await page.request.post('/account/users/invites/new', {
      headers: { origin },
      data: { note: 'auditor-should-not-create' },
    })
    expect(createInviteResponse.status()).toBe(404)

    /** Auditor can view /account/system read-only overview and scheduled tasks. */
    await page.goto('/account/system')
    await expect(page.getByRole('heading', { level: 1, name: 'System' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Readers' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Library' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Storage' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Scheduled tasks' })).toBeVisible()
  })
})
