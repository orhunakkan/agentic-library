import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

/** Imports `field-notes.epub`, creates a highlight with a note on Chapter 1, and returns the created identifiers. */
async function importFieldNotesAndHighlight(
  page: Page,
  options: { phrase: string; note: string },
): Promise<{ bookId: string; bookSlug: string; readerUrl: string }> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

  const bookUrl = new URL(page.url())
  const bookId = bookUrl.pathname.split('/').at(-1) ?? ''
  expect(bookId).not.toBe('')

  await page.getByRole('link', { name: 'Start reading' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
  const readerUrl = page.url()
  const bookSlug = new URL(readerUrl).pathname.split('/')[2] ?? ''
  expect(bookSlug).not.toBe('')

  await page.evaluate((phrase) => {
    const paragraphs = [...document.querySelectorAll('article p')]
    for (const paragraph of paragraphs) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node) {
        const text = node.textContent ?? ''
        const index = text.indexOf(phrase)
        if (index >= 0) {
          const range = document.createRange()
          range.setStart(node, index)
          range.setEnd(node, index + phrase.length)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          document.dispatchEvent(new Event('selectionchange'))
          return
        }
        node = walker.nextNode()
      }
    }
    throw new Error(`Could not find "${phrase}" on the current reader page`)
  }, options.phrase)

  await page.getByRole('button', { name: 'Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill(options.note)
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  return { bookId, bookSlug, readerUrl }
}

/** Creates a read-only Personal Access Token on `/account` and returns its secret. */
async function createReadToken(page: Page, name: string, password: string): Promise<string> {
  await page.goto('/account')
  const tokensSection = page.getByRole('region', { name: 'Access tokens' })
  await tokensSection.getByRole('button', { name: 'Make a token' }).click()
  const form = tokensSection.getByRole('form', { name: 'Make an access token' })
  await form.getByLabel('Name').fill(name)
  await form.getByLabel('Current password').fill(password)
  await form.getByRole('button', { name: 'Make token', exact: true }).click()

  const tokenInput = tokensSection.getByLabel('Your new access token')
  await expect(tokenInput).toBeVisible()
  const secret = await tokenInput.inputValue()
  expect(secret).not.toBe('')
  await tokensSection.getByRole('button', { name: 'Done', exact: true }).click()
  return secret
}

test.describe('multi-tenant isolation and public sharing', () => {
  test('isolates private books, reader URLs, covers, highlights and API endpoints between two users', async ({
    browser,
    request,
    seedUser,
    db,
  }) => {
    const alice = await seedUser()
    const bob = await seedUser()

    const aliceContext = await browser.newContext()
    const bobContext = await browser.newContext()

    try {
      const alicePage = await aliceContext.newPage()
      const bobPage = await bobContext.newPage()

      await alice.signIn(alicePage)
      await bob.signIn(bobPage)

      const phrase = 'Lighthouse keepers begin here'
      const secretNote = 'Alice private lighthouse marginalia'
      const { bookId, bookSlug, readerUrl } = await importFieldNotesAndHighlight(alicePage, {
        phrase,
        note: secretNote,
      })

      let highlightId = ''
      await expect
        .poll(async () => {
          const rows = await db<{ id: string }[]>`
            select id from highlights where user_id = ${alice.id}`
          highlightId = rows[0]?.id ?? ''
          return highlightId
        })
        .not.toBe('')

      /** Verify Alice can fetch her own cover (200) before asserting Bob is refused everywhere. */
      const aliceCover = await alicePage.request.get(`/account/books/${bookId}/cover`)
      expect(aliceCover.status()).toBe(200)

      /** Bob's authenticated HTTP requests for Alice's book, reader page, cover and quote card all return 404. */
      expect((await bobPage.request.get(`/account/books/${bookId}`)).status()).toBe(404)
      expect((await bobPage.request.get(readerUrl)).status()).toBe(404)
      expect((await bobPage.request.get(`/account/books/${bookId}/cover`)).status()).toBe(404)
      expect((await bobPage.request.get(`/account/highlights/image/${highlightId}`)).status()).toBe(404)

      /** Bob's Personal Access Token cannot read Alice's book or highlight via /api/v1. */
      const bobToken = await createReadToken(bobPage, 'Bob API token', bob.password)
      const bobAuth = { authorization: `Bearer ${bobToken}` }

      expect((await request.get(`/api/v1/books/${bookSlug}`, { headers: bobAuth })).status()).toBe(404)
      expect((await request.get(`/api/v1/highlights/${highlightId}`, { headers: bobAuth })).status()).toBe(404)

      const bobBooksRes = await request.get('/api/v1/books', { headers: bobAuth })
      expect(bobBooksRes.status()).toBe(200)
      const bobBooksBody: unknown = await bobBooksRes.json()
      const bobBooks = isRecord(bobBooksBody) && Array.isArray(bobBooksBody.items) ? bobBooksBody.items : []
      expect(bobBooks.some((entry) => isRecord(entry) && entry.title === 'Field Notes')).toBe(false)

      const bobHighlightsRes = await request.get('/api/v1/highlights', { headers: bobAuth })
      expect(bobHighlightsRes.status()).toBe(200)
      const bobHighlightsBody: unknown = await bobHighlightsRes.json()
      expect(isRecord(bobHighlightsBody) && Array.isArray(bobHighlightsBody.items)).toBe(true)
      expect(
        isRecord(bobHighlightsBody) && Array.isArray(bobHighlightsBody.items) ? bobHighlightsBody.items : [],
      ).toEqual([])

      /** Bob's browser visits to Alice's book page and reader URL are refused without leaking Alice's content. */
      const bookNav = await bobPage.goto(`/account/books/${bookId}`)
      expect(bookNav?.status()).toBe(404)
      await expect(bobPage.getByText('Field Notes')).toHaveCount(0)

      const readerNav = await bobPage.goto(readerUrl)
      expect(readerNav?.status()).toBe(404)
      await expect(bobPage.getByText(phrase)).toHaveCount(0)

      /** Bob cannot see Alice's book or highlight in his library, Cmd+K search, or /account/highlights. */
      await bobPage.goto('/library')
      await expect(bobPage.getByRole('link', { name: /Pride and Prejudice/ }).first()).toBeVisible()
      await expect(bobPage.getByRole('link', { name: /Field Notes/ })).toHaveCount(0)

      await bobPage.keyboard.press('Control+k')
      const searchDialog = bobPage.getByRole('dialog', { name: 'Search your books, series and chapters' })
      const searchInput = searchDialog.getByRole('combobox', { name: 'Search your books, series and chapters' })
      await expect(searchInput).toBeVisible()
      await searchInput.fill(phrase)
      await expect(searchDialog.getByText(`No results for “${phrase}”.`)).toBeVisible()
      await expect(searchDialog.getByRole('status')).toContainText('Nothing found in the text of your books')
      await expect(searchDialog.getByRole('option', { name: /Field Notes/ })).toHaveCount(0)

      await bobPage.goto('/account/highlights')
      await expect(bobPage.getByText(phrase)).toHaveCount(0)
      await expect(bobPage.getByText(secretNote)).toHaveCount(0)
    } finally {
      await aliceContext.close()
      await bobContext.close()
    }
  })

  test('renders highlight quote card for its owner and public catalogue shares for visitors without leaking private data', async ({
    browser,
    seedUser,
    db,
  }) => {
    const alice = await seedUser()
    const aliceContext = await browser.newContext()
    const visitorContext = await browser.newContext()

    try {
      const alicePage = await aliceContext.newPage()
      const visitorPage = await visitorContext.newPage()

      await alice.signIn(alicePage)

      const phrase = 'Lighthouse keepers begin here'
      const privateNote = 'Alice private note never exposed'
      const { bookId, readerUrl: aliceReaderUrl } = await importFieldNotesAndHighlight(alicePage, {
        phrase,
        note: privateNote,
      })

      let highlightId = ''
      await expect
        .poll(async () => {
          const rows = await db<{ id: string }[]>`
            select id from highlights where user_id = ${alice.id}`
          highlightId = rows[0]?.id ?? ''
          return highlightId
        })
        .not.toBe('')

      /** Alice generates her highlight quote card via "Share as image" on /account/highlights. */
      await alicePage.goto('/account/highlights')
      await alicePage.getByRole('link', { name: 'Field Notes' }).click()
      await expect(alicePage.getByText(phrase)).toBeVisible()

      const quoteCardResponsePromise = alicePage.waitForResponse(
        (response) =>
          response.url().includes(`/account/highlights/image/${highlightId}`) && response.request().method() === 'GET',
      )
      await alicePage.getByRole('link', { name: 'Share as image of this highlight' }).click()

      const quoteCardResponse = await quoteCardResponsePromise
      expect(quoteCardResponse.status()).toBe(200)
      expect(quoteCardResponse.headers()['content-type']).toBe('image/png')
      const quoteCardBytes = await quoteCardResponse.body()
      expect(quoteCardBytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true)
      await expect(alicePage.getByText('Image saved')).toBeVisible()

      /** Alice opens a public catalogue book page to obtain a publicly shareable reader link and OG card URL. */
      await alicePage.goto('/library')
      await alicePage
        .getByRole('link', { name: /Pride and Prejudice/ })
        .first()
        .click()
      await expect(alicePage).toHaveURL(/\/library\/jane-austen\/pride-and-prejudice/)
      const ogImageMeta = alicePage.locator('meta[property="og:image"]')
      await expect(ogImageMeta).toHaveAttribute('content', '/og/book/pride-and-prejudice.png')
      const ogImageUrl = '/og/book/pride-and-prejudice.png'

      await alicePage.getByRole('link', { name: 'Start reading' }).click()
      await expect(alicePage.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible()
      const sharedCatalogueUrl = alicePage.url()

      /** An unauthenticated third browser context opens the shared public URL and OG card cleanly. */
      const publicNav = await visitorPage.goto(sharedCatalogueUrl)
      expect(publicNav?.status()).toBe(200)
      await expect(visitorPage.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible()
      await expect(visitorPage.getByText(/It is a truth universally acknowledged/)).toBeVisible()

      const ogResponse = await visitorPage.request.get(ogImageUrl ?? '')
      expect(ogResponse.status()).toBe(200)
      expect(ogResponse.headers()['content-type']).toBe('image/png')
      expect((await ogResponse.body()).subarray(0, 8).equals(PNG_MAGIC)).toBe(true)

      /** Unauthenticated visitors cannot reach Alice's private quote card, book, reader URL, or account routes. */
      await visitorPage.goto(`/account/highlights/image/${highlightId}`)
      await expect(visitorPage).toHaveURL(/\/login(?:\?|$)/)

      await visitorPage.goto(`/account/books/${bookId}`)
      await expect(visitorPage).toHaveURL(/\/login(?:\?|$)/)

      await visitorPage.goto('/account/highlights')
      await expect(visitorPage).toHaveURL(/\/login(?:\?|$)/)

      const privateReaderNav = await visitorPage.goto(aliceReaderUrl)
      expect(privateReaderNav?.status()).toBe(404)
      await expect(visitorPage.getByText(phrase)).toHaveCount(0)
      await expect(visitorPage.getByText(privateNote)).toHaveCount(0)
    } finally {
      await aliceContext.close()
      await visitorContext.close()
    }
  })
})
