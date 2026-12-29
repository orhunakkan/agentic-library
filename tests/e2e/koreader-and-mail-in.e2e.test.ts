import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { partialMd5 } from '../../src/shared/koreader/digest.ts'
import { expect, test, waitForHydrated } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

function requiredMailInEnv(name: 'E2E_MAIL_IN_DOMAIN' | 'E2E_MAIL_IN_SECRET'): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is not set; run E2E tests through "pnpm test:e2e"`)
  return value
}

/** Builds a raw RFC 5322 MIME message carrying an EPUB attachment with an optional Authentication-Results header. */
function buildAttachmentMime({
  to,
  from,
  subject,
  filename,
  attachment,
  authResults,
}: {
  to: string
  from: string
  subject: string
  filename: string
  attachment: Buffer
  authResults?: string
}): string {
  const boundary = `folio-boundary-${randomBytes(8).toString('hex')}`
  const encoded = attachment.toString('base64').replace(/.{1,76}/g, '$&\r\n')
  const headers = [
    ...(authResults ? [`Authentication-Results: ${authResults}`] : []),
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${randomBytes(8).toString('hex')}@sender.example>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ]
  return [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Attached EPUB for Folio.',
    `--${boundary}`,
    `Content-Type: application/epub+zip; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    encoded,
    `--${boundary}--`,
    '',
  ].join('\r\n')
}

