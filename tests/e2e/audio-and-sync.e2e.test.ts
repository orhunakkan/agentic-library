import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const THREE_CHAPTERS_M4B = fileURLToPath(new URL('../fixtures/audio/three-chapters.m4b', import.meta.url))
const READ_ALONG_EPUB = fileURLToPath(new URL('../fixtures/imports/read-along.epub', import.meta.url))
const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

/** Imports an EPUB through `/account/books`, optionally skipping embedded narration, and returns its book page URL. */
async function importEpub(page: Page, filePath: string, options: { skipNarration?: boolean } = {}): Promise<string> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(filePath)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  if (options.skipNarration) {
    const narrationCheckbox = page.getByRole('checkbox', { name: 'Import the narration too' })
    await expect(narrationCheckbox).toBeChecked()
    await narrationCheckbox.uncheck()
  }
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()
  return page.url()
}

/** Starts Read aloud on the current book page, opens the player sheet, and returns the `Up next` queue section. */
async function openUpNextOnCurrentBook(page: Page): Promise<Locator> {
  const readAloudButton = page.getByRole('button', { name: 'Read aloud', exact: true })
  await expect(readAloudButton).toBeVisible()
  await readAloudButton.click()

  const readAloudDock = page.getByRole('region', { name: 'Read aloud' })
  await expect(readAloudDock).toBeVisible()
  await readAloudDock.getByRole('button', { name: /Open player:/ }).click()

  const upNext = page.getByRole('region', { name: 'Up next' })
  await expect(upNext).toBeVisible()
  return upNext
}

