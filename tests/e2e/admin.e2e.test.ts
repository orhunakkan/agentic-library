import { randomBytes } from 'node:crypto'
import type { APIRequestContext, Request as PlaywrightRequest } from '@playwright/test'
import { generatePassword } from '../../src/server/passwords.ts'
import { expect, test } from './support/fixtures.ts'

interface CapturedMutation {
  pathname: string
  method: string
  contentType: string
  origin: string
  body: string
}

async function captureRequestDetails(request: PlaywrightRequest): Promise<CapturedMutation> {
  const headers = await request.allHeaders()
  const url = new URL(request.url())
  return {
    pathname: url.pathname,
    method: request.method(),
    contentType: headers['content-type'] ?? 'application/json',
    origin: headers.origin ?? url.origin,
    body: request.postData() ?? '',
  }
}

async function replayMutation(
  requestContext: APIRequestContext,
  captured: CapturedMutation,
  overridePathname?: string,
) {
  return requestContext.fetch(overridePathname ?? captured.pathname, {
    method: captured.method,
    headers: {
      'content-type': captured.contentType,
      origin: captured.origin,
    },
    data: captured.body,
  })
}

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

  test('proves admin mutations succeed while identical captured requests fail with 404 for members and auditors', async ({
    browser,
    seedUser,
    db,
  }) => {
    const admin = await seedUser({ role: 'admin' })
    const member = await seedUser({ role: 'member' })
    const auditor = await seedUser({ role: 'auditor' })
    const roleTarget = await seedUser({ role: 'member' })
    const disposableTarget = await seedUser({ role: 'member' })
    const protectedTarget = await seedUser({ role: 'member' })

    const adminContext = await browser.newContext()
    const memberContext = await browser.newContext()
    const auditorContext = await browser.newContext()

    try {
      const adminPage = await adminContext.newPage()
      const memberPage = await memberContext.newPage()
      const auditorPage = await auditorContext.newPage()

      await admin.signIn(adminPage)
      await member.signIn(memberPage)
      await auditor.signIn(auditorPage)

      await adminPage.goto('/account/users')
      await expect(adminPage.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()

      /** 1. Positive control: admin creates an invite link via POST /account/users/invites/new. */
      await adminPage.getByRole('button', { name: 'Invite someone' }).click()
      const inviteDialog = adminPage.getByRole('dialog')
      await expect(inviteDialog.getByRole('heading', { name: 'Invite someone' })).toBeVisible()
      await inviteDialog.getByLabel('Note (optional)').fill('Admin positive control invite')
      const [inviteReq, inviteRes] = await Promise.all([
        adminPage.waitForRequest(
          (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/account/users/invites/new',
        ),
        adminPage.waitForResponse(
          (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/account/users/invites/new',
        ),
        inviteDialog.getByRole('button', { name: 'Create link' }).click(),
      ])
      expect([200, 201], 'admin invite creation must succeed with 200 or 201').toContain(inviteRes.status())
      await expect(inviteDialog.getByRole('textbox', { name: 'Invite link' })).toBeVisible()
      await inviteDialog.getByRole('button', { name: 'Done' }).click()
      const capturedInvite = await captureRequestDetails(inviteReq)

      /** 2. Positive control: admin promotes roleTarget to auditor via POST /account/users/$username. */
      await adminPage.getByRole('button', { name: `Actions for ${roleTarget.username}` }).click()
      const roleMenu = adminPage.getByRole('menu', { name: `Actions for ${roleTarget.username}` })
      const [roleReq, roleRes] = await Promise.all([
        adminPage.waitForRequest(
          (req) => req.method() === 'POST' && new URL(req.url()).pathname === `/account/users/${roleTarget.username}`,
        ),
        adminPage.waitForResponse(
          (res) =>
            res.request().method() === 'POST' &&
            new URL(res.url()).pathname === `/account/users/${roleTarget.username}`,
        ),
        roleMenu.getByRole('menuitem', { name: 'Make auditor' }).click(),
      ])
      expect(roleRes.status(), 'admin role change must succeed with 200').toBe(200)
      await expect(adminPage.getByText(`${roleTarget.username} is now an auditor.`)).toBeVisible()
      const roleRow = adminPage.getByRole('row', { name: new RegExp(roleTarget.username) })
      await expect(roleRow.getByRole('cell', { name: 'Auditor', exact: true })).toBeVisible()
      const capturedRoleChange = await captureRequestDetails(roleReq)

      /** 3. Positive control: admin deletes disposableTarget via POST /account/users/$username. */
      await adminPage.getByRole('button', { name: `Actions for ${disposableTarget.username}` }).click()
      await adminPage
        .getByRole('menu', { name: `Actions for ${disposableTarget.username}` })
        .getByRole('menuitem', { name: 'Delete…' })
        .click()
      const deleteDialog = adminPage.getByRole('dialog')
      await deleteDialog.getByLabel(`Type ${disposableTarget.username} to confirm`).fill(disposableTarget.username)
      const [deleteReq, deleteRes] = await Promise.all([
        adminPage.waitForRequest(
          (req) =>
            req.method() === 'POST' && new URL(req.url()).pathname === `/account/users/${disposableTarget.username}`,
        ),
        adminPage.waitForResponse(
          (res) =>
            res.request().method() === 'POST' &&
            new URL(res.url()).pathname === `/account/users/${disposableTarget.username}`,
        ),
        deleteDialog.getByRole('button', { name: 'Delete user' }).click(),
      ])
      expect(deleteRes.status(), 'admin user deletion must succeed with 200').toBe(200)
      await expect(adminPage.getByText(`${disposableTarget.username} was deleted.`)).toBeVisible()
      await expect(adminPage.getByRole('row', { name: new RegExp(disposableTarget.username) })).toHaveCount(0)
      const capturedDelete = await captureRequestDetails(deleteReq)

      const protectedUserPath = `/account/users/${protectedTarget.username}`

      /** Member is refused on /account/users, /account/system, and all 3 captured admin mutations. */
      const usersResponse = await memberPage.goto('/account/users')
      expect(usersResponse?.status(), 'member must get 404 on /account/users').toBe(404)
      await expect(memberPage.getByRole('heading', { level: 1, name: 'This page isn’t on our shelves' })).toBeVisible()
      await expect(memberPage.getByRole('heading', { level: 1, name: 'Users' })).toHaveCount(0)

      const systemResponse = await memberPage.goto('/account/system')
      expect(systemResponse?.status(), 'member must get 404 on /account/system').toBe(404)
      await expect(memberPage.getByRole('heading', { level: 1, name: 'This page isn’t on our shelves' })).toBeVisible()
      await expect(memberPage.getByRole('heading', { level: 1, name: 'System' })).toHaveCount(0)

      expect(
        (await replayMutation(memberPage.request, capturedInvite)).status(),
        'member replay of captured invite creation must fail with 404',
      ).toBe(404)
      expect(
        (await replayMutation(memberPage.request, capturedRoleChange, protectedUserPath)).status(),
        'member replay of captured role change must fail with 404',
      ).toBe(404)
      expect(
        (await replayMutation(memberPage.request, capturedDelete, protectedUserPath)).status(),
        'member replay of captured user deletion must fail with 404',
      ).toBe(404)

      /** Auditor gets read-only UI on /account/users and /account/system and 404 on all 3 captured mutations. */
      await auditorPage.goto('/account/users')
      await expect(auditorPage.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
      await expect(auditorPage.getByText(/You can look at every account here, but not change one\./)).toBeVisible()
      await expect(auditorPage.getByRole('row', { name: new RegExp(protectedTarget.username) })).toBeVisible()

      await expect(auditorPage.getByRole('button', { name: 'Add user' })).toHaveCount(0)
      await expect(auditorPage.getByRole('button', { name: 'Invite someone' })).toHaveCount(0)
      await expect(auditorPage.getByRole('heading', { name: 'Invites' })).toHaveCount(0)
      await expect(auditorPage.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
      await expect(auditorPage.getByRole('button', { name: /^Actions for / })).toHaveCount(0)

      expect(
        (await replayMutation(auditorPage.request, capturedInvite)).status(),
        'auditor replay of captured invite creation must fail with 404',
      ).toBe(404)
      expect(
        (await replayMutation(auditorPage.request, capturedRoleChange, protectedUserPath)).status(),
        'auditor replay of captured role change must fail with 404',
      ).toBe(404)
      expect(
        (await replayMutation(auditorPage.request, capturedDelete, protectedUserPath)).status(),
        'auditor replay of captured user deletion must fail with 404',
      ).toBe(404)

      await auditorPage.goto('/account/system')
      await expect(auditorPage.getByRole('heading', { level: 1, name: 'System' })).toBeVisible()
      await expect(auditorPage.getByRole('region', { name: 'Readers' })).toBeVisible()
      await expect(auditorPage.getByRole('region', { name: 'Library' })).toBeVisible()
      await expect(auditorPage.getByRole('region', { name: 'Storage' })).toBeVisible()
      await expect(auditorPage.getByRole('heading', { level: 2, name: 'Scheduled tasks' })).toBeVisible()

      /** Verify in Postgres that none of the rejected replays created an invite or mutated protectedTarget. */
      const nonAdminInvites = await db<{ id: string }[]>`
        select id from signup_tokens
        where kind = 'invite' and created_by in (${member.id}, ${auditor.id})`
      expect(nonAdminInvites, 'rejected member/auditor invite replays must not create invites').toEqual([])

      const adminInvites = await db<{ id: string }[]>`
        select id from signup_tokens
        where kind = 'invite' and created_by = ${admin.id}`
      expect(adminInvites, 'only the admin positive control invite should exist').toHaveLength(1)

      const protectedRows = await db<{ username: string; role: string }[]>`
        select username, role from users where username = ${protectedTarget.username}`
      expect(protectedRows, 'rejected member/auditor mutations must leave protectedTarget intact as member').toEqual([
        { username: protectedTarget.username, role: 'member' },
      ])
    } finally {
      await adminContext.close()
      await memberContext.close()
      await auditorContext.close()
    }
  })
})