/** Builds a raw RFC 5322 HTML newsletter MIME message without any trusted Authentication-Results header. */
function buildUnverifiedNewsletterMime({ to, from, subject }: { to: string; from: string; subject: string }): string {
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${randomBytes(8).toString('hex')}@newsletter.example>`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<!doctype html><html><body><article><h1>Weekly Dispatch</h1><p>This newsletter arrived without DMARC verification and must be held for review before saving.</p></article></body></html>',
    '',
  ].join('\r\n')
}

test.describe('KOReader progress sync and inbound mail', () => {
  test('syncs reading progress bidirectionally with KOReader via an e-reader key', async ({
    page,
    request,
    seedUser,
    readingPlaceOf,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Import field-notes.epub so Folio links its KOReader partialMd5/nameMd5 fingerprints automatically. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
    await expect(page.getByRole('button', { name: 'Save to my shelf' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    /** Create an e-reader key on /account#e-readers and compute its 32-hex MD5 for x-auth-key. */
    await page.goto('/account#e-readers')
    await waitForHydrated(page)
    const ereadersRegion = page.getByRole('region', { name: 'E-readers (OPDS)' })
    await ereadersRegion.getByRole('button', { name: 'Make a key' }).click()
    await ereadersRegion.getByLabel('Name').fill('Kobo Libra')
    await ereadersRegion.getByLabel('Current password').fill(user.password)
    await ereadersRegion.getByRole('button', { name: 'Make key' }).click()

    const keyInput = ereadersRegion.getByLabel('Your new e-reader key')
    await expect(keyInput).toBeVisible()
    const rawKey = await keyInput.inputValue()
    expect(rawKey.length).toBeGreaterThan(16)
    const keyMd5 = createHash('md5').update(rawKey).digest('hex')

    const authHeaders = { 'x-auth-user': user.username, 'x-auth-key': keyMd5 }

    /** Verify KOSync auth succeeds with the key's MD5 and rejects a wrong key with 401. */
    const authOk = await request.get('/koreader/users/auth', { headers: authHeaders })
    expect(authOk.status()).toBe(200)
    expect(await authOk.json()).toEqual({ authorized: 'OK' })

    const authBad = await request.get('/koreader/users/auth', {
      headers: { 'x-auth-user': user.username, 'x-auth-key': '0'.repeat(32) },
    })
    expect(authBad.status()).toBe(401)

    /** Push a reading place from KOReader for field-notes.epub using its partialMd5 digest. */
    const epubBytes = readFileSync(FIELD_NOTES_EPUB)
    const document = partialMd5(epubBytes)
    const pushResponse = await request.put('/koreader/syncs/progress', {
      headers: authHeaders,
      data: {
        document,
        progress: '/body/DocFragment[4]/body/p[1]',
        percentage: 0.65,
        device: 'Kobo',
        device_id: 'kobo-1',
      },
    })
    expect(pushResponse.status()).toBe(200)
    const pushBody: unknown = await pushResponse.json()
    expect(pushBody).toEqual({ document, timestamp: expect.any(Number) })

    const syncedFromKoreader = await readingPlaceOf(user.id)
    expect(syncedFromKoreader).not.toBeNull()

    /** Open the book at Chapter 1 so the KOReader hand-off banner renders, then follow "Go there". */
    await page.goto('/library')
    await page
      .getByRole('link', { name: /Field Notes/ })
      .first()
      .click()
    await expect(page.getByRole('link', { name: 'Continue reading' })).toBeVisible()
    await page.getByRole('link', { name: 'Start from the beginning' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    const elsewhereStatus = page.getByText(/You were on .+ in KOReader on Kobo/)
    await expect(elsewhereStatus).toBeVisible()
    await page.getByRole('link', { name: 'Go there' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'A Short Interlude' })).toBeVisible()

    /** Advance to the next chapter in the browser so Folio syncs a newer place, then pull it from KOReader. */
    await page.getByRole('navigation', { name: 'Page navigation' }).getByRole('link', { name: 'Final Words' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Final Words' })).toBeVisible()

    await expect
      .poll(async () => {
        const current = await readingPlaceOf(user.id)
        return (
          current !== null &&
          (current.chapter !== syncedFromKoreader?.chapter || current.page !== syncedFromKoreader?.page)
        )
      })
      .toBe(true)

    const pullResponse = await request.get(`/koreader/syncs/progress/${document}`, { headers: authHeaders })
    expect(pullResponse.status()).toBe(200)
    const pullBody: unknown = await pullResponse.json()
    expect(pullBody).toMatchObject({
      document,
      device_id: 'folio',
      percentage: expect.any(Number),
    })
    expect((pullBody as { percentage: number }).percentage).toBeGreaterThan(0.65)
  })

  test('delivers verified EPUB attachments, holds unverified newsletters, and rejects invalid requests', async ({
    page,
    request,
    seedUser,
  }) => {
    const mailDomain = requiredMailInEnv('E2E_MAIL_IN_DOMAIN')
    const mailSecret = requiredMailInEnv('E2E_MAIL_IN_SECRET')
    const user = await seedUser()
    await user.signIn(page)

    /** Generate a private Folio email address on /account/articles. */
    await page.goto('/account/articles')
    await waitForHydrated(page)
    await page.getByRole('button', { name: 'Get an address' }).click()
    const addressInput = page.getByLabel('Your address')
    await expect(addressInput).toBeVisible()
    const address = await addressInput.inputValue()
    expect(address).toMatch(new RegExp(`^[a-z2-7]{26}@${mailDomain.replaceAll('.', '\\.')}$`))

    /** Deliver a verified RFC 5322 email attaching field-notes.epub and import it from /account/books. */
    const attachmentMime = buildAttachmentMime({
      to: address,
      from: 'Books Desk <books@sender.example>',
      subject: 'Your field notes book',
      filename: 'field-notes.epub',
      attachment: readFileSync(FIELD_NOTES_EPUB),
      authResults: 'mx.folio.localhost; dmarc=pass',
    })
    const bookMailRes = await request.post('/mail/in', {
      headers: {
        authorization: `Bearer ${mailSecret}`,
        'x-folio-to': address,
        'content-type': 'message/rfc822',
      },
      data: attachmentMime,
    })
    expect(bookMailRes.status()).toBe(202)

    await page.goto('/account/books')
    await waitForHydrated(page)
    const fromEmailRegion = page.getByRole('region', { name: 'From your email' })
    await expect(fromEmailRegion).toBeVisible()
    await expect(fromEmailRegion.getByText('field-notes.epub')).toBeVisible()
    await fromEmailRegion.getByRole('button', { name: 'Import field-notes.epub' }).click()

    await expect(page.getByRole('button', { name: 'Save to my shelf' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    /** Verify the imported book is listed on /library and opens in the reader. */
    await page.goto('/library')
    await page
      .getByRole('link', { name: /Field Notes/ })
      .first()
      .click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    /** Deliver an unverified HTML newsletter (no trusted Authentication-Results) and verify it is held. */
    const newsletterSubject = `Unverified Dispatch ${randomBytes(4).toString('hex')}`
    const newsletterMime = buildUnverifiedNewsletterMime({
      to: address,
      from: 'Mystery Sender <news@unverified.example>',
      subject: newsletterSubject,
    })
    const newsletterRes = await request.post('/mail/in', {
      headers: {
        authorization: `Bearer ${mailSecret}`,
        'x-folio-to': address,
        'content-type': 'message/rfc822',
      },
      data: newsletterMime,
    })
    expect(newsletterRes.status()).toBe(202)

    await page.goto('/account/articles')
    await waitForHydrated(page)
    await expect(page.getByText(newsletterSubject)).toBeVisible()
    await expect(page.getByText('Sender not verified')).toBeVisible()
    await expect(page.getByRole('button', { name: `Save ${newsletterSubject}` })).toBeVisible()
    await expect(page.getByRole('button', { name: `Discard ${newsletterSubject}` })).toBeVisible()

    /** Reload to verify the unverified newsletter remained held rather than auto-saving. */
    await page.reload()
    await waitForHydrated(page)
    await expect(page.getByText('Sender not verified')).toBeVisible()
    await expect(page.getByRole('button', { name: `Save ${newsletterSubject}` })).toBeVisible()

    /** Rejections: wrong bearer secret returns 401; unknown 26-char address returns 404. */
    const unauthorizedRes = await request.post('/mail/in', {
      headers: {
        authorization: 'Bearer wrong-mail-in-secret-0000000000000000',
        'x-folio-to': address,
        'content-type': 'message/rfc822',
      },
      data: newsletterMime,
    })
    expect(unauthorizedRes.status()).toBe(401)

    const unknownAddressRes = await request.post('/mail/in', {
      headers: {
        authorization: `Bearer ${mailSecret}`,
        'x-folio-to': `${'a'.repeat(26)}@${mailDomain}`,
        'content-type': 'message/rfc822',
      },
      data: newsletterMime,
    })
    expect(unknownAddressRes.status()).toBe(404)
  })
})