test.describe('audiobooks, listening queue and cross-session sync', () => {
  test('imports an M4B audiobook, pairs it with read-along EPUB, plays chapters with byte ranges, and persists listening queue changes', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Import read-along.epub (text only) so it can be paired with three-chapters.m4b, plus Field Notes for queueing. */
    const narratedBookUrl = await importEpub(page, READ_ALONG_EPUB, { skipNarration: true })
    const fieldNotesBookUrl = await importEpub(page, FIELD_NOTES_EPUB)

    /** Upload three-chapters.m4b through My Books and verify its chapters render on the audiobook page. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(THREE_CHAPTERS_M4B)
    await expect(page.getByRole('heading', { level: 3, name: 'Review the audiobook' })).toBeVisible()
    const importButton = page.getByRole('button', { name: 'Import', exact: true })
    await expect(importButton).toBeEnabled()
    await importButton.click()

    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'The Fixture Audiobook' })).toBeVisible()

    const chaptersSection = page.getByRole('region', { name: 'Chapters' })
    await expect(chaptersSection.getByRole('button', { name: /1\. Opening Credits/ })).toBeVisible()
    await expect(chaptersSection.getByRole('button', { name: /2\. The Storm/ })).toBeVisible()
    await expect(chaptersSection.getByRole('button', { name: /3\. The Calm/ })).toBeVisible()

    /** Pair the uploaded audiobook with The Narrated Harbour (read-along.epub). */
    const pairSection = page.getByRole('region', { name: 'Paired ebook' })
    const ebookSelect = pairSection.getByLabel('Ebook')
    await ebookSelect.selectOption({ label: 'The Narrated Harbour · Ada Tester' })
    await pairSection.getByRole('button', { name: 'Pair', exact: true }).click()
    await expect(pairSection.getByText(/Paired with The Narrated Harbour by Ada Tester/)).toBeVisible()
    await expect(pairSection.getByRole('link', { name: 'Read The Narrated Harbour' })).toBeVisible()

    /** Start Chapter 1 playback and verify audio byte-range serving succeeds with 206 or 200. */
    const audioResponsePromise = page.waitForResponse((response) =>
      /\/account\/books\/[^/]+\/audio\/1(?:\?|$)/.test(response.url()),
    )
    await chaptersSection.getByRole('button', { name: /1\. Opening Credits/ }).click()

    const audioResponse = await audioResponsePromise
    expect([200, 206]).toContain(audioResponse.status())
    expect(audioResponse.headers()['content-type']).toBe('audio/mp4')

    /** Also verify an explicit byte-range request returns 206 Partial Content with a valid Content-Range header. */
    const rangeResponse = await page.request.get(audioResponse.url(), { headers: { Range: 'bytes=0-1023' } })
    expect(rangeResponse.status()).toBe(206)
    expect(rangeResponse.headers()['content-range']).toMatch(/^bytes 0-1023\/\d+$/)

    const audioDock = page.getByRole('region', { name: 'Audio player' })
    await expect(audioDock).toBeVisible()
    await expect(audioDock.getByText('Opening Credits')).toBeVisible()
    await audioDock.getByRole('button', { name: 'Close player' }).click()
    await expect(audioDock).toHaveCount(0)

    /** Queue two imported books, reorder them in Up next, reload, and verify order persists from Postgres. */
    await page.goto(fieldNotesBookUrl)
    await page.getByRole('button', { name: 'Add to queue', exact: true }).click()
    await expect(page.getByRole('button', { name: 'In queue', exact: true })).toHaveAttribute('aria-pressed', 'true')

    await page.goto(narratedBookUrl)
    await page.getByRole('button', { name: 'Add to queue', exact: true }).click()
    await expect(page.getByRole('button', { name: 'In queue', exact: true })).toHaveAttribute('aria-pressed', 'true')

    await page.goto('/library')
    await page
      .getByRole('link', { name: /Pride and Prejudice/ })
      .first()
      .click()
    const upNext = await openUpNextOnCurrentBook(page)
    const queueItems = upNext.getByRole('listitem')
    await expect(queueItems).toHaveCount(2)
    await expect(queueItems.nth(0)).toContainText('Field Notes')
    await expect(queueItems.nth(1)).toContainText('The Narrated Harbour')

    const reorderResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/account/listen-queue') &&
        response.request().method() === 'POST' &&
        response.status() === 200,
    )
    await upNext.getByRole('button', { name: 'Move up The Narrated Harbour' }).click()
    await reorderResponse

    await expect(queueItems.nth(0)).toContainText('The Narrated Harbour')
    await expect(queueItems.nth(1)).toContainText('Field Notes')

    /** Reload the page and confirm the reordered queue loads back from Postgres. */
    await page.reload()
    const reloadedUpNext = await openUpNextOnCurrentBook(page)
    const reloadedItems = reloadedUpNext.getByRole('listitem')
    await expect(reloadedItems).toHaveCount(2)
    await expect(reloadedItems.nth(0)).toContainText('The Narrated Harbour')
    await expect(reloadedItems.nth(1)).toContainText('Field Notes')

    /** Advance the queue by playing the first queued item, reload, and confirm the remaining queue persists. */
    const advanceResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/account/listen-queue') &&
        response.request().method() === 'POST' &&
        response.status() === 200,
    )
    await reloadedUpNext.getByRole('button', { name: 'Play The Narrated Harbour now' }).click()
    await advanceResponse

    /** Playing the queued book switches the player to it; reopen the sheet from the dock and verify only Field Notes remains. */
    const readAloudDock = page.getByRole('region', { name: 'Read aloud' })
    await expect(readAloudDock).toContainText('The Narrated Harbour')
    await readAloudDock.getByRole('button', { name: /Open player:/ }).click()
    const afterAdvanceUpNext = page.getByRole('region', { name: 'Up next' })
    await expect(afterAdvanceUpNext).toBeVisible()
    const afterAdvanceItems = afterAdvanceUpNext.getByRole('listitem')
    await expect(afterAdvanceItems).toHaveCount(1)
    await expect(afterAdvanceItems.nth(0)).toContainText('Field Notes')

    await expect
      .poll(async () => {
        const rows = await db<{ position: number }[]>`
          select position from listen_queue where user_id = ${user.id} order by position`
        return rows.length
      })
      .toBe(1)
  })

  test('syncs reading progress across two independent browser contexts and offers Go there', async ({
    newContext,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    const contextA = await newContext()
    const contextB = await newContext()

    try {
      const pageA = await contextA.newPage()
      const pageB = await contextB.newPage()

      await user.signIn(pageA)
      await user.signIn(pageB)

      /** Import Field Notes in Context A, then open Chapter 1 in Context B first so Context B's timestamp is older. */
      const bookPageUrl = await importEpub(pageA, FIELD_NOTES_EPUB)

      await pageB.goto(bookPageUrl)
      await pageB.getByRole('link', { name: 'Start reading' }).click()
      await expect(pageB.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
      const chapterOneUrl = pageB.url()

      /** Open the same book in Context A, advance two chapters to Chapter 3, and wait for POST /account/sync 200. */
      const syncWritePromise = pageA.waitForResponse(
        (response) =>
          response.url().endsWith('/account/sync') &&
          response.request().method() === 'POST' &&
          response.status() === 200 &&
          (response.request().postData() ?? '').includes('a-short-interlude'),
        { timeout: 15_000 },
      )

      await pageA.goto(chapterOneUrl)
      await expect(pageA.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

      await pageA
        .getByRole('navigation', { name: 'Page navigation' })
        .getByRole('link', { name: 'Second Thoughts' })
        .click()
      await expect(pageA.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()

      await pageA
        .getByRole('navigation', { name: 'Page navigation' })
        .getByRole('link', { name: 'A Short Interlude' })
        .click()
      await expect(pageA.getByRole('heading', { level: 1, name: 'A Short Interlude' })).toBeVisible()
      const chapterThreeUrl = pageA.url()

      await syncWritePromise

      await expect
        .poll(async () => {
          const rows = await db<{ chapter: string | null; page: number }[]>`
            select chapter, page from reading_places where user_id = ${user.id}`
          return rows[0] ?? null
        })
        .toMatchObject({ chapter: 'a-short-interlude', page: 1 })

      /** Reload Context B on Chapter 1 and assert the Read elsewhere offer jumps to Context A's Chapter 3. */
      await pageB.reload()
      await expect(pageB).toHaveURL(chapterOneUrl)
      await expect(pageB.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

      const goThereLink = pageB.getByRole('link', { name: 'Go there' })
      await expect(goThereLink).toBeVisible()
      await expect(pageB.getByText(/You were on Ch\. 3 · p\. 1/)).toBeVisible()

      await goThereLink.click()
      await expect(pageB).toHaveURL(chapterThreeUrl)
      await expect(pageB.getByRole('heading', { level: 1, name: 'A Short Interlude' })).toBeVisible()
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })
})
