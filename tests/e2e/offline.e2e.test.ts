import { fileURLToPath } from 'node:url'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

test.describe('offline reading @smoke', () => {
  test('downloads a book for offline reading, reloads and turns pages offline, then flushes offline progress online', async ({
    page,
    context,
    newContext,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Import field-notes.epub, which navigates to its book page. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
    const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
    await expect(saveButton).toBeEnabled()
    await saveButton.click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    /** Wait until the service worker is active and controlling this page before going offline. */
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return false
          const registration = await navigator.serviceWorker.ready
          return Boolean(registration.active && navigator.serviceWorker.controller)
        }),
      )
      .toBe(true)

    /** Download the imported book for offline reading and wait for UI confirmation. */
    await page.getByRole('button', { name: 'Download for offline' }).click()
    await expect(page.getByText(/Downloaded · /)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove download' })).toBeVisible()

    /** Open the reader on Chapter 1 before switching offline. */
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    await expect(page.getByText(/Lighthouse keepers begin here/)).toBeVisible()
    const firstChapterUrl = page.url()

    let thirdChapterUrl = ''
    let thirdChapterSlug = ''

    try {
      /** Go offline, reload the reader page, verify the Offline badge, and turn two pages while offline. */
      await context.setOffline(true)
      await page.reload()
      await expect(page.getByText('Offline', { exact: true }).filter({ visible: true })).toBeVisible()
      await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
      await expect(page.getByText(/Lighthouse keepers begin here/)).toBeVisible()

      await page
        .getByRole('navigation', { name: 'Page navigation' })
        .getByRole('link', { name: 'Second Thoughts' })
        .click()
      await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()
      await expect(page.getByText(/Second thoughts arrive/)).toBeVisible()

      await page
        .getByRole('navigation', { name: 'Page navigation' })
        .getByRole('link', { name: 'A Short Interlude' })
        .click()
      await expect(page.getByRole('heading', { level: 1, name: 'A Short Interlude' })).toBeVisible()
      await expect(page.getByText(/An interlude of rain/)).toBeVisible()

      thirdChapterUrl = page.url()
      thirdChapterSlug = new URL(thirdChapterUrl).pathname.split('/').at(-1) ?? ''
      expect(thirdChapterSlug).toBe('a-short-interlude')

      /** Restore connectivity without turning any further page and wait for the offline outbox flush to land in Postgres. */
      await context.setOffline(false)

      await expect
        .poll(
          async () => {
            const rows = await db<{ chapter: string | null; page: number }[]>`
              select chapter, page from reading_places where user_id = ${user.id}`
            return rows[0] ?? null
          },
          { timeout: 25_000 },
        )
        .toMatchObject({ chapter: thirdChapterSlug, page: 1 })
    } finally {
      await context.setOffline(false)
    }

    /** Open a second fresh browser context, sign in, open Chapter 1, and verify the sync offer navigates to Chapter 3. */
    const secondContext = await newContext()
    try {
      const secondPage = await secondContext.newPage()
      await user.signIn(secondPage)
      await secondPage.goto(firstChapterUrl)
      await expect(secondPage.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

      const goThereLink = secondPage.getByRole('link', { name: 'Go there' })
      await expect(goThereLink).toBeVisible()
      await expect(secondPage.getByText(/You were on Ch\. 3 · p\. 1/)).toBeVisible()

      await goThereLink.click()
      await expect(secondPage).toHaveURL(thirdChapterUrl)
      await expect(secondPage.getByRole('heading', { level: 1, name: 'A Short Interlude' })).toBeVisible()
    } finally {
      await secondContext.close()
    }
  })
})
