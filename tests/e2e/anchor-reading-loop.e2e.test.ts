import { fileURLToPath } from 'node:url'
import { anthropicKey, STUB_RIGHT_ANSWER } from '../stubs/anthropic-stub.ts'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const HIGHLIGHT_NOTE = 'Remember this lighthouse detail'

test.describe('anchor reading loop @smoke', () => {
  test('signs in, imports an EPUB, persists reading position and highlight, asks Claude, and lists highlights', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Import field-notes.epub through My Books and open it from /library. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
    await expect(page.getByRole('button', { name: 'Save to my shelf' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    await page.goto('/library')
    const bookLink = page.getByRole('link', { name: /Field Notes/ }).first()
    await expect(bookLink).toBeVisible()
    await bookLink.click()
    await page.getByRole('link', { name: 'Start reading' }).click()

    /** Advance from the first page to the next page. */
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const firstPageUrl = page.url()
    await page.getByRole('navigation', { name: 'Page navigation' }).locator('a[rel="next"]').click()
    await expect(page).not.toHaveURL(firstPageUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()
    const advancedUrl = page.url()
    const advancedChapter = new URL(advancedUrl).pathname.split('/').at(-1) ?? ''

    /** Select a phrase in the reader prose, create a highlight with a note, and verify Postgres persistence. */
    const selectedText = 'Second thoughts arrive'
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
    }, selectedText)

    await page.getByRole('button', { name: 'Note', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(HIGHLIGHT_NOTE)
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect
      .poll(async () => {
        const rows = await db<{ exact: string; note: string | null }[]>`
          select exact, note from highlights where user_id = ${user.id}`
        return rows
      })
      .toEqual([expect.objectContaining({ exact: selectedText, note: HIGHLIGHT_NOTE })])

    /** Reload the reader page (flushing the sync outbox on pagehide) and assert both position and highlight persisted. */
    await page.reload()
    await expect(page).toHaveURL(advancedUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()

    await expect
      .poll(async () => {
        const rows = await db<{ chapter: string | null; page: number }[]>`
          select chapter, page from reading_places where user_id = ${user.id}`
        return rows[0] ?? null
      })
      .toMatchObject({ chapter: advancedChapter, page: 1 })

    const savedHighlights = await db<{ exact: string; note: string | null }[]>`
      select exact, note from highlights where user_id = ${user.id}`
    expect(savedHighlights).toEqual([expect.objectContaining({ exact: selectedText, note: HIGHLIGHT_NOTE })])

    await page.getByRole('tab', { name: 'Highlights' }).click()
    const highlightsTabPanel = page.getByRole('tabpanel', { name: 'Highlights' })
    await expect(highlightsTabPanel.getByText(selectedText)).toBeVisible()
    await expect(highlightsTabPanel.getByText(HIGHLIGHT_NOTE)).toBeVisible()

    /** Navigate to /account, save a valid stub Anthropic key, then ask and quiz the book in the reader. */
    await page.goto('/account')
    await page.getByRole('link', { name: 'API keys' }).first().click()
    await expect(page).toHaveURL(/\/account\/api-keys/)

    await page.getByLabel('Anthropic API key').fill(anthropicKey())
    await page.locator('#anthropic').getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(/saved/i).first()).toBeVisible()

    await page.goto(advancedUrl)
    await page.getByRole('button', { name: /^Ask/ }).click()

    const askPanel = page.getByRole('complementary', { name: 'Ask this book' })
    await expect(askPanel).toBeVisible()

    await askPanel.getByRole('textbox', { name: 'Your question about this book' }).fill('What happens in this chapter?')
    await askPanel.getByRole('button', { name: 'Send question' }).click()
    await expect(askPanel.getByText('Your page says so')).toBeVisible()
    await expect(askPanel.getByRole('link', { name: /^Source:/ }).first()).toBeVisible()

    await askPanel.getByRole('button', { name: /Quiz me/ }).click()
    const rightAnswerChoice = askPanel.getByRole('button', { name: new RegExp(STUB_RIGHT_ANSWER) }).first()
    await expect(rightAnswerChoice).toBeVisible()
    await rightAnswerChoice.click()
    await expect(askPanel.getByRole('link', { name: /^Source:/ }).last()).toBeVisible()

    /** Verify the saved highlight and note also appear on /account/highlights. */
    await page.goto('/account/highlights')
    await page.getByRole('link', { name: 'Field Notes' }).click()
    await expect(page.getByText(selectedText)).toBeVisible()
    await expect(page.getByText(HIGHLIGHT_NOTE)).toBeVisible()
  })
})
